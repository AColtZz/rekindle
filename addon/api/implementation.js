/* Rekindle — experiment API.
   Injects an avatar (and optionally a selection checkbox) into every card of the message
   list (about:3pane). Rows are recycled by the tree view, so the avatar
   follows the sender text through a MutationObserver.

   Avatar sources, in order:
     1. override from the add-on's storage (custom picture or letters)
     2. the contact's photo in the address book
     3. a service icon: the domain pin's icon URL, or the favicon (opt-in), cached
     4. letters + colour from a domain pin (domains.json / user pins)
     5. initials derived from the sender, coloured by a hash of the name      */

"use strict";

/* Every experiment script of this add-on (Cards and the built-in Conversations) runs in one
   shared global. Everything here stays inside this function; only `minimalCards` is exported. */
var minimalCards = (function () {


var { ExtensionCommon } = ChromeUtils.importESModule("resource://gre/modules/ExtensionCommon.sys.mjs");
var { ExtensionSupport } = ChromeUtils.importESModule("resource:///modules/ExtensionSupport.sys.mjs");
var { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
var { NetUtil } = ChromeUtils.importESModule("resource://gre/modules/NetUtil.sys.mjs");
var { MailNotificationManager } = ChromeUtils.importESModule("resource:///modules/MailNotificationManager.sys.mjs");
var { AddrBookCard } = ChromeUtils.importESModule("resource:///modules/AddrBookCard.sys.mjs");
var { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
var { MsgHdrToMimeMessage } = ChromeUtils.importESModule("resource:///modules/gloda/MimeMessage.sys.mjs");

const LISTENER_ID = "acoltzz@rekindle";
const STYLE_ID = "mc-style";
const SUPPRESS_AFTER = ["cmd_delete", "cmd_shiftDelete", "cmd_deleteMessage", "cmd_archive"];
const AB_TOPICS = ["addrbook-contact-created", "addrbook-contact-updated", "addrbook-contact-deleted"];
const PREF_FAVICONS = "extensions.minimalcards.favicons";
const PREF_SERVICE = "extensions.minimalcards.iconService";
const PREF_SEED = "extensions.minimalcards.seedFile";
const PREF_ENABLED = "extensions.minimalcards.enabled";
const DISPLAY_PREFS = {
  "mail.pane_config.dynamic": "int",              // 0 classic, 1 wide, 2 vertical, 3 wide thread, 4 stacked, 5 horizontal
  "mail.threadpane.listview": "int",              // 0 cards, 1 table
  "mail.threadpane.cardsview.rowcount": "int",    // 2 or 3
  "mail.pane_config.multiline_all": "bool",
  "mail.threadpane.table.horizontal_scroll": "bool",
  "mail.uidensity": "int",                        // 0 compact, 1 normal, 2 touch
  "mail.uifontsize": "int",                       // 0 = Betterbird's default
  "mail.threadpane.full_row_color": "bool",
  "mail.threadpane.use_correspondents": "bool",
  "mail.tabs.drawInTitlebar": "bool",             // false: the system's own title bar ("Use system title bar and borders")
};
const LAYOUT_KEYS = ["chat", "calendar", "tasks", "spaces", "statusbar", "localfolders"];
const ICON_TTL = 30 * 24 * 3600 * 1000;   // re-fetch a cached icon after 30 days
const MISS_TTL = 48 * 3600 * 1000;        // retry a miss after 48 hours (ignored domains never)
// People's mail providers: a person on gmail should not get the Gmail logo
const NO_ICON = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "hotmail.nl", "live.com", "live.nl",
  "msn.com", "yahoo.com", "ymail.com", "icloud.com", "me.com", "mac.com", "proton.me", "protonmail.com", "pm.me",
  "aol.com", "gmx.com", "gmx.net", "gmx.de", "web.de", "mail.com", "zoho.com", "fastmail.com", "tutanota.com", "tuta.io",
  "ziggo.nl", "kpnmail.nl", "home.nl", "planet.nl", "xs4all.nl", "hetnet.nl", "online.nl", "telenet.be", "skynet.be"]);
const ICON_SERVICES = {
  duckduckgo: d => `https://icons.duckduckgo.com/ip3/${d}.ico`,
  google: d => `https://www.google.com/s2/favicons?domain=${d}&sz=64`,
};

const log = msg => {
  const line = `${new Date().toISOString()} ${msg}\n`;
  try { dump("[rekindle] " + line); } catch (e) {}
  try { Services.console.logStringMessage("[rekindle] " + msg); } catch (e) {}
};

function readText(url) {
  return new Promise((resolve, reject) => {
    NetUtil.asyncFetch({ uri: url, loadUsingSystemPrincipal: true }, (stream, status) => {
      if (!Components.isSuccessCode(status)) { reject(new Error("fetch failed: " + status)); return; }
      try { resolve(NetUtil.readInputStreamToString(stream, stream.available(), { charset: "UTF-8" })); }
      catch (e) { reject(e); } finally { stream.close(); }
    });
  });
}

function initials(sender) {
  let s = (sender || "").replace(/<[^>]*>/g, "").replace(/["']/g, "").trim();
  if (!s) return "?";
  if (s.includes("@")) return s[0].toUpperCase();
  const parts = s.split(/\s+/).filter(Boolean);
  const a = parts[0][0] || "";
  const b = parts.length > 1 ? parts[parts.length - 1][0] : "";
  return (a + b).toUpperCase();
}

function hue(str) {
  let h = 0;
  for (const ch of str) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 360;
}

/* Junk/Spam folders never trigger network lookups, and are where the
   delete guard applies (no jump to the next message after Delete). */
function isJunkFolder(folder) {
  if (!folder) return false;
  try { if (folder.flags & Ci.nsMsgFolderFlags.Junk) return true; } catch (e) {}
  // folders marked as spam on the settings page (servers Betterbird doesn't flag)
  return avatarStore.spam.folders.includes(folder.URI);
}

/* Accounts and their folders for the settings page */
function listMailboxes() {
  const out = [];
  for (const account of MailServices.accounts.accounts) {
    const server = account.incomingServer;
    if (!server) continue;
    try { if (server.getBoolValue("hidden")) continue; } catch (e) {}
    const entry = { key: server.key, name: server.prettyName, type: server.type, folders: [] };
    let folders = [];
    try { folders = server.rootFolder.descendants; } catch (e) {}
    for (const f of folders) {
      let depth = 0;
      for (let p = f.parent; p && !p.isServer; p = p.parent) depth++;
      entry.folders.push({
        uri: f.URI, name: (f.localizedName || f.name), depth,
        junk: !!(f.flags & Ci.nsMsgFolderFlags.Junk),
        inbox: !!(f.flags & Ci.nsMsgFolderFlags.Inbox),
      });
    }
    out.push(entry);
  }
  return out;
}

function senderDomain(hdr) {
  try {
    const email = MailServices.headerParser.parseDecodedHeader(hdr.mime2DecodedAuthor)[0]?.email || "";
    const host = (email.split("@")[1] || "").toLowerCase();
    return host ? baseDomain(host) : "";
  } catch (e) { return ""; }
}

/* No lookups for Junk, nor for accounts/folders excluded on the settings page
   (right-click > "Don't look up icons here"); a folder exclusion covers its subfolders. */
function isNoIconFolder(folder) {
  if (!folder) return false;
  if (isJunkFolder(folder)) return true;
  const ex = avatarStore.noicons;
  try {
    if (ex.servers.includes(folder.server.key)) return true;
    return ex.folders.some(u => folder.URI === u || folder.URI.startsWith(u + "/"));
  } catch (e) { return false; }
}

/* Domains that only ever mailed you in Junk or excluded mailboxes: their cached
   icons (and misses) are dropped. A domain that also appears in an Inbox of an
   included account keeps its icon. */
function junkOnlyDomains() {
  const junk = new Set(), legit = new Set();
  for (const server of MailServices.accounts.allServers) {
    let folders = [];
    try { folders = server.rootFolder.descendants; } catch (e) { continue; }
    for (const f of folders) {
      const isJunk = isNoIconFolder(f), isInbox = !isJunk && !!(f.flags & Ci.nsMsgFolderFlags.Inbox);
      if (!isJunk && !isInbox) continue;
      let db;
      try { db = f.msgDatabase; } catch (e) { continue; }
      if (!db) continue;
      try { for (const hdr of db.enumerateMessages()) { const d = senderDomain(hdr); if (d) (isJunk ? junk : legit).add(d); } } catch (e) {}
    }
  }
  return [...junk].filter(d => !legit.has(d));
}

function baseDomain(host) {
  try { return Services.eTLD.getBaseDomainFromHost(host); } catch (e) { return host; }
}

/* Shared between all panes: data pushed from background.js, bundled domain pins,
   a cache of address-book photos (email -> URL or "") and in-flight icon fetches. */
const avatarStore = {
  overrides: {},
  domains: {},           // user pins from storage
  bundledDomains: {},    // domains.json
  icons: {},             // domain -> { data, t }
  settings: { favicons: false, iconService: "duckduckgo", checkboxes: false, conversations: false },
  muted: { servers: [], folders: [] },
  noicons: { servers: [], folders: [], names: {} },
  spam: { folders: [] },     // extra folders treated as Junk
  hidden: { servers: [], folders: [] },   // not shown in the folder pane
  ignored: new Set(),        // domains never looked up (settings page > Without an icon > Ignore)
  layout: {},            // name -> true when that feature is hidden
  pinned: {},            // folderURI -> [ { id, subject, author, date } ]
  saveListeners: new Set(),
  photos: new Map(),
  fetching: new Set(),
  sessionStart: Date.now(),
  editListeners: new Set(),
  iconListeners: new Set(),
  generation: "0",

  lookup(email) {
    if (!email) return null;
    return this.overrides[email.toLowerCase()] || null;
  },

  save(key, value) {
    for (const fire of this.saveListeners) { try { fire.async(key, value); } catch (e) {} }
  },

  isMuted(folder) {
    if (!folder) return false;
    try { return this.muted.servers.includes(folder.server.key) || this.muted.folders.includes(folder.URI); } catch (e) { return false; }
  },

  pinnedIds(folderURI) {
    return new Set((this.pinned[folderURI] || []).map(p => p.id));
  },

  /* Pin for a host: exact host first, then the registrable domain; user pins beat bundled ones */
  pin(host) {
    if (!host) return null;
    for (const d of [host, baseDomain(host)]) {
      const p = this.domains[d] || this.bundledDomains[d];
      if (p && typeof p === "object") return p;
    }
    return null;
  },

  /* Cached icon data URL for a host, or "" ; kicks off a fetch when allowed and not cached */
  icon(host, pin, fetcher, noFetch = false) {
    if (!host) return "";
    // a pin with a saved picture needs no network: always shown, even with lookups off
    if (pin && typeof pin.icon === "string" && pin.icon.startsWith("data:image/")) return pin.icon;
    const key = baseDomain(host);
    if (!this.settings.favicons) return "";   // the opt-in switch governs every remote icon load, pins included
    if (noFetch) return this.icons[key]?.data || "";   // Junk: show what is cached, never look anything up
    if (pin && pin.icon === false) return "";
    if (this.ignored.has(key)) return "";       // "Ignore" on the settings page: never looked up
    const primary = ICON_SERVICES[this.settings.iconService] || ICON_SERVICES.duckduckgo;
    const others = Object.values(ICON_SERVICES).filter(f => f !== primary);
    // candidates in order: the pin's own URL, the chosen service, then the other service(s)
    const candidates = [];
    if (pin && typeof pin.icon === "string" && pin.icon) candidates.push(pin.icon);
    if (!NO_ICON.has(key)) candidates.push(primary(key), ...others.map(f => f(key)));
    if (!candidates.length) return "";
    const url = candidates[0], fallbacks = candidates.slice(1);
    const cached = this.icons[key];
    const isPin = url !== (ICON_SERVICES[this.settings.iconService] || ICON_SERVICES.duckduckgo)(key);
    // a miss on a pin's own URL is retried once per session (the URL was chosen on purpose)
    const missTTL = isPin ? Math.min(MISS_TTL, Date.now() - this.sessionStart) : MISS_TTL;
    const legacyMiss = cached && !cached.data && !("from" in cached);   // recorded before service fallback existed: look again
    const fresh = cached && !legacyMiss && (Date.now() - (cached.t || 0)) < (cached.data ? ICON_TTL : missTTL) && cached.url === url;
    if (fresh) return cached.data || "";
    if (cached?.data && cached.url === url) { fetcher(key, url, fallbacks); return cached.data; }  // stale but usable: refresh in the background
    fetcher(key, url, fallbacks);
    return "";
  },

  photo(email) {
    if (!email) return "";
    const key = email.toLowerCase();
    if (this.photos.has(key)) return this.photos.get(key);
    let url = "";
    try {
      const card = MailServices.ab.cardForEmailAddress(email);
      url = card?.photoURL || "";
    } catch (e) {}
    this.photos.set(key, url);
    return url;
  },
};

/* Layout switches: mc-hide-* attributes on each document root (the theme's CSS
   hides the matching features), the Spaces strip through its own API, and Chat
   through its pref (takes effect on the next start). */
/* Hidden folders and accounts: one style element per about:3pane. Folder-pane rows have the
   id "<mode>-" + base64(folder URI); an account row is its root folder. Children hide with the row. */
function hiddenRowRules(win) {
  const uris = [...avatarStore.hidden.folders];
  for (const key of avatarStore.hidden.servers) {
    try { uris.push(MailServices.accounts.getIncomingServer(key).rootFolder.URI); } catch (e) {}
  }
  // btoa/TextEncoder from the window: the experiment's own scope has neither (that silently hid nothing)
  const b64 = u => { try { return win.btoa(String.fromCharCode(...new win.TextEncoder().encode(u))); } catch (e) { log("hidden folder id: " + e); return ""; } };
  const sel = uris.map(b64).filter(Boolean).map(b => `#folderTree li[id$="-${b}"]`);
  if (!sel.length) return "";
  // "Show hidden folders" (folder menus): faded instead of gone, until switched off again or the next start
  return sel.join(",\n") + (minimalCards.instance?.showHidden ? " { opacity: 0.5; }" : " { display: none !important; }");
}
function applyHiddenToDoc(doc) {
  if (!doc?.getElementById("folderTree")) return;
  let st = doc.getElementById("mc-hidden");
  if (!st) {
    st = doc.createElementNS("http://www.w3.org/1999/xhtml", "style");
    st.id = "mc-hidden";
    (doc.head || doc.documentElement).append(st);
  }
  st.textContent = hiddenRowRules(doc.defaultView);
}

/* Layout defaults, applied ONCE on a profile that has not chosen them (fresh install), then
   never again: whatever is set in Betterbird's own settings afterwards stays. */
const ONCE_DEFAULTS = {
  "mailnews.start_page.enabled": false,       // no start page in the message pane
  "mail.pane_config.dynamic": 2,              // folders | list | message
  "mail.threadpane.listview": 0,              // cards instead of table
  "mail.threadpane.cardsview.rowcount": 2,
  "mail.tabs.drawInTitlebar": true,
  "mail.tabs.autoHide": true,
  "mail.uidensity": 1,
  "mail.showCondensedAddresses": true,
  "mailnews.default_view_flags": 5,           // threaded, threads expanded
  "mailnews.default_sort_type": 18,           // by date
  "mailnews.default_sort_order": 2,           // newest first
  "gloda.show_as_list_by_default": true,
  "mail.addressDisplayFormat": 2,             // names only in the list (Settings > Reading & Display > Name only)
  "mail.fixed_width_messages": false,         // plain-text mails in the normal font, not a typewriter font
};
/* Added after the first release: applied once to existing installs too (own flag), same rules */
const LATER_DEFAULTS = {
  "ui.caretBlinkCount": -1,                   // text cursor keeps blinking (GNOME stops it after 10 s)
};
const UNDO_PREFS = "extensions.minimalcards.undo.prefs";
const UNDO_LAYOUT = "extensions.minimalcards.undo.layout";

/* Uninstall: take back what Rekindle changed in Betterbird itself, but only values that are still
   exactly as Rekindle set them (anything the user changed since stays). Then drop Rekindle's own prefs. */
function undoChanges() {
  const P = Services.prefs, done = [];
  try {
    for (const [k, v] of Object.entries(JSON.parse(P.getStringPref(UNDO_PREFS, "{}")))) {
      const now = typeof v === "boolean" ? P.getBoolPref(k, !v) : P.getIntPref(k, -1);
      if (P.prefHasUserValue(k) && now === v) { P.clearUserPref(k); done.push(k); }
    }
  } catch (e) { log("undo prefs: " + e); }
  try {
    const W = "chrome://messenger/content/messenger.xhtml", xs = Services.xulStore;
    for (const [id, attr, value] of JSON.parse(P.getStringPref(UNDO_LAYOUT, "[]"))) {
      if (xs.hasValue(W, id, attr) && xs.getValue(W, id, attr) === value) { xs.removeValue(W, id, attr); done.push(id); }
    }
  } catch (e) { log("undo layout: " + e); }
  if (P.getBoolPref("extensions.minimalcards.chatOff", false) && !P.getBoolPref("mail.chat.enabled", true)) { P.clearUserPref("mail.chat.enabled"); done.push("chat"); }
  if (P.getBoolPref("extensions.minimalcards.convThreadOff", false)) { P.setBoolPref("mail.thread.conversation.enabled", true); done.push("conversation view"); }
  // the old installers' user.js also kept add-on storage on uninstall; a removal should really remove
  if (P.getBoolPref("extensions.minimalcards.fromUserJs", false)) {
    for (const k of ["extensions.webextensions.keepStorageOnUninstall", "extensions.webextensions.keepUuidOnUninstall"]) {
      if (P.prefHasUserValue(k)) { P.clearUserPref(k); done.push(k.split(".").pop()); }
    }
  }
  // forget that these were applied: if the removal is undone in the Add-ons Manager, the next start sets them
  // again where still free. Rekindle's other prefs (hidden folders, ...) stay, harmless, for an undo.
  for (const k of [UNDO_PREFS, UNDO_LAYOUT, "extensions.minimalcards.defaultsApplied", "extensions.minimalcards.layoutApplied",
    "extensions.minimalcards.chatOff", "extensions.minimalcards.convThreadOff", "extensions.minimalcards.fromUserJs"]) { try { P.clearUserPref(k); } catch (e) {} }
  log("being removed: put back " + (done.join(", ") || "nothing"));
}

function applyOnceDefaults() {
  const FLAG = "extensions.minimalcards.defaultsApplied";
  if (Services.prefs.getBoolPref(FLAG, false)) return;
  const set = [];
  for (const [k, v] of Object.entries(ONCE_DEFAULTS)) {
    if (Services.prefs.prefHasUserValue(k)) continue;   // already chosen by the user (or by an older user.js)
    try {
      if (typeof v === "boolean") Services.prefs.setBoolPref(k, v);
      else Services.prefs.setIntPref(k, v);
      set.push(k);
    } catch (e) {}
  }
  Services.prefs.setBoolPref(FLAG, true);
  Services.prefs.setStringPref(UNDO_PREFS, JSON.stringify(Object.fromEntries(set.map(k => [k, ONCE_DEFAULTS[k]]))));
  log("layout defaults applied once: " + (set.join(", ") || "none needed"));
}
function applyLaterDefaults() {
  const FLAG = "extensions.minimalcards.defaultsApplied.later";
  const done = new Set(Services.prefs.getStringPref(FLAG, "").split(",").filter(Boolean));
  const undo = (() => { try { return JSON.parse(Services.prefs.getStringPref(UNDO_PREFS, "{}")); } catch (e) { return {}; } })();
  const set = [];
  for (const [k, v] of Object.entries(LATER_DEFAULTS)) {
    if (done.has(k)) continue;
    done.add(k);
    if (Services.prefs.prefHasUserValue(k)) continue;   // the user's own choice stays
    try {
      if (typeof v === "boolean") Services.prefs.setBoolPref(k, v); else Services.prefs.setIntPref(k, v);
      undo[k] = v;
      set.push(k);
    } catch (e) {}
  }
  Services.prefs.setStringPref(FLAG, [...done].join(","));
  if (set.length) {
    Services.prefs.setStringPref(UNDO_PREFS, JSON.stringify(undo));
    log("later defaults applied once: " + set.join(", "));
  }
}

/* Theme: theme/rekindle.css (built from theme/*.css) is registered as a user sheet while the add-on
   runs, so installing the add-on is all it takes, and disabling or removing it in the Add-ons Manager
   takes the look away at once. Personal rules can go in <profile>/chrome/rekindle-local.css.
   Installs from before 1.1.0 copied the theme into chrome/userChrome.css + userContent.css; those
   copies are moved aside once (they would double the theme and survive an uninstall). */
const OLD_THEME_MARKERS = ["Betterbird — minimal theme", "Rekindle — in-content pages", "Betterbird Minimal", "Rekindle — minimal theme"];
const themeSheets = {
  uris: [],
  sss: Cc["@mozilla.org/content/style-sheet-service;1"].getService(Ci.nsIStyleSheetService),
  async load(extension) {
    this.unload();
    const add = uri => {
      if (!this.sss.sheetRegistered(uri, this.sss.USER_SHEET)) this.sss.loadAndRegisterSheet(uri, this.sss.USER_SHEET);
      this.uris.push(uri);
    };
    try { add(Services.io.newURI(extension.rootURI.resolve("theme/rekindle.css"))); }
    catch (e) { log("theme not loaded: " + e); }
    const local = PathUtils.join(PathUtils.profileDir, "chrome", "rekindle-local.css");
    try { if (await IOUtils.exists(local)) add(Services.io.newURI(PathUtils.toFileURI(local))); }
    catch (e) { log("rekindle-local.css not loaded: " + e); }
  },
  unload() {
    for (const uri of this.uris) {
      try { if (this.sss.sheetRegistered(uri, this.sss.USER_SHEET)) this.sss.unregisterSheet(uri, this.sss.USER_SHEET); } catch (e) {}
    }
    this.uris = [];
  },
  // Move theme copies written by the old install scripts out of the way (next start runs without them).
  // A personal part appended after the theme is kept as chrome/rekindle-local.css.
  async retireOldCopies() {
    const dir = PathUtils.join(PathUtils.profileDir, "chrome");
    const stamp = new Date().toISOString().slice(0, 10);
    for (const name of ["userChrome.css", "userContent.css"]) {
      const path = PathUtils.join(dir, name);
      let text;
      try { text = await IOUtils.readUTF8(path); } catch (e) { continue; }
      const head = text.slice(0, 600);
      if (!OLD_THEME_MARKERS.some(m => head.includes(m))) continue;     // the user's own file: leave it
      if (name === "userChrome.css") {
        const i = text.indexOf("/* Personal overrides");
        const localPath = PathUtils.join(dir, "rekindle-local.css");
        if (i >= 0 && !(await IOUtils.exists(localPath))) await IOUtils.writeUTF8(localPath, text.slice(i));
      }
      await IOUtils.move(path, PathUtils.join(dir, `${name}.rekindle-old-${stamp}`));
      log(`moved the old theme copy ${name} aside (${name}.rekindle-old-${stamp})`);
    }
    // user.js written by the old installers: forces prefs back on every start. Its values are already in
    // prefs.js, so moving it aside loses nothing; the prefs only Rekindle's old install needed are cleared.
    const P = Services.prefs, userJs = PathUtils.join(PathUtils.profileDir, "user.js");
    let js = null;
    try { js = await IOUtils.readUTF8(userJs); } catch (e) {}
    if (js && js.slice(0, 200).includes("Betterbird — user.js (applied on every startup")) {
      await IOUtils.move(userJs, PathUtils.join(PathUtils.profileDir, `user.js.rekindle-old-${stamp}`));
      if (P.getIntPref("extensions.autoDisableScopes", 15) === 14) P.clearUserPref("extensions.autoDisableScopes");
      if (P.getBoolPref("browser.dom.window.dump.enabled", false)) P.clearUserPref("browser.dom.window.dump.enabled");
      const ownCss = (await IOUtils.exists(PathUtils.join(dir, "userChrome.css"))) || (await IOUtils.exists(PathUtils.join(dir, "userContent.css")));
      if (!ownCss && P.prefHasUserValue("toolkit.legacyUserProfileCustomizations.stylesheets")) P.clearUserPref("toolkit.legacyUserProfileCustomizations.stylesheets");
      P.setBoolPref("extensions.minimalcards.fromUserJs", true);
      log(`moved the old user.js aside (user.js.rekindle-old-${stamp})`);
    }
  },
};

/* Window layout Rekindle starts from, set once and only where the user has not chosen anything:
   toolbar buttons, menu bar hidden until Alt, Tags in the folder pane, compact message header.
   The toolbar is told right away; the rest takes effect from the next start. */
function applyOnceLayout() {
  const FLAG = "extensions.minimalcards.layoutApplied";
  if (Services.prefs.getBoolPref(FLAG, false)) return;
  const W = "chrome://messenger/content/messenger.xhtml", xs = Services.xulStore, set = [];
  const undo = [];
  const put = (id, attr, value) => { if (!xs.hasValue(W, id, attr)) { xs.setValue(W, id, attr, value); set.push(id); undo.push([id, attr, value]); } };
  put("unifiedToolbar", "state", JSON.stringify({ mail: ["write-message", "get-messages", "spacer", "search-bar", "spacer", "archive", "delete", "ext-acoltzz@rekindle"] }));
  put("toolbar-menubar", "autohide", "true");
  put("folderTree", "mode", "all,tags");
  put("messageHeader", "layout", JSON.stringify({ buttonStyle: "only-icons", showAvatar: true, showBigAvatar: false,
    subjectLarge: true, hideLabels: true, showFullAddress: false }));
  Services.prefs.setBoolPref(FLAG, true);
  Services.prefs.setStringPref(UNDO_LAYOUT, JSON.stringify(undo));
  // the toolbar picks up a new layout at once when told (Thunderbird 161 otherwise kept its defaults)
  if (set.includes("unifiedToolbar")) Services.obs.notifyObservers(null, "unified-toolbar-state-change");
  log("window layout applied once: " + (set.join(", ") || "none needed"));
}

/* Debug harness (demo profile only: pref extensions.minimalcards.debug). Polls the profile for
   mc-cmd.json and answers in mc-out/: {"cmd":"shot","name":"x"} saves a PNG of the main window,
   {"cmd":"eval","name":"x","code":"..."} runs code with (win, cw, doc) and saves the JSON result.
   Lets scripts/devtest.py look at and drive the real UI. Never on in a normal profile. */
const debugHarness = {
  timer: null,
  start() {
    if (!Services.prefs.getBoolPref("extensions.minimalcards.debug", false)) return;
    this.dir = PathUtils.join(PathUtils.profileDir, "mc-out");
    this.cmdPath = PathUtils.join(PathUtils.profileDir, "mc-cmd.json");
    this.timer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
    this.timer.initWithCallback(() => this.poll(), 500, Ci.nsITimer.TYPE_REPEATING_SLACK);
    log("debug harness on");
  },
  stop() {
    this.timer?.cancel(); this.timer = null;
    try { Services.io.getProtocolHandler("resource").QueryInterface(Ci.nsIResProtocolHandler).setSubstitution("rekindle-dev", null); } catch (e) {}
  },
  async poll() {
    if (this.busy || !(await IOUtils.exists(this.cmdPath))) return;
    this.busy = true;
    let cmd;
    try { cmd = await IOUtils.readJSON(this.cmdPath); } catch (e) { this.busy = false; return; }
    await IOUtils.remove(this.cmdPath);
    await IOUtils.makeDirectory(this.dir, { ignoreExisting: true });
    const name = String(cmd.name || "out").replace(/[^\w.-]/g, "_");
    try {
      const win = Services.wm.getMostRecentWindow("mail:3pane");
      const cw = win?.gTabmail?.currentAbout3Pane || win?.document.getElementById("tabmail")?.currentAbout3Pane;
      if (cmd.cmd === "shot") {
        const wg = win.browsingContext.currentWindowGlobal;
        const bmp = await wg.drawSnapshot(null, cmd.scale || 1, "rgb(0,0,0)");
        const canvas = win.document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
        canvas.width = bmp.width; canvas.height = bmp.height;
        canvas.getContext("2d").drawImage(bmp, 0, 0);
        const blob = await new Promise(r => canvas.toBlob(r, "image/png"));
        await IOUtils.write(PathUtils.join(this.dir, name + ".png"), new Uint8Array(await blob.arrayBuffer()));
      } else if (cmd.cmd === "eval") {
        // the code runner lives in api/devtools.js, which the addons.thunderbird.net build leaves out
        const dev = {};
        // a jar: address is "untrusted" for loadSubScript; a resource:// alias for the add-on is fine
        const res = Services.io.getProtocolHandler("resource").QueryInterface(Ci.nsIResProtocolHandler);
        if (!res.hasSubstitution("rekindle-dev")) res.setSubstitution("rekindle-dev", Services.io.newURI(this.root));
        Services.scriptloader.loadSubScript("resource://rekindle-dev/api/devtools.js", dev);
        // mc: the add-on's own state, to switch settings in the demo without the settings page
        const mc = { store: avatarStore, decorators: minimalCards.instance?.decorators, instance: minimalCards.instance, harness: debugHarness, themeSheets, applyLayoutToDoc, applyLayoutToWindow,
          setSettings: patch => { Object.assign(avatarStore.settings, patch);
            for (const [w] of minimalCards.instance.monitors) applyLayoutToWindow(w);
            for (const [c, d] of minimalCards.instance.decorators) { applyLayoutToDoc(c.document); d.expandAll(); d.applyRowHeight(); } } };
        const result = await dev.runCode(cmd.code, win, cw, cw?.document, Services, MailServices, mc);
        await IOUtils.writeJSON(PathUtils.join(this.dir, name + ".json"), { ok: true, result: result ?? null });
      }
    } catch (e) {
      await IOUtils.writeJSON(PathUtils.join(this.dir, name + ".json"), { ok: false, error: String(e), stack: e?.stack || "" });
    }
    this.busy = false;
  },
};

/* extra card height on top of Betterbird's own: spacing plus the preview line */
function isCompact() {
  try { return Services.prefs.getIntPref("mail.uidensity", 1) === 0; } catch (e) { return false; }
}
/* The preview line is Betterbird's own "3 lines per card": its third line (where it puts the icons) carries
   the mail's text, the icons move up next to the subject. 2 lines = no preview, the compact card. */
function previewOn() {
  try { return Services.prefs.getIntPref("mail.threadpane.cardsview.rowcount", 2) >= 3 && !isCompact(); } catch (e) { return false; }
}
function rowExtra() {
  return cardSpacing();
}

function cardSpacing() {
  const n = Number(avatarStore.settings.cardSpacing);
  const pad = Number.isFinite(n) ? Math.max(0, Math.min(32, Math.round(n))) : 12;
  return pad + (custom().cards === "gapped" ? custom().gap : 0);
}

/* Customize tab: style options, applied as CSS variables and root attributes */
const CUSTOM_DEFAULTS = { cards: "gapped", gap: 6, radius: 10, border: true, accent: "", avatarSize: 34, readerGap: 8, mailMargin: 14, htmlSheet: "white", darkStyle: "invert", dateRecent: "words", dateFull: "dmy", clock: "auto" };
function custom() {
  const c = { ...CUSTOM_DEFAULTS, ...(avatarStore.settings.custom || {}) };
  const num = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : d; };
  return {
    cards: c.cards === "flat" ? "flat" : "gapped",
    gap: num(c.gap, 6, 0, 20), radius: num(c.radius, 10, 0, 20), border: c.border !== false,
    accent: /^#[0-9a-f]{6}$/i.test(c.accent || "") ? c.accent : "",
    avatarSize: num(c.avatarSize, 34, 24, 48), readerGap: num(c.readerGap, 8, 0, 24),
    mailMargin: num(c.mailMargin, 14, 0, 32), htmlSheet: c.htmlSheet === "asis" ? "asis" : "white",
    darkStyle: c.darkStyle === "smart" ? "smart" : "invert",
    dateRecent: ["words", "friendly", "full"].includes(c.dateRecent) ? c.dateRecent : "words",
    dateFull: ["dmy", "locale", "iso"].includes(c.dateFull) ? c.dateFull : "dmy",
    clock: ["auto", "24", "12"].includes(c.clock) ? c.clock : "auto",
  };
}
function applyCustomToDoc(doc) {
  const root = doc?.documentElement;
  if (!root) return;
  const c = custom();
  root.setAttribute("mc-cards", c.cards);
  root.toggleAttribute("mc-card-border", c.border);
  const set = (k, v) => v === "" ? root.style.removeProperty(k) : root.style.setProperty(k, v);
  set("--mc-card-gap", c.gap + "px");
  set("--mc-card-radius", c.radius + "px");
  set("--mc-avatar-size", c.avatarSize + "px");
  set("--bb-reader-gap", c.readerGap + "px");
  set("--bb-mail-margin", c.mailMargin + "px");
  root.setAttribute("mc-html-sheet", c.htmlSheet);   // read by the reader when it lays out an HTML mail
  root.setAttribute("mc-dark-style", c.darkStyle);   // dark reader: invert HTML mail, or recolour it
  // reader dates: read by the reader when it formats a mail's date
  root.setAttribute("mc-date-recent", c.dateRecent);
  root.setAttribute("mc-date-full", c.dateFull);
  root.setAttribute("mc-clock", c.clock);
  set("--bb-accent", c.accent);
  set("--bb-accent-soft", c.accent ? `color-mix(in srgb, ${c.accent} 13%, transparent)` : "");
}

/* "Quick Filter always open": no button in the list header, and the bar comes back when something hides it */
function applyQuickFilterAlways(doc) {
  const on = avatarStore.settings.quickFilterAlways === true;
  doc.documentElement.toggleAttribute("mc-qf-always", on);
  const win = doc.defaultView, bar = doc.getElementById("quick-filter-bar");
  if (!win || !bar) return;
  const show = () => { try { if (bar.hidden) win.quickFilterBar?._showFilterBar?.(true); } catch (e) { log("quick filter: " + e); } };
  if (on) {
    show();
    if (!bar._mcAlways) {
      bar._mcAlways = new win.MutationObserver(() => { if (avatarStore.settings.quickFilterAlways === true) win.setTimeout(show, 0); });
      bar._mcAlways.observe(bar, { attributes: true, attributeFilter: ["hidden"] });
    }
  }
}

function applyLayoutToDoc(doc) {
  const root = doc?.documentElement;
  if (!root) return;
  for (const k of LAYOUT_KEYS) root.toggleAttribute("mc-hide-" + k, !!avatarStore.layout[k]);
  root.toggleAttribute("mc-checks", !!avatarStore.settings.checkboxes);
  root.toggleAttribute("mc-conv", !!avatarStore.settings.conversations);
  root.toggleAttribute("mc-preview", previewOn());
  applyQuickFilterAlways(doc);
  root.setAttribute("mc-replies", avatarStore.settings.repliesMode === "all" ? "all" : "card");
  // dots only on Linux: Windows draws its caption buttons its own way, macOS already has round ones
  root.toggleAttribute("mc-dot-buttons", avatarStore.settings.windowButtons === "dots" && Services.appinfo.OS === "Linux");
  applyCustomToDoc(doc);
  applyHiddenToDoc(doc);
}

/* Tag order as Betterbird sorts them (Tag menu, keys 1-9): ordinal, then key */
function tagOrder(key) {
  let ord = "";
  try { ord = MailServices.tags.getOrdinalForKey(key) || ""; } catch (e) {}
  return (ord || "~") + "\u0000" + key;
}

function applyLayoutToWindow(win) {
  applyLayoutToDoc(win.document);
  for (const tab of win.document.getElementById("tabmail")?.tabInfo || []) {
    const mb = tab.chromeBrowser?.contentWindow?.messageBrowser;
    if (mb?.contentDocument) applyCustomToDoc(mb.contentDocument);
    // the conversation reader is a page of its own: reader gap, mail margin, HTML background
    const reader = tab.chromeBrowser?.contentDocument?.getElementById("multiMessageBrowser");
    if (reader?.contentDocument) applyCustomToDoc(reader.contentDocument);
  }
  const st = win.gSpacesToolbar;
  try { if (st && st.isLoaded !== false && st.isHidden !== !!avatarStore.layout.spaces) st.toggleToolbar(!!avatarStore.layout.spaces); } catch (e) { log("spaces toggle failed: " + e); }
  for (const tab of win.document.getElementById("tabmail")?.tabInfo || []) {
    const cw = tab.chromeBrowser?.contentWindow;
    if (cw?.document?.documentElement) applyLayoutToDoc(cw.document);
  }
}

function applyChatPref() {
  const want = !avatarStore.layout.chat;
  if (Services.prefs.getBoolPref("mail.chat.enabled", true) !== want) {
    if (want) Services.prefs.clearUserPref("mail.chat.enabled"); else Services.prefs.setBoolPref("mail.chat.enabled", false);
    Services.prefs.setBoolPref("extensions.minimalcards.chatOff", !want);
    log("mail.chat.enabled -> " + want + " (applies after restart)");
  }
}

/* New-mail alerts: MailNotificationManager._notifyNewMail picks the first folder
   with un-notified messages and shows the alert / plays the sound. Muted folders
   are marked as notified and skipped, so the next folder (if any) still alerts. */
function installMuteHook() {
  const mgr = MailNotificationManager;
  if (mgr.__mcOrigNotify) return;
  const orig = mgr._notifyNewMail;
  mgr.__mcOrigNotify = orig;
  mgr._notifyNewMail = async function (changedFolder) {
    try {
      let folder = this._getFirstRealFolderWithNewMail(changedFolder);
      while (folder && avatarStore.isMuted(folder)) {
        this._saveNotificationTime(folder, this._getNewMsgKeysNotNotified(folder));
        log("alert muted for " + folder.URI);
        folder = this._getFirstRealFolderWithNewMail(changedFolder);
      }
      if (!folder) return undefined;
    } catch (e) { log("mute hook failed: " + e); }
    return orig.call(this, changedFolder);
  };
}
function removeMuteHook() {
  const mgr = MailNotificationManager;
  if (mgr.__mcOrigNotify) { mgr._notifyNewMail = mgr.__mcOrigNotify; delete mgr.__mcOrigNotify; }
}

/* Remove every trace Rekindle left in a document: injected elements, mc-* attributes and classes,
   --mc-* style properties. Used when the add-on is disabled, removed or updated. */
const MC_NODES = ".mc-avatar, .mc-check, .mc-tags, .mc-thread, .mc-muted, .mc-toggle, .mc-more, .mc-preview, " +
  ".mc-qf-overflow, .mc-pinned-head, .mc-pinned-list, #mc-pinned, #mc-pin, #mc-mute, #mc-noicons, #mc-hidefolder, #mc-showhidden, #mc-showhidden-more, #mc-hidden, #mc-appmenu";
function scrubDoc(doc) {
  if (!doc) return;
  for (const el of doc.querySelectorAll(MC_NODES)) el.remove();
  for (const el of doc.querySelectorAll("*")) {
    for (const a of [...el.attributes]) if (a.name.startsWith("mc-") || a.name === "data-mc-pinned") el.removeAttribute(a.name);
    if (el.classList?.length) el.classList.remove("mc-appear", "mc-vanish");
    if (el.style && el.getAttribute("style")?.includes("--mc-")) {
      for (const prop of [...el.style]) if (prop.startsWith("--mc-")) el.style.removeProperty(prop);
    }
  }
}

class PaneDecorator {
  constructor(win) {
    this.win = win;
    this.doc = win.document;
    this.observer = null;
  }

  start(css) {
    const { doc } = this;
    if (!doc.getElementById(STYLE_ID)) {
      const style = doc.createElement("style");
      style.id = STYLE_ID;
      style.textContent = css;
      doc.head.appendChild(style);
    }
    const tree = doc.getElementById("threadTree");
    if (!tree) { log("no threadTree yet"); return false; }
    // Rows live in tree.table.body; the other tbodies are the virtual-scroll spacers.
    const tbody = tree.table?.body;
    if (!tbody) { log("tree.table.body not ready"); return false; }
    this.decorateAll(tbody);
    this.observer = new this.win.MutationObserver(muts => {
      for (const m of muts) {
        for (const n of m.addedNodes) {
          if (n.nodeType !== 1) continue;
          if (n.matches?.("tr")) this.decorate(n);
          else {
            const tr = n.closest?.("tr");
            if (tr) this.decorate(tr);
            for (const r of n.querySelectorAll?.("tr") || []) this.decorate(r);
          }
        }
        const t = m.target;
        if (m.type === "attributes" && t.localName === "thread-card-tags") { this.updateTags(t.closest("tr")); continue; }
        if (m.type === "attributes" && m.attributeName === "class" && t.localName === "tr") { this.updateExpander(t); continue; }
        if (t.nodeType === 3 && t.parentNode?.classList?.contains("thread-replies")) { this.updateExpander(t.parentNode.closest("tr")); continue; }
        if (t.nodeType === 1 && t.classList.contains("subject") || t.nodeType === 3 && t.parentNode?.classList?.contains("subject")) this.updatePreview((t.nodeType === 1 ? t : t.parentNode).closest("tr"));
        if (t.nodeType === 3 && t.parentNode?.classList?.contains("sender")) this.updateAvatar(t.parentNode.closest("tr"));
        else if (t.nodeType === 1 && t.classList.contains("sender")) this.updateAvatar(t.closest("tr"));
      }
    });
    this.observer.observe(tbody, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["tags", "class"] });
    this.installDeleteGuard();
    this.onClick = e => {
      const t = this.win.threadTree;
      const toggle = e.target.closest?.(".mc-toggle, .mc-more");
      if (toggle) {
        e.stopPropagation(); e.preventDefault();
        const r = toggle.closest("tr");
        if (r && typeof r.index === "number") { this.toggleThreadAt(r.index, toggle.classList.contains("mc-more") ? true : undefined); this.autoOpened = null; }
        return;
      }
      const check = e.target.closest?.(".mc-check");
      if (check) {
        e.stopPropagation(); e.preventDefault();
        const row = check.closest("tr");
        if (row && t && typeof row.index === "number") t.toggleSelectionAtIndex(row.index);
        return;
      }
    };
    this.onMouseDown = e => { if (e.target.closest?.(".mc-check, .mc-toggle, .mc-more")) { e.stopPropagation(); e.preventDefault(); } };
    // Right-click on an avatar: open the avatar editor for that sender
    this.onContextMenu = e => {
      const avatar = e.target.closest?.(".mc-avatar");
      if (!avatar) return;
      e.stopPropagation(); e.preventDefault();
      const who = this.correspondent(avatar.closest("tr"));
      const email = who?.email || "";
      const name = who?.name || avatar.dataset.for || "";
      log("edit avatar requested for " + email);
      for (const fire of avatarStore.editListeners) { try { fire.async(email, name); } catch (err) { log("edit listener failed: " + err); } }
    };
    tbody.addEventListener("mousedown", this.onMouseDown, true);
    tbody.addEventListener("click", this.onClick, true);
    tbody.addEventListener("contextmenu", this.onContextMenu, true);
    this.tbody = tbody;
    applyLayoutToDoc(doc);
    this.installRowHeight();
    // the conversation reader is its own page, (re)loaded per conversation: give it the look settings each time
    this.readerBrowser = doc.getElementById("multiMessageBrowser");
    this.onReaderLoad = () => { try { applyCustomToDoc(this.readerBrowser?.contentDocument); } catch (e) {} };
    this.readerBrowser?.addEventListener("load", this.onReaderLoad, true);
    this.onReaderLoad();
    this.installMenus();
    this.installPinned();
    this.installMuteBadges();
    this.installTagFolders();
    this.installChipOverflow();
    let sweeps = 0;
    this.sweep = this.win.setInterval(() => {
      this.decorateAll(tbody);
      const rows = tbody.querySelectorAll("tr").length;
      const done = tbody.querySelectorAll(".mc-avatar").length;
      if (sweeps === 0) log(`sweep ${sweeps}: rows=${rows} decorated=${done} tbody=<${tbody.localName}> tree=<${tree.localName} is=${tree.getAttribute("is")}>`);
      if (++sweeps > 30) this.win.clearInterval(this.sweep);
    }, 1000);
    log("decorated " + doc.location);
    return true;
  }

  decorateAll(tbody) {
    for (const row of tbody.querySelectorAll("tr")) this.decorate(row);
  }

  decorate(row) {
    const card = row.querySelector(".card-container");
    if (!card) { if (!this.loggedNoCard) { this.loggedNoCard = true; log("row without .card-container: " + row.outerHTML.slice(0, 300)); } return; }
    if (card.querySelector(".mc-avatar")) return;
    const check = this.doc.createElement("div");
    check.className = "mc-check";
    check.setAttribute("role", "checkbox");
    check.title = "Select";
    const toggle = this.doc.createElement("div");
    toggle.className = "mc-toggle";
    toggle.setAttribute("role", "button");
    toggle.title = "Show or hide the mails in this conversation";
    // innerHTML would create the <svg> in the XHTML namespace here (invisible); build it as SVG
    const SVG = "http://www.w3.org/2000/svg";
    const svg = this.doc.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 16 16"); svg.setAttribute("width", "16"); svg.setAttribute("height", "16");
    const path = this.doc.createElementNS(SVG, "path");
    path.setAttribute("d", "M4 6l4 4 4-4"); path.setAttribute("fill", "none"); path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "1.8"); path.setAttribute("stroke-linecap", "round"); path.setAttribute("stroke-linejoin", "round");
    svg.append(path);
    toggle.append(svg);
    const avatar = this.doc.createElement("div");
    avatar.className = "mc-avatar";
    avatar.title = "Right-click to change this avatar";
    card.prepend(avatar);
    card.prepend(check);
    card.prepend(toggle);
    const info = row.querySelector(".thread-card-icon-info");
    if (info && !info.querySelector(".mc-more")) {
      const more = this.doc.createElement("span");
      more.className = "mc-more";
      more.setAttribute("role", "button");
      more.title = "Open this conversation";
      info.prepend(more);
    }
    const tagsEl = row.querySelector("thread-card-tags");
    if (tagsEl && !tagsEl.previousElementSibling?.classList?.contains("mc-tags")) {
      const chips = this.doc.createElement("span");
      chips.className = "mc-tags";
      tagsEl.before(chips);
    }
    const textCol = row.querySelector(".card-container > .thread-card-column:not(:has(> .read-status))");
    if (textCol && !textCol.querySelector(".mc-preview")) {
      const preview = this.doc.createElement("div");
      preview.className = "mc-preview";
      textCol.append(preview);
    }
    this.updateAvatar(row);
    this.updateTags(row);
    this.updateExpander(row);
  }

  /** One line of the mail's text under the subject; Betterbird keeps it in the header's "preview" property */
  updatePreview(row) {
    const el = row?.querySelector(".mc-preview");
    if (!el) return;
    if (!previewOn()) { el.textContent = ""; return; }
    const hdr = this.hdrFor(row);
    if (!hdr) { el.textContent = ""; return; }
    let text = (hdr.getStringProperty("preview") || "").replace(/\s+/g, " ").trim();
    // no text in the mail (images only): its attachment names, when Rekindle has read it
    const id = hdr.folder.URI + "#" + hdr.messageKey;
    if (!text && this.fallbacks?.has(id)) text = this.fallbacks.get(id);
    el.textContent = text;
    el.dataset.key = hdr.messageKey;
    if (!text) this.queuePreview(hdr);
  }

  /** Ask the folder for missing previews (local folders answer at once, IMAP fetches), then refill those rows */
  queuePreview(hdr) {
    this.previewAsked ??= new Set();
    const id = hdr.folder.URI + "#" + hdr.messageKey;
    if (this.previewAsked.has(id)) return;
    this.previewAsked.add(id);
    this.previewQueue ??= new Map();
    const list = this.previewQueue.get(hdr.folder) || [];
    list.push(hdr.messageKey);
    this.previewQueue.set(hdr.folder, list);
    if (this.previewTimer) return;
    this.previewTimer = this.win.setTimeout(() => {
      this.previewTimer = 0;
      const queue = this.previewQueue;
      this.previewQueue = new Map();
      // Betterbird's own preview first; whatever is still empty afterwards Rekindle reads itself
      const refill = (folder, keys) => {
        for (const r of this.tbody?.querySelectorAll("tr") || []) this.updatePreviewIfEmpty(r, true);
        for (const key of keys) {
          let hdr = null;
          try { hdr = folder.GetMessageHeader(key); } catch (e) {}
          if (hdr && !(hdr.getStringProperty("preview") || "").trim()) this.readPreview(hdr);
        }
      };
      for (const [folder, keys] of queue) {
        try {
          const listener = { OnStartRunningUrl() {}, OnStopRunningUrl: () => refill(folder, keys), QueryInterface: ChromeUtils.generateQI(["nsIUrlListener"]) };
          const async = folder.fetchMsgPreviewText(keys, listener);
          if (!async) refill(folder, keys);
        } catch (e) { log("preview fetch failed: " + e); refill(folder, keys); }
      }
    }, 60);
  }

  /* Read a mail for its preview when Betterbird has none: HTML-only mail (common with Outlook), or mail
     not stored on this computer (then it is fetched from the server, like opening it would). The text is
     kept in the header's "preview", where Betterbird keeps its own. No text at all: the attachment names. */
  readPreview(hdr) {
    this.deepAsked ??= new Set();
    const id = hdr.folder.URI + "#" + hdr.messageKey;
    if (this.deepAsked.has(id)) return;
    this.deepAsked.add(id);
    (this.deepQueue ??= []).push(hdr);
    if (!this.deepRunning) this.runReadQueue();
  }
  async runReadQueue() {
    this.deepRunning = true;
    this.fallbacks ??= new Map();
    const sleep = ms => new Promise(r => this.win.setTimeout(r, ms));
    while (this.deepQueue.length && !this.stopped) {
      // give way to the reader: no fetch while you are clicking through mails (they share the IMAP connection)
      while (!this.stopped && Date.now() - (this.lastSelect || 0) < 2500) await sleep(500);
      if (this.stopped) break;
      const hdr = this.deepQueue.shift();
      const id = hdr.folder.URI + "#" + hdr.messageKey;
      // left that folder: skip it now, it is read again when you come back
      if (hdr.folder.URI !== this.win.gFolder?.URI) { this.deepAsked.delete(id); continue; }
      const msg = await new Promise(resolve => {
        const timer = this.win.setTimeout(() => resolve(null), 15000);   // never wait forever on a server
        try {
          MsgHdrToMimeMessage(hdr, null, (h, m) => { this.win.clearTimeout(timer); resolve(m); }, true, { saneBodySize: true, partsOnDemand: true });
        } catch (e) { this.win.clearTimeout(timer); resolve(null); }
      });
      if (this.stopped) break;
      let text = "";
      try { text = (msg?.coerceBodyToPlaintext(hdr.folder) || "").replace(/\s+/g, " ").trim().slice(0, 300); } catch (e) {}
      if (text) { try { hdr.setStringProperty("preview", text); } catch (e) {} }
      else {
        // no text: attachment names, else the images' alt text (newsletters often fill it in), else say so
        let names = [];
        try { names = (msg?.allUserAttachments || []).map(a => a.name).filter(Boolean); } catch (e) {}
        const html = [];
        const walk = part => { if (!part) return; if (/^text\/html/i.test(part.contentType || "") && part.body) html.push(part.body); for (const p of part.parts || []) walk(p); };
        try { walk(msg); } catch (e) {}
        const src = html.join(" ");
        const alts = [...src.matchAll(/<img\b[^>]*\balt\s*=\s*("([^"]*)"|'([^']*)')/gi)].map(m => (m[2] ?? m[3] ?? "").trim()).filter(Boolean);
        if (names.length) this.fallbacks.set(id, "📎 " + names.join(", "));
        else if (alts.length) this.fallbacks.set(id, alts.join(" · "));
        else if (/<img\b/i.test(src)) this.fallbacks.set(id, "🖼 Image only");
      }
      for (const r of this.tbody?.querySelectorAll("tr") || []) {
        if (r.querySelector(".mc-preview")?.dataset.key === String(hdr.messageKey)) this.updatePreview(r);
      }
    }
    this.deepRunning = false;
  }

  updatePreviewIfEmpty(row, noQueue = false) {
    const el = row.querySelector(".mc-preview");
    if (!el || el.textContent) return;
    if (noQueue) {
      const hdr = this.hdrFor(row);
      const text = (hdr?.getStringProperty("preview") || "").replace(/\s+/g, " ").trim();
      if (text) el.textContent = text;
      return;
    }
    this.updatePreview(row);
  }

  /* Reply count on our thread toggle, copied from Betterbird's own (hidden) toggle */
  /* "N more →" pill: N comes from Betterbird's own reply count (data-l10n-args of .thread-replies) */
  updateExpander(row) {
    const more = row?.querySelector(".mc-more");
    if (!more) return;
    let n = 0;
    try { n = JSON.parse(row.querySelector(".thread-replies")?.dataset.l10nArgs || "{}").count || 0; } catch (e) {}
    more.textContent = n ? `${n} more →` : "";
  }

  /* Open or close the thread of a row, with the fade-in for the rows that appear */
  toggleThreadAt(index, open) {
    const tree = this.win.threadTree;
    const row = tree.getRowAtIndex?.(index);
    const isOpen = row ? !row.classList.contains("collapsed") : null;
    if (open === undefined) open = !isOpen;
    if (open && isOpen === false) {
      const added = tree.expandRowAtIndex(index) || 0;
      this.win.requestAnimationFrame(() => {
        for (let i = 1; i <= added; i++) {
          const r = tree.getRowAtIndex?.(index + i);
          if (!r) continue;
          r.style.setProperty("--mc-i", i - 1);
          r.classList.add("mc-appear");
          this.win.setTimeout(() => r.classList.remove("mc-appear"), 300 + i * 45 + 100);
        }
      });
    } else if (!open && isOpen) {
      this.closeThreadAt(index);
    }
  }

  /* Close a thread the other way round: its replies fade and slide up (last one first), then
     Betterbird removes the rows */
  closeThreadAt(index, done) {
    const tree = this.win.threadTree;
    const rows = [];
    for (let i = index + 1; ; i++) {
      const r = tree.getRowAtIndex?.(i);
      if (!r || !(r.dataset.properties || "").includes("thread-children")) break;
      rows.push(r);
    }
    const reduce = this.win.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!rows.length || reduce) { tree.collapseRowAtIndex(index); done?.(); return; }
    rows.forEach((r, i) => { r.style.setProperty("--mc-i", rows.length - 1 - i); r.classList.add("mc-vanish"); });
    this.win.setTimeout(() => {
      rows.forEach(r => r.classList.remove("mc-vanish"));
      // the index can have moved if the list changed meanwhile: find the thread's first card again
      const row = tree.getRowAtIndex?.(index);
      if (row && !row.classList.contains("collapsed")) tree.collapseRowAtIndex(index);
      done?.();
    }, 180 + rows.length * 35);
  }

  /* Setting "Open a thread when I click it": clicking a closed thread opens it; selecting a mail
     outside that thread closes it again (only threads opened this way) */
  autoThread() {
    const s = avatarStore.settings;
    if (!s.conversations || s.autoOpen === false) return;
    const win = this.win, v = win.gDBView, tree = win.threadTree;
    // one row selected (a closed thread counts all its mails in numSelected, so check the rows)
    if (!v || tree.selectedIndices?.length !== 1) return;
    let hdr, root;
    try { hdr = v.getMsgHdrAt(tree.selectedIndex); root = v.getThreadContainingMsgHdr(hdr).getRootHdr(); } catch (e) { return; }
    const same = (a, b) => a && b && a.messageKey === b.messageKey && a.folder === b.folder;
    if (this.autoOpened && !same(this.autoOpened, root)) {
      try {
        const i = v.findIndexOfMsgHdr(this.autoOpened, false);
        if (i >= 0 && tree.getRowAtIndex?.(i) && !tree.getRowAtIndex(i).classList.contains("collapsed")) this.closeThreadAt(i);
      } catch (e) {}
      this.autoOpened = null;
    }
    const idx = tree.selectedIndex;
    const row = tree.getRowAtIndex?.(idx);
    if (row?.classList.contains("children") && row.classList.contains("collapsed")) {
      this.toggleThreadAt(idx, true);
      this.autoOpened = root;
    }
  }

  /* Thread mode. Default: threads always expanded (kExpandAll view flag, persisted per folder
     by Betterbird). With "Collapse threads" (settings.conversations) on: threads collapsed,
     one card per conversation, and the toggle gets its own column. */
  expandAll(attempt = 0) {
    const win = this.win;
    const w = win.gViewWrapper;
    const v = w?.dbView;
    if (!v) { if (attempt < 10) win.setTimeout(() => this.expandAll(attempt + 1), 300); return; }
    const conv = !!avatarStore.settings.conversations;
    try {
      const flag = Ci.nsMsgViewFlagsType.kExpandAll;
      if (!conv && !(v.viewFlags & flag)) {
        w._viewFlags = w._viewFlags | flag;
        v.doCommand(Ci.nsMsgViewCommandType.expandAll);
        log("expandAll applied to " + (win.gFolder?.URI || "?"));
      } else if (conv && (v.viewFlags & flag)) {
        w._viewFlags = w._viewFlags & ~flag;
        v.doCommand(Ci.nsMsgViewCommandType.collapseAll);
        log("threads collapsed in " + (win.gFolder?.URI || "?"));
      }
      w._threadExpandAll = !conv;
    } catch (e) { log("thread mode failed: " + e); }
  }

  /* Card height: Betterbird fixes the row height in JS (threadPane.densityChange), so extra
     padding needs extra height. Wrap densityChange to add settings.cardSpacing pixels. */
  /**
   * Quick Filter chips on one row: the ones that don't fit hide from right to left and show up
   * at the top of the filter menu (the sliders button), still usable from there.
   */
  installChipOverflow() {
    const { doc, win } = this;
    const group = doc.querySelector("#quickFilterBarContainer .quickFilterButtons");
    const menu = doc.getElementById("quickFilterButtonsContext");
    if (!group || !menu) return;
    const chips = () => [...group.querySelectorAll("button")];
    const layout = () => {
      for (const b of chips()) b.removeAttribute("mc-overflow");
      const room = group.clientWidth;
      if (!room) return;
      const gap = parseFloat(win.getComputedStyle(group).columnGap) || 0;
      let used = 0, out = false;
      for (const b of chips()) {
        if (b.hidden) continue;                    // switched off by the user in the menu
        used += (used ? gap : 0) + b.getBoundingClientRect().width;
        if (out || used > room + 0.5) { out = true; b.setAttribute("mc-overflow", "true"); }
      }
      const extra = chips().filter(b => b.hasAttribute("mc-overflow"));
      const dd = doc.getElementById("qfd-dropdown");
      dd?.toggleAttribute("mc-overflow-active", extra.some(b => b.pressed || b.getAttribute("aria-pressed") === "true"));
    };
    let pending = 0;
    const schedule = () => { if (!pending) pending = win.requestAnimationFrame(() => { pending = 0; layout(); }); };
    this.chipResize = new win.ResizeObserver(schedule);
    this.chipResize.observe(group);
    this.chipMutations = new win.MutationObserver(schedule);
    this.chipMutations.observe(group, { subtree: true, attributes: true, attributeFilter: ["hidden", "aria-pressed"] });
    this.onChipMenu = e => {
      if (e.target !== menu) return;
      for (const el of menu.querySelectorAll(".mc-qf-overflow")) el.remove();
      const extra = chips().filter(b => b.hasAttribute("mc-overflow") && !b.hidden);
      if (!extra.length) return;
      const first = menu.firstElementChild;
      for (const b of extra) {
        const item = doc.createXULElement("menuitem");
        item.className = "mc-qf-overflow";
        item.setAttribute("type", "checkbox");
        item.setAttribute("label", b.textContent.trim());
        if (b.pressed || b.getAttribute("aria-pressed") === "true") item.setAttribute("checked", "true");
        item.addEventListener("command", () => { b.click(); });
        menu.insertBefore(item, first);
      }
      const sep = doc.createXULElement("menuseparator");
      sep.className = "mc-qf-overflow";
      menu.insertBefore(sep, first);
      // the native items below choose which buttons the bar shows; say so, or the names appear twice unexplained
      const caption = doc.createXULElement("menuitem");
      caption.className = "mc-qf-overflow";
      caption.setAttribute("label", "Buttons in the bar");
      caption.setAttribute("disabled", "true");
      menu.insertBefore(caption, first);
    };
    menu.addEventListener("popupshowing", this.onChipMenu);
    schedule();
  }

  /**
   * Folder pane "Tags": dots in each tag's colour, rows in tag order (follows reordering on the
   * settings page), and a header that folds the list away (remembered in a pref).
   */
  installTagFolders() {
    const { doc, win } = this;
    const PREF = "extensions.minimalcards.tagsFolded";
    const apply = () => {
      const mode = doc.querySelector('#folderTree > li[data-mode="tags"]');
      if (!mode) return;
      const list = mode.querySelector(":scope > ul");
      const rows = [...(list?.querySelectorAll(":scope > li[data-tag-key]") || [])];
      for (const li of rows) {
        let color = "";
        try { color = MailServices.tags.getColorForKey(li.dataset.tagKey) || ""; } catch (e) {}
        li.style.setProperty("--mc-tag-dot", color || "var(--layout-color-3)");
      }
      const sorted = [...rows].sort((a, b) => tagOrder(a.dataset.tagKey).localeCompare(tagOrder(b.dataset.tagKey)));
      if (list && sorted.some((li, i) => li !== rows[i])) list.append(...sorted);
      mode.toggleAttribute("mc-folded", Services.prefs.getBoolPref(PREF, false));
      const name = mode.querySelector(":scope > .mode-container .mode-name");
      if (name && !name._mcFold) {
        name._mcFold = true;
        name.setAttribute("role", "button");
        name.title = "Show or hide the tags";
        name._mcFoldClick = e => {
          e.stopPropagation();
          Services.prefs.setBoolPref(PREF, !Services.prefs.getBoolPref(PREF, false));
        };
        name.addEventListener("click", name._mcFoldClick);
      }
    };
    this.tagObserver = { observe: () => win.setTimeout(apply, 50) };
    Services.prefs.addObserver("mailnews.tags.", this.tagObserver);
    Services.prefs.addObserver(PREF, this.tagObserver);
    const tree = doc.getElementById("folderTree");
    if (tree) {
      this.tagTreeObserver = new win.MutationObserver(() => { if (!this.tagApplying) { this.tagApplying = true; win.setTimeout(() => { apply(); this.tagApplying = false; }, 30); } });
      this.tagTreeObserver.observe(tree, { childList: true });
    }
    apply();
  }

  installRowHeight() {
    const tp = this.win.threadPane;
    if (!tp || tp._mcDensity) return;
    const orig = tp.densityChange;
    tp._mcDensity = orig;
    tp.densityChange = async function (...args) {
      await orig.apply(this, args);
      try {
        const cls = tp._mcWin.customElements.get("thread-card");
        cls.ROW_HEIGHT += rowExtra();
      } catch (e) {}
    };
    tp._mcWin = this.win;
    this.applyRowHeight();
    // 2 <-> 3 lines or a density change: the preview line comes or goes at once
    this.cardPrefObserver = { observe: () => this.win.setTimeout(() => {
      applyLayoutToDoc(this.doc);
      for (const row of this.doc.querySelectorAll("#threadTree tbody tr")) this.updatePreview(row);
    }, 50) };
    for (const k of ["mail.threadpane.cardsview.rowcount", "mail.uidensity"]) Services.prefs.addObserver(k, this.cardPrefObserver);
  }

  applyRowHeight() {
    const tp = this.win.threadPane;
    this.doc.documentElement.style.setProperty("--mc-card-pad", (4 + cardSpacing() / 2) + "px");
    try { tp?.updateThreadItemSize?.(); } catch (e) { log("row height failed: " + e); }
  }

  updateTags(row) {
    if (!row) return;
    const tagsEl = row.querySelector("thread-card-tags");
    const chips = row.querySelector(".mc-tags");
    if (!tagsEl || !chips) return;
    const keys = (tagsEl.getAttribute("tags") || "").split(" ").filter(k => k && MailServices.tags.isValidKey(k))
      .sort((a, b) => tagOrder(a).localeCompare(tagOrder(b)));   // same order as the Tag menu
    const sig = keys.join(" ");
    if (chips.dataset.sig === sig) return;
    chips.dataset.sig = sig;
    chips.replaceChildren();
    for (const key of keys.slice(0, 3)) {
      const chip = this.doc.createElement("span");
      chip.className = "mc-tag";
      chip.textContent = MailServices.tags.getTagForKey(key);
      chip.title = chip.textContent;   // compact density shows tags as dots, the name on hover
      const color = MailServices.tags.getColorForKey(key);
      if (color) chip.style.setProperty("--mc-tag-color", color);
      chips.append(chip);
    }
  }

  /* After delete / archive, Betterbird selects the next message and opens it.
     In Junk/Spam folders that would open the next spam message, so there the
     next selection change is cancelled. Everywhere else the stock behaviour stays. */
  installDeleteGuard() {
    const win = this.win;
    const cc = win.commandController;
    if (cc && !cc.__mcWrapped) {
      const orig = cc.doCommand;
      cc.__mcOrig = orig;
      cc.doCommand = function (command, ...args) {
        if (SUPPRESS_AFTER.includes(command) && isJunkFolder(win.gDBView?.hdrForFirstSelectedMessage?.folder || win.gFolder)) { win.__mcSuppressUntil = Date.now() + 1500; log("junk: " + command + ", next message not opened"); }
        return orig.call(this, command, ...args);
      };
      cc.__mcWrapped = true;
    }
    if (win.__mcOnSelect) win.threadTree.removeEventListener("select", win.__mcOnSelect);
    this.onSelect = () => {
      const t = win.threadTree;
      this.lastSelect = Date.now();   // the preview reader waits: the mail you opened gets the connection first
      if (win.__mcSuppressUntil && Date.now() < win.__mcSuppressUntil) {
        win.__mcSuppressUntil = 0;
        if (t.selectedIndex !== -1) { t.selectedIndex = -1; log("cleared selection after delete"); }
        return;
      }
    };
    win.__mcOnSelect = this.onSelect;
    win.threadTree.addEventListener("select", this.onSelect);
    log("select listener attached");
    this.onFolderChange = () => { this.expandAll(); this.win.setTimeout(() => this.renderPinned(), 50); };
    win.addEventListener("folderURIChanged", this.onFolderChange);
    this.expandAll();
    // Delete pressed while the message pane has focus goes through about:message
    const mb = this.doc.getElementById("messageBrowser");
    const wrapMsg = () => {
      const mw = mb?.contentWindow;
      const mcc = mw?.commandController;
      if (!mcc || mcc.__mcWrapped) return;
      const o = mcc.doCommand;
      mcc.__mcOrig = o;
      mcc.doCommand = function (command, ...args) {
        if (SUPPRESS_AFTER.includes(command) && isJunkFolder(win.gDBView?.hdrForFirstSelectedMessage?.folder || win.gFolder)) { win.__mcSuppressUntil = Date.now() + 1500; log("junk (message pane): " + command + ", next message not opened"); }
        return o.call(this, command, ...args);
      };
      mcc.__mcWrapped = true;
    };
    wrapMsg();
    mb?.addEventListener("load", wrapMsg, true);
    this.msgBrowser = mb; this.wrapMsg = wrapMsg;
  }

  /* The person shown on a card: the author, or the recipient in Sent-like folders.
     Returns { name, email } or null. */
  correspondent(row) {
    if (!row || typeof row.index !== "number") return null;
    try {
      const view = this.win.gDBView || this.win.gViewWrapper?.dbView;
      const hdr = view?.getMsgHdrAt(row.index);
      if (!hdr) return null;
      const shown = (row.querySelector(".sender")?.textContent || "").trim();
      const parse = s => { try { return MailServices.headerParser.parseDecodedHeader(s || ""); } catch (e) { return []; } };
      const author = parse(hdr.mime2DecodedAuthor)[0] || null;
      if (!shown) return author;
      const matches = p => p && (shown.includes(p.email) || (p.name && shown.includes(p.name)));
      if (matches(author)) return author;
      for (const r of parse(hdr.mime2DecodedRecipients)) if (matches(r)) return r;
      return author;
    } catch (e) { return null; }
  }

  updateAvatar(row) {
    if (!row) return;
    const avatar = row.querySelector(".mc-avatar");
    const sender = row.querySelector(".sender");
    if (!avatar || !sender) return;
    const text = sender.title || sender.textContent || "";   // title keeps the full "Name <address>"
    // Sender shown as the name only (Customize: "Sender: name"), full address in the tooltip.
    // Betterbird writes "Name <address>" into the card; rewriting it is safe: it refills on recycle.
    if (avatarStore.settings.senderFull !== true) {
      const m = text.match(/^\s*"?([^"<]+?)"?\s*<[^>]+>\s*$/);
      if (m && sender.textContent !== m[1]) sender.textContent = m[1];
    }
    this.updateExpander(row);
    this.updatePreview(row);
    if (avatar.dataset.for === text && avatar.dataset.gen === avatarStore.generation) return;
    avatar.dataset.for = text;
    avatar.dataset.gen = avatarStore.generation;
    const who = this.correspondent(row);
    const email = who?.email || (text.match(/<([^>]+)>/)?.[1] ?? (text.includes("@") ? text.trim() : ""));
    const hdr = this.hdrFor(row);
    if (hdr && this.win.gFolder && avatarStore.pinnedIds(this.win.gFolder.URI).has(hdr.messageId)) row.dataset.mcPinned = "1";
    else delete row.dataset.mcPinned;
    this.paintAvatar(avatar, text, email, isNoIconFolder(hdr?.folder || this.win.gFolder));
  }

  hdrFor(row) {
    if (!row || typeof row.index !== "number") return null;
    try { return (this.win.gDBView || this.win.gViewWrapper?.dbView)?.getMsgHdrAt(row.index) || null; } catch (e) { return null; }
  }

  /* Fill an avatar element for a sender (shared by list rows and pinned cards) */
  paintAvatar(avatar, text, email, noFetch = false) {
    const custom = avatarStore.lookup(email);
    const host = (email.split("@")[1] || "").toLowerCase();
    const pin = custom ? null : avatarStore.pin(host);
    let image = custom?.image || avatarStore.photo(email);
    let kind = "img";
    if (!image && !custom) {
      const icon = avatarStore.icon(host, pin, (d, u, f) => this.fetchIcon(d, u, f), noFetch);
      if (icon) { image = icon; kind = "icon"; }
    }
    delete avatar.dataset.img; delete avatar.dataset.icon;
    if (image) {
      avatar.textContent = "";
      avatar.dataset[kind] = "1";
      avatar.style.setProperty("--mc-img", `url("${image.replace(/"/g, '\\"')}")`);
      avatar.style.removeProperty("--mc-hue");
      return;
    }
    avatar.style.removeProperty("--mc-img");
    avatar.textContent = (custom?.initials || pin?.initials || "").trim() || initials(text);
    const h = Number.isFinite(custom?.hue) ? custom.hue : Number.isFinite(pin?.hue) ? pin.hue : hue(text);
    avatar.style.setProperty("--mc-hue", String(h));
  }

  /* Ask background.js for a service icon, once per domain. The result comes back
     through storage -> setData, which also clears the in-flight mark. */
  fetchIcon(domain, url, fallbacks = []) {
    const store = avatarStore;
    if (store.fetching.has(domain)) return;
    store.fetching.add(domain);
    if (!store.iconListeners.size) { log("icon wanted for " + domain + " but background is not listening"); return; }
    for (const fire of store.iconListeners) { try { fire.async(domain, url, fallbacks); } catch (e) {} }
    this.win.setTimeout(() => store.fetching.delete(domain), 60000);
  }

  /* Re-render every avatar (overrides or address book changed) */
  refreshAvatars() {
    if (!this.tbody) return;
    for (const row of this.tbody.querySelectorAll("tr")) this.updateAvatar(row);
    this.renderPinned();
    this.paintMuteBadges();
  }

  /* ---- context menus: "Mute notifications" on folders/accounts, "Pin to top" on messages ---- */
  installMenus() {
    const { doc, win } = this;
    const fpc = doc.getElementById("folderPaneContext");
    if (fpc && !doc.getElementById("mc-mute")) {
      const item = doc.createXULElement("menuitem");
      item.id = "mc-mute";
      item.setAttribute("type", "checkbox");
      item.setAttribute("label", "Mute notifications");
      const anchor = doc.getElementById("folderPaneContext-settings") || doc.getElementById("folderPaneContext-properties");
      anchor ? anchor.before(item) : fpc.append(item);
      this.onFolderMenuShowing = e => {
        if (e.target !== fpc) return;
        const f = win.folderPaneContextMenu?.activeFolder;
        if (!f) { item.hidden = true; return; }
        item.hidden = false;
        item.setAttribute("label", f.isServer ? "Mute notifications for this account" : "Mute notifications for this folder");
        const muted = f.isServer ? avatarStore.muted.servers.includes(f.server.key) : avatarStore.muted.folders.includes(f.URI);
        item.setAttribute("checked", muted ? "true" : "false");
      };
      fpc.addEventListener("popupshowing", this.onFolderMenuShowing);
      item.addEventListener("command", () => {
        const f = win.folderPaneContextMenu?.activeFolder;
        if (!f) return;
        const m = { servers: [...avatarStore.muted.servers], folders: [...avatarStore.muted.folders] };
        const list = f.isServer ? m.servers : m.folders, key = f.isServer ? f.server.key : f.URI;
        list.includes(key) ? list.splice(list.indexOf(key), 1) : list.push(key);
        avatarStore.muted = m;
        avatarStore.save("muted", m);
        this.paintMuteBadges();
        log((list.includes(key) ? "muted " : "unmuted ") + key);
      });
    }
    if (fpc && !doc.getElementById("mc-noicons")) {
      const item = doc.createXULElement("menuitem");
      item.id = "mc-noicons";
      item.setAttribute("type", "checkbox");
      const mute = doc.getElementById("mc-mute");
      mute ? mute.after(item) : fpc.append(item);
      this.onNoIconsShowing = e => {
        if (e.target !== fpc) return;
        const f = win.folderPaneContextMenu?.activeFolder;
        if (!f || !avatarStore.settings.favicons) { item.hidden = true; return; }
        item.hidden = false;
        item.setAttribute("label", f.isServer ? "Don't look up icons for this account" : "Don't look up icons for this folder");
        const on = f.isServer ? avatarStore.noicons.servers.includes(f.server.key) : avatarStore.noicons.folders.includes(f.URI);
        item.setAttribute("checked", on ? "true" : "false");
      };
      fpc.addEventListener("popupshowing", this.onNoIconsShowing);
      item.addEventListener("command", () => {
        const f = win.folderPaneContextMenu?.activeFolder;
        if (!f) return;
        const n = { servers: [...avatarStore.noicons.servers], folders: [...avatarStore.noicons.folders], names: { ...avatarStore.noicons.names } };
        const list = f.isServer ? n.servers : n.folders, key = f.isServer ? f.server.key : f.URI;
        if (list.includes(key)) { list.splice(list.indexOf(key), 1); delete n.names[key]; }
        else { list.push(key); n.names[key] = f.isServer ? f.server.prettyName : `${(f.localizedName || f.name)} (${f.server.prettyName})`; }
        avatarStore.noicons = n;
        avatarStore.save("noicons", n);
        minimalCards.instance?.purgeIcons("exclusion changed");
        log((list.includes(key) ? "icon lookups off for " : "icon lookups on for ") + key);
      });
    }
    if (fpc && !doc.getElementById("mc-hidefolder")) {
      const item = doc.createXULElement("menuitem");
      item.id = "mc-hidefolder";
      const after = doc.getElementById("mc-noicons") || doc.getElementById("mc-mute");
      after ? after.after(item) : fpc.append(item);
      // "Show hidden folders": a checkbox here and in the folder pane header's ⋯ menu (session only)
      const makeShow = (id) => {
        const m = doc.createXULElement("menuitem");
        m.id = id;
        m.setAttribute("type", "checkbox");
        m.setAttribute("label", "Show hidden folders");
        m.addEventListener("command", () => {
          const inst = minimalCards.instance;
          if (!inst) return;
          inst.showHidden = !inst.showHidden;
          inst.applyHiddenEverywhere();
        });
        return m;
      };
      const show = makeShow("mc-showhidden");
      item.after(show);
      const more = doc.getElementById("folderPaneMoreContext");
      const showMore = more && !doc.getElementById("mc-showhidden-more") ? makeShow("mc-showhidden-more") : null;
      if (showMore) {
        const sep = doc.getElementById("separatorBeforeHideFolderPaneHeaderOption");
        if (sep) sep.before(showMore); else more.append(showMore);
      }
      const anyHidden = () => avatarStore.hidden.servers.length + avatarStore.hidden.folders.length > 0;
      const isHidden = f => f.isServer ? avatarStore.hidden.servers.includes(f.server.key) : avatarStore.hidden.folders.includes(f.URI);
      this.onHideShowing = e => {
        if (e.target === more && showMore) {
          showMore.hidden = !anyHidden();
          showMore.setAttribute("checked", String(!!minimalCards.instance?.showHidden));
          return;
        }
        if (e.target !== fpc) return;
        const f = win.folderPaneContextMenu?.activeFolder;
        show.hidden = !anyHidden();
        show.setAttribute("checked", String(!!minimalCards.instance?.showHidden));
        if (!f) { item.hidden = true; return; }
        item.hidden = false;
        const what = f.isServer ? "account" : "folder";
        item.setAttribute("label", isHidden(f) ? `Unhide this ${what}` : `Hide this ${what}`);
      };
      fpc.addEventListener("popupshowing", this.onHideShowing);
      more?.addEventListener("popupshowing", this.onHideShowing);
      item.addEventListener("command", () => {
        const f = win.folderPaneContextMenu?.activeFolder;
        if (!f) return;
        const h = { servers: [...avatarStore.hidden.servers], folders: [...avatarStore.hidden.folders] };
        const list = f.isServer ? h.servers : h.folders, key = f.isServer ? f.server.key : f.URI;
        const at = list.indexOf(key);
        if (at >= 0) list.splice(at, 1); else list.push(key);
        avatarStore.hidden = h;
        avatarStore.save("hidden", h);
        minimalCards.instance?.applyHiddenEverywhere();
        log((at >= 0 ? "unhidden " : "hidden ") + key);
      });
    }
    const mc = doc.getElementById("mailContext");
    if (mc && !doc.getElementById("mc-pin")) {
      const item = doc.createXULElement("menuitem");
      item.id = "mc-pin";
      item.setAttribute("label", "Pin to top");
      const anchor = doc.getElementById("mailContext-archive");
      anchor ? anchor.before(item) : mc.append(item);
      this.onMailMenuShowing = e => {
        if (e.target !== mc) return;
        const hdr = win.gDBView?.hdrForFirstSelectedMessage;
        const folder = win.gFolder;
        if (!hdr || !folder || win.gDBView.numSelected !== 1) { item.hidden = true; return; }
        item.hidden = false;
        item.setAttribute("label", avatarStore.pinnedIds(folder.URI).has(hdr.messageId) ? "Unpin from top" : "Pin to top");
      };
      mc.addEventListener("popupshowing", this.onMailMenuShowing);
      item.addEventListener("command", () => {
        const hdr = win.gDBView?.hdrForFirstSelectedMessage;
        if (hdr && win.gFolder) this.togglePin(hdr, win.gFolder.URI);
      });
    }
  }

  togglePin(hdr, folderURI) {
    const all = { ...avatarStore.pinned };
    const list = [...(all[folderURI] || [])];
    const i = list.findIndex(p => p.id === hdr.messageId);
    if (i >= 0) list.splice(i, 1);
    else list.unshift({ id: hdr.messageId, subject: hdr.mime2DecodedSubject, author: hdr.mime2DecodedAuthor, date: hdr.date });
    if (list.length) all[folderURI] = list; else delete all[folderURI];
    avatarStore.pinned = all;
    avatarStore.save("pinned", all);
    avatarStore.generation = String(Date.now());
    this.refreshAvatars();
    log((i >= 0 ? "unpinned " : "pinned ") + hdr.messageId);
  }

  /* ---- pinned section above the message list ---- */
  installPinned() {
    const { doc, win } = this;
    if (doc.getElementById("mc-pinned")) { this.pinnedBox = doc.getElementById("mc-pinned"); return; }
    const box = doc.createElement("div");
    box.id = "mc-pinned";
    box.hidden = true;
    const head = doc.createElement("div");
    head.className = "mc-pinned-head";
    head.textContent = "Pinned";
    const list = doc.createElement("div");
    list.className = "mc-pinned-list";
    box.append(head, list);
    doc.getElementById("threadTree").before(box);
    this.pinnedBox = box;
    this.onPinnedClick = e => {
      const card = e.target.closest(".mc-pin-card");
      if (!card) return;
      if (e.target.closest(".mc-pin-remove")) {
        const hdr = this.hdrForId(card.dataset.id);
        if (hdr) this.togglePin(hdr, win.gFolder.URI);
        return;
      }
      const hdr = this.hdrForId(card.dataset.id);
      if (!hdr) return;
      const idx = win.gDBView?.findIndexOfMsgHdr(hdr, true) ?? -1;
      if (idx >= 0) { win.threadTree.selectedIndex = idx; win.threadTree.scrollToIndex(idx, true); }
    };
    box.addEventListener("click", this.onPinnedClick);
    this.onSelectForPinned = () => { this.renderPinned(true); this.autoThread(); };
    win.threadTree.addEventListener("select", this.onSelectForPinned);
    this.renderPinned();
  }

  hdrForId(id) {
    try { return this.win.gFolder?.msgDatabase?.getMsgHdrForMessageID(id) || null; } catch (e) { return null; }
  }

  renderPinned(stateOnly = false) {
    const { doc, win } = this;
    const box = this.pinnedBox;
    if (!box) return;
    const folder = win.gFolder;
    const pins = folder ? avatarStore.pinned[folder.URI] || [] : [];
    const list = box.querySelector(".mc-pinned-list");
    if (stateOnly && list.children.length === pins.length) {
      for (const card of list.children) {
        const hdr = this.hdrForId(card.dataset.id);
        card.classList.toggle("unread", !!hdr && !hdr.isRead);
        card.classList.toggle("selected", !!hdr && win.gDBView?.hdrForFirstSelectedMessage === hdr);
      }
      return;
    }
    list.replaceChildren();
    const fmt = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
    const fmtDate = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
    for (const p of pins) {
      const hdr = this.hdrForId(p.id);
      if (!hdr) continue;   // moved or deleted: not shown (the pin stays until you unpin or it comes back)
      const card = doc.createElement("div");
      card.className = "mc-pin-card";
      card.dataset.id = p.id;
      card.classList.toggle("unread", !hdr.isRead);
      const avatar = doc.createElement("div");
      avatar.className = "mc-avatar";
      const author = hdr.mime2DecodedAuthor || p.author || "";
      let email = "";
      try { email = MailServices.headerParser.parseDecodedHeader(author)[0]?.email || ""; } catch (e) {}
      const shown = author.replace(/\s*<[^>]*>/, "").replace(/^"|"$/g, "") || email;
      this.paintAvatar(avatar, shown, email, isNoIconFolder(hdr.folder));
      const main = doc.createElement("div");
      main.className = "mc-pin-main";
      const sender = doc.createElement("div"); sender.className = "mc-pin-sender"; sender.textContent = shown;
      const subject = doc.createElement("div"); subject.className = "mc-pin-subject"; subject.textContent = hdr.mime2DecodedSubject || p.subject || "(no subject)";
      main.append(sender, subject);
      const d = new Date(hdr.date / 1000);
      const date = doc.createElement("div"); date.className = "mc-pin-date";
      date.textContent = (Date.now() - d) < 86400e3 && d.getDate() === new Date().getDate() ? fmt.format(d) : fmtDate.format(d);
      const remove = doc.createElement("button"); remove.className = "mc-pin-remove"; remove.title = "Unpin"; remove.textContent = "×";
      card.append(avatar, main, date, remove);
      list.append(card);
    }
    box.hidden = !list.children.length;
  }

  /* ---- bell-off badge on muted accounts / folders in the folder pane ---- */
  installMuteBadges() {
    const tree = this.doc.getElementById("folderTree");
    if (!tree) return;
    this.folderObserver = new this.win.MutationObserver(() => {
      this.win.clearTimeout(this.muteTimer);
      this.muteTimer = this.win.setTimeout(() => this.paintMuteBadges(), 150);
    });
    this.folderObserver.observe(tree, { childList: true, subtree: true });
    this.paintMuteBadges();
  }

  paintMuteBadges() {
    const tree = this.doc.getElementById("folderTree");
    if (!tree) return;
    for (const li of tree.querySelectorAll("li")) {
      let muted = false;
      try {
        const f = li.uri ? MailServices.folderLookup.getFolderForURL(li.uri) : null;
        muted = !!f && (f.isServer ? avatarStore.muted.servers.includes(f.server.key) : avatarStore.muted.folders.includes(f.URI));
      } catch (e) {}
      const name = li.querySelector(":scope > .container > .name");
      let badge = name?.nextElementSibling?.classList.contains("mc-muted") ? name.nextElementSibling : null;
      if (muted && name && !badge) { badge = this.doc.createElement("span"); badge.className = "mc-muted"; badge.title = "Notifications muted"; name.after(badge); }
      else if (!muted && badge) badge.remove();
    }
  }

  stop() {
    this.observer?.disconnect();
    this.tagTreeObserver?.disconnect();
    if (this.tagObserver) { Services.prefs.removeObserver("mailnews.tags.", this.tagObserver); Services.prefs.removeObserver("extensions.minimalcards.tagsFolded", this.tagObserver); }
    this.chipResize?.disconnect();
    this.chipMutations?.disconnect();
    if (this.onChipMenu) this.doc.getElementById("quickFilterButtonsContext")?.removeEventListener("popupshowing", this.onChipMenu);
    for (const b of this.doc.querySelectorAll("[mc-overflow]")) b.removeAttribute("mc-overflow");
    if (this.sweep) this.win.clearInterval(this.sweep);
    this.win.threadTree?.removeEventListener("select", this.onSelect);
    if (this.onFolderChange) this.win.removeEventListener("folderURIChanged", this.onFolderChange);
    this.tbody?.removeEventListener("mousedown", this.onMouseDown, true);
    this.tbody?.removeEventListener("click", this.onClick, true);
    this.tbody?.removeEventListener("contextmenu", this.onContextMenu, true);
    this.folderObserver?.disconnect();
    if (this.onFolderMenuShowing) this.doc.getElementById("folderPaneContext")?.removeEventListener("popupshowing", this.onFolderMenuShowing);
    if (this.onMailMenuShowing) this.doc.getElementById("mailContext")?.removeEventListener("popupshowing", this.onMailMenuShowing);
    if (this.onNoIconsShowing) this.doc.getElementById("folderPaneContext")?.removeEventListener("popupshowing", this.onNoIconsShowing);
    this.doc.getElementById("mc-noicons")?.remove();
    if (this.onHideShowing) {
      this.doc.getElementById("folderPaneContext")?.removeEventListener("popupshowing", this.onHideShowing);
      this.doc.getElementById("folderPaneMoreContext")?.removeEventListener("popupshowing", this.onHideShowing);
    }
    this.doc.getElementById("mc-hidefolder")?.remove();
    this.doc.getElementById("mc-hidden")?.remove();
    if (this.onSelectForPinned) this.win.threadTree?.removeEventListener("select", this.onSelectForPinned);
    if (this.cardPrefObserver) for (const k of ["mail.threadpane.cardsview.rowcount", "mail.uidensity"]) Services.prefs.removeObserver(k, this.cardPrefObserver);
    const tp = this.win.threadPane;
    if (tp?._mcDensity) { tp.densityChange = tp._mcDensity; delete tp._mcDensity; try { tp.updateThreadItemSize(); } catch (e) {} }
    this.doc.getElementById("mc-mute")?.remove();
    this.doc.getElementById("mc-pin")?.remove();
    this.doc.getElementById("mc-pinned")?.remove();
    this.doc.getElementById(STYLE_ID)?.remove();
    this.stopped = true; this.deepQueue = [];
    if (this.onReaderLoad) this.readerBrowser?.removeEventListener("load", this.onReaderLoad, true);
    scrubDoc(this.readerBrowser?.contentDocument);
    // hooks into Betterbird's own code: put the originals back
    for (const c of [this.win.commandController, this.msgBrowser?.contentWindow?.commandController]) {
      if (c?.__mcWrapped && c.__mcOrig) { c.doCommand = c.__mcOrig; delete c.__mcOrig; delete c.__mcWrapped; }
    }
    if (this.wrapMsg) this.msgBrowser?.removeEventListener("load", this.wrapMsg, true);
    if (this.win.__mcOnSelect) { this.win.threadTree?.removeEventListener("select", this.win.__mcOnSelect); delete this.win.__mcOnSelect; }
    delete this.win.__mcSuppressUntil;
    const bar = this.doc.getElementById("quick-filter-bar");
    if (bar?._mcAlways) { bar._mcAlways.disconnect(); delete bar._mcAlways; }
    for (const name of this.doc.querySelectorAll(".mode-name")) {
      if (name._mcFoldClick) { name.removeEventListener("click", name._mcFoldClick); delete name._mcFoldClick; delete name._mcFold; name.removeAttribute("role"); name.removeAttribute("title"); }
    }
    scrubDoc(this.doc);
    // stock row height and a fresh render of the list
    try { tp?.densityChange?.(); } catch (e) {}
    try { tp?.updateThreadItemSize?.(); this.win.threadTree?.invalidate?.(); } catch (e) {}
  }
}

/* Remote-content sync. Betterbird keeps "allow remote content from <sender>" as a
   permission per address. These are mirrored into an address book (default name
   "Remote content", pref extensions.minimalcards.remoteBook); when that book is a
   CardDAV book, every machine that subscribes to it shares the same allow list.
   Three-way merge against the set seen at the last sync (a JSON file in the profile):
   new on either side is added to the other, removed on either side is removed from
   the other. A mass removal (book emptied or re-added, permissions cleared) is not
   propagated; the union is kept instead.                                        */
const REMOTE_PREFIX = "chrome://messenger/content/email=";
const PREF_REMOTE_BOOK = "extensions.minimalcards.remoteBook";
const REMOTE_TOPICS = ["perm-changed", "addrbook-contact-created", "addrbook-contact-updated", "addrbook-contact-deleted",
  "addrbook-contacts-created", "addrbook-directory-created", "addrbook-reloaded"];

const remoteSync = {
  timer: null,
  running: false,
  again: false,
  statePath: () => PathUtils.join(PathUtils.profileDir, "minimalcards-remote-sync.json"),

  bookName() {
    try { return Services.prefs.getStringPref(PREF_REMOTE_BOOK, "Remote content").trim(); } catch (e) { return "Remote content"; }
  },
  book() {
    const name = this.bookName().toLowerCase();
    if (!name) return null;
    return MailServices.ab.directories.find(d => d.dirName.trim().toLowerCase() === name) || null;
  },
  // { lowercased address: address as written }
  permitted() {
    const out = new Map();
    for (const p of Services.perms.getAllByTypes(["image"])) {
      if (p.capability !== Services.perms.ALLOW_ACTION) continue;
      const o = p.principal.origin;
      if (!o.startsWith(REMOTE_PREFIX)) continue;
      const addr = o.slice(REMOTE_PREFIX.length);
      if (addr.includes("@")) out.set(addr.toLowerCase(), addr);
    }
    return out;
  },
  listed(book) {
    const out = new Map();   // lowercased address -> [cards]
    for (const card of book.childCards) {
      if (card.isMailList) continue;
      const addrs = card.emailAddresses?.length ? card.emailAddresses : [card.primaryEmail];
      for (const a of addrs) {
        if (!a || !a.includes("@")) continue;
        const k = a.toLowerCase();
        if (!out.has(k)) out.set(k, { addr: a, cards: [] });
        out.get(k).cards.push(card);
      }
    }
    return out;
  },
  principal(addr) {
    return Services.scriptSecurityManager.createContentPrincipal(Services.io.newURI(REMOTE_PREFIX + addr), {});
  },

  schedule(delay = 2000) {
    if (this.timer) this.timer.cancel();
    this.timer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
    this.timer.initWithCallback(() => { this.timer = null; this.kick(); }, delay, Ci.nsITimer.TYPE_ONE_SHOT);
  },
  // One run at a time; changes that arrive meanwhile (including our own writes) cause one more run,
  // which finds nothing to do
  async kick() {
    if (this.running) { this.again = true; return; }
    this.running = true;
    try { await this.run(); } catch (e) { log("remote sync failed: " + e + "\n" + e.stack); }
    this.running = false;
    if (this.again) { this.again = false; this.schedule(); }
  },

  async run() {
    const book = this.book();
    if (!book) { if (!this.missingLogged) log(`remote sync: no address book named "${this.bookName()}", idle`); this.missingLogged = true; return; }
    this.missingLogged = false;
    if (book.readOnly) { log(`remote sync: book "${book.dirName}" is read-only`); return; }
    let last = null;
    try {
      const state = await IOUtils.readJSON(this.statePath());
      if (state.uid === book.UID) last = new Set(state.synced || []);   // a re-added book starts fresh (union)
    } catch (e) {}
    const perms = this.permitted();
    const cards = this.listed(book);
    const toBook = [], toPerms = [], fromBook = [], fromPerms = [];
    for (const [k, addr] of perms) if (!cards.has(k) && !last?.has(k)) toBook.push(addr);
    for (const [k, c] of cards) if (!perms.has(k) && !last?.has(k)) toPerms.push(c.addr);
    if (last) {
      for (const k of last) {
        const inPerms = perms.has(k), inBook = cards.has(k);
        if (inPerms && !inBook) fromPerms.push(perms.get(k));   // removed from the book (here or elsewhere)
        else if (!inPerms && inBook) fromBook.push(k);         // allow revoked on this machine
      }
      // A book that was emptied or permissions that were cleared must not wipe the other side
      const massive = n => n > 10 && n > last.size / 2;
      if (massive(fromPerms.length)) { log(`remote sync: ${fromPerms.length} senders missing from the book, keeping them`); toBook.push(...fromPerms.splice(0)); }
      if (massive(fromBook.length)) { log(`remote sync: ${fromBook.length} allows missing here, keeping them`); toPerms.push(...fromBook.splice(0).map(k => cards.get(k).addr)); }
    }
    for (const addr of toPerms) Services.perms.addFromPrincipal(this.principal(addr), "image", Services.perms.ALLOW_ACTION);
    for (const addr of fromPerms) Services.perms.removeFromPrincipal(this.principal(addr), "image");
    for (const addr of toBook) {
      const card = new AddrBookCard();
      card.primaryEmail = addr;
      card.displayName = addr;
      book.addCard(card);
    }
    const gone = new Set(fromBook);
    const drop = [...new Set(fromBook.flatMap(k => cards.get(k).cards))];
    if (drop.length) book.deleteCards(drop);
    for (const a of fromPerms) gone.add(a.toLowerCase());
    const synced = [...new Set([...perms.keys(), ...cards.keys(), ...toBook.map(a => a.toLowerCase())])].filter(k => !gone.has(k)).sort();
    await IOUtils.writeJSON(this.statePath(), { uid: book.UID, book: book.dirName, synced });
    const n = toBook.length + toPerms.length + fromBook.length + fromPerms.length;
    if (n || !this.ranOnce) log(`remote sync with "${book.dirName}": ${synced.length} senders` + (n ? `, +${toPerms.length} allowed, -${fromPerms.length} revoked, +${toBook.length} / -${drop.length} cards` : ", in step"));
    this.ranOnce = true;
  },

  observe(subject, topic, data) {
    if (topic === "perm-changed") {
      try {
        const p = subject?.QueryInterface(Ci.nsIPermission);
        if (p && (p.type !== "image" || !p.principal.origin.startsWith(REMOTE_PREFIX))) return;
      } catch (e) {}   // "cleared" has no subject
    } else if (topic.startsWith("addrbook-contact")) {
      const book = this.book();
      if (!book || data !== book.UID) return;
    }
    this.schedule();
  },

  start() {
    for (const t of REMOTE_TOPICS) Services.obs.addObserver(this, t);
    this.schedule(5000);   // after startup, once address books and CardDAV caches are loaded
  },
  stop() {
    for (const t of REMOTE_TOPICS) { try { Services.obs.removeObserver(this, t); } catch (e) {} }
    this.timer?.cancel(); this.timer = null;
  },
};

/* Contact mover. Betterbird's "Add to Address Book" (the star in the message header) always
   writes to the local Personal Address Book, which never syncs. With the setting on, every
   contact there is moved into a chosen address book (a CardDAV book shared between machines).
   Mailing lists and their members stay put; a contact whose addresses all exist in the
   target already, or whose UID the target already has, is left alone rather than merged.
   Setting: settings.moveContacts / settings.contactsBook, or before the settings page is
   used: prefs extensions.minimalcards.moveContacts / extensions.minimalcards.contactsBook. */
const PAB_URI = "jsaddrbook://abook.sqlite";
const contactMover = {
  timer: null,
  missing: "",
  config() {
    const s = avatarStore.settings || {};
    let on = s.moveContacts, book = s.contactsBook;
    if (on === undefined) { try { on = Services.prefs.getBoolPref("extensions.minimalcards.moveContacts", false); } catch (e) { on = false; } }
    if (!book) { try { book = Services.prefs.getStringPref("extensions.minimalcards.contactsBook", ""); } catch (e) {} }
    return { on: !!on, book: (book || "Contacts").trim() };
  },
  source() { try { return MailServices.ab.getDirectory(PAB_URI); } catch (e) { return null; } },
  target(name, src) {
    const n = name.toLowerCase();
    return MailServices.ab.directories.find(d => d !== src && d.URI !== PAB_URI && d.dirName.trim().toLowerCase() === n) || null;
  },
  schedule(delay = 1500) {
    if (this.timer) this.timer.cancel();
    this.timer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
    this.timer.initWithCallback(() => { this.timer = null; try { this.run(); } catch (e) { log("contact move failed: " + e + "\n" + e.stack); } },
      delay, Ci.nsITimer.TYPE_ONE_SHOT);
  },
  run() {
    const { on, book } = this.config();
    if (!on) return;
    const src = this.source();
    if (!src) return;
    const dst = this.target(book, src);
    if (!dst) { if (this.missing !== book) log(`contact move: no address book named "${book}"`); this.missing = book; return; }
    this.missing = "";
    if (dst.readOnly) { log(`contact move: "${dst.dirName}" is read-only`); return; }
    const inList = new Set();
    for (const list of src.childNodes) for (const c of list.childCards) inList.add(c.UID);
    // A card whose UID the target already holds came from another machine's copy of this profile:
    // adding it would overwrite that (possibly newer) contact on the server, so it stays here
    const have = new Set(), uids = new Set();
    for (const c of dst.childCards) {
      uids.add(c.UID);
      if (!c.isMailList) for (const e of c.emailAddresses) have.add(e.toLowerCase());
    }
    const moved = [];
    let kept = 0;
    for (const card of src.childCards) {
      if (card.isMailList || inList.has(card.UID)) continue;
      const emails = card.emailAddresses.map(e => e.toLowerCase());
      if (uids.has(card.UID) || (emails.length && emails.every(e => have.has(e)))) { kept++; continue; }
      dst.addCard(card);
      moved.push(card);
      for (const e of emails) have.add(e);
    }
    if (moved.length) src.deleteCards(moved);
    if (moved.length || kept) log(`contact move: ${moved.length} moved to "${dst.dirName}"` + (kept ? `, ${kept} left (already there)` : ""));
  },
  observe(subject, topic, data) {
    const src = this.source();
    if (src && data === src.UID && this.config().on) this.schedule();
  },
  start() {
    for (const t of ["addrbook-contact-created", "addrbook-contacts-created"]) Services.obs.addObserver(this, t);
    this.schedule(6000);
  },
  stop() {
    for (const t of ["addrbook-contact-created", "addrbook-contacts-created"]) { try { Services.obs.removeObserver(this, t); } catch (e) {} }
    this.timer?.cancel(); this.timer = null;
  },
};

var minimalCards = class extends ExtensionCommon.ExtensionAPI {
  constructor(extension) {
    super(extension);
    minimalCards.instance = this;
    this.decorators = new Map(); // about:3pane window -> PaneDecorator
    this.monitors = new Map();   // messenger window -> tab monitor
    this.retryTimers = new Map(); // pending "decorate this tab once it has loaded" timers -> window
    this.abObserver = { observe: () => this.invalidate("address book changed") };
  }

  /* Drop cached icons of domains seen only in Junk / excluded mailboxes */
  purgeIcons(reason) {
    Services.tm.dispatchToMainThread(() => {
      try {
        const drop = junkOnlyDomains().filter(d => d in avatarStore.icons);
        if (!drop.length) { log(`icon purge (${reason}): nothing to drop`); return; }
        const icons = { ...avatarStore.icons };
        for (const d of drop) delete icons[d];
        avatarStore.icons = icons;
        avatarStore.save("icons", icons);
        log(`icon purge (${reason}): dropped ${drop.length} (${drop.slice(0, 8).join(", ")}${drop.length > 8 ? ", …" : ""})`);
      } catch (e) { log("icon purge failed: " + e); }
    });
  }

  applyHiddenEverywhere() {
    for (const [cw] of this.decorators) applyHiddenToDoc(cw.document);
  }

  invalidate(reason) {
    avatarStore.photos.clear();
    avatarStore.generation = String(Date.now());
    for (const [, d] of this.decorators) d.refreshAvatars();
    log("avatars refreshed: " + reason);
  }

  getAPI(context) {
    const api = this;
    return {
      minimalCards: {
        async start() {
          if (!Services.prefs.getBoolPref(PREF_ENABLED, true)) { log("idle: Rekindle is switched off"); return; }
          // runs once: a second call registered a second window listener and decorator, and the two
          // fought over the page (settings applied by one, undone by the other)
          if (api.started) { log("start: already running"); return; }
          // Only one copy may run: after an in-place update a second instance of this API can start next to the
          // first one (each in its own scope), and the two would decorate the same window. The observer service
          // is shared by all scopes, so each copy announces itself and every other copy stops.
          api.token = Math.random().toString(36).slice(2);
          api.otherStarted = { observe: (s, t, data) => { if (data !== api.token && api.started) { log("another copy started: stopping this one"); api.onShutdown(false); } } };
          Services.obs.notifyObservers(null, "rekindle-started", api.token);
          Services.obs.addObserver(api.otherStarted, "rekindle-started");
          // Removal: the Add-ons Manager says so while Rekindle still runs (experiments get no uninstall call)
          api.addonListener = { onUninstalling: addon => { if (addon.id === LISTENER_ID) undoChanges(); } };
          AddonManager.addAddonListener(api.addonListener);
          api.started = true;
          try {
            const css = await readText(context.extension.rootURI.resolve("content/cards.css"));
            api.iconURL = context.extension.rootURI.resolve("icons/rekindle-line.svg");
            try {
              const bundled = JSON.parse(await readText(context.extension.rootURI.resolve("domains.json")));
              delete bundled._comment;
              avatarStore.bundledDomains = bundled;
            } catch (e) { log("domains.json not loaded: " + e); }
            ExtensionSupport.registerWindowListener(LISTENER_ID, {
              chromeURLs: ["chrome://messenger/content/messenger.xhtml"],
              onLoadWindow(win) { try { api.attachWindow(win, css); } catch (e) { log("attach failed: " + e + "\n" + e.stack); } },
              onUnloadWindow(win) { api.detachWindow(win); },
            });
            for (const t of AB_TOPICS) Services.obs.addObserver(api.abObserver, t);
            installMuteHook();
            applyOnceDefaults();
            applyLaterDefaults();   // after it: a fresh install writes the undo list first
            applyOnceLayout();
            await themeSheets.retireOldCopies().catch(e => log("old theme copies: " + e));
            await themeSheets.load(context.extension);
            debugHarness.root = context.extension.rootURI.spec;
            debugHarness.start();
            remoteSync.start();
            contactMover.start();
            log("started, css " + css.length + " bytes");
          } catch (e) {
            log("start failed: " + e + "\n" + e.stack);
            throw e;
          }
        },

        async setData(data) {
          const lower = obj => Object.fromEntries(Object.entries(obj || {}).filter(([, v]) => v && typeof v === "object").map(([k, v]) => [k.toLowerCase(), v]));
          avatarStore.overrides = lower(data.avatars);
          avatarStore.domains = lower(data.domains);
          avatarStore.icons = lower(data.icons);
          for (const d of Object.keys(avatarStore.icons)) avatarStore.fetching.delete(d);
          avatarStore.muted = { servers: Array.isArray(data.muted?.servers) ? data.muted.servers : [], folders: Array.isArray(data.muted?.folders) ? data.muted.folders : [] };
          avatarStore.layout = Object.fromEntries(LAYOUT_KEYS.map(k => [k, !!data.layout?.[k]]));
          const ni = data.noicons || {};
          avatarStore.noicons = { servers: Array.isArray(ni.servers) ? ni.servers : [], folders: Array.isArray(ni.folders) ? ni.folders : [], names: ni.names && typeof ni.names === "object" ? ni.names : {} };
          avatarStore.ignored = new Set(Array.isArray(data.ignored) ? data.ignored : []);
          avatarStore.spam = { folders: Array.isArray(data.spam?.folders) ? data.spam.folders : [] };
          avatarStore.hidden = { servers: Array.isArray(data.hidden?.servers) ? data.hidden.servers : [], folders: Array.isArray(data.hidden?.folders) ? data.hidden.folders : [] };
          if (api.started) api.applyHiddenEverywhere();
          const exSig = JSON.stringify([avatarStore.noicons.servers, avatarStore.noicons.folders, avatarStore.spam.folders]);
          if (api.started && api.exSig !== exSig) {
            const first = api.exSig === undefined;
            api.exSig = exSig;
            api.purgeIcons(first ? "startup" : "exclusion changed");
          }
          log("layout hidden: " + (LAYOUT_KEYS.filter(k => avatarStore.layout[k]).join(", ") || "nothing"));
          if (api.started) {
            for (const [win] of api.monitors) applyLayoutToWindow(win);
            for (const [cw] of api.decorators) applyLayoutToDoc(cw.document);
            applyChatPref();
          }
          avatarStore.pinned = Object.fromEntries(Object.entries(data.pinned || {}).filter(([, v]) => Array.isArray(v)));
          const s = data.settings || {};
          avatarStore.settings = { favicons: !!s.favicons, iconService: ICON_SERVICES[s.iconService] ? s.iconService : "duckduckgo",
            moveContacts: typeof s.moveContacts === "boolean" ? s.moveContacts : undefined,
            contactsBook: typeof s.contactsBook === "string" ? s.contactsBook : "",
            checkboxes: !!s.checkboxes, conversations: !!s.conversations,
            repliesMode: s.repliesMode === "all" ? "all" : "card", autoOpen: s.autoOpen !== false,
            senderFull: s.senderFull === true,
            windowButtons: s.windowButtons === "dots" ? "dots" : "system",   // the system's own buttons unless dots are picked
            listPreview: s.listPreview !== false,   // one line of the mail's text under each card
            quickFilterAlways: s.quickFilterAlways === true,
            custom: s.custom && typeof s.custom === "object" ? s.custom : {},
            cardSpacing: Number.isFinite(Number(s.cardSpacing)) && s.cardSpacing !== "" && s.cardSpacing !== undefined ? Number(s.cardSpacing) : 12 };
          if (api.started) contactMover.schedule(500);
          // The thread view is Conversations (built in); Betterbird's own experimental view stays off
          try { if (Services.prefs.getBoolPref("mail.thread.conversation.enabled", false)) { Services.prefs.setBoolPref("mail.thread.conversation.enabled", false); Services.prefs.setBoolPref("extensions.minimalcards.convThreadOff", true); } } catch (e) {}
          // main window too (Spaces bar, menus): it was updated above, before these settings were read
          if (api.started) for (const [win] of api.monitors) applyCustomToDoc(win.document);
          if (api.started) for (const [cw, d] of api.decorators) {
            applyLayoutToDoc(cw.document);
            try { if (cw.messageBrowser?.contentDocument) applyCustomToDoc(cw.messageBrowser.contentDocument); } catch (e) {}
            d.onReaderLoad?.();   // the conversation reader: margin and gap change at once
            d.expandAll();
            if (d.lastSpacing !== rowExtra()) { d.lastSpacing = rowExtra(); d.applyRowHeight(); }
          }
          const hits = Object.values(avatarStore.icons).filter(i => i.data).length;
          const misses = Object.entries(avatarStore.icons).filter(([, i]) => !i.data).map(([d, i]) => d + " (" + (i.url || "?") + ")");
          if (misses.length) log("icon misses: " + misses.join(", "));
          api.invalidate(`${Object.keys(avatarStore.overrides).length} avatars, ${Object.keys(avatarStore.domains).length} pins, ${hits} icons + ${Object.keys(avatarStore.icons).length - hits} misses, favicons ${avatarStore.settings.favicons ? "on" : "off"}`);
        },

        /* The Betterbird display settings the Customize tab shows: the same prefs as Betterbird's own
           View menu, so changing them here or there is the same thing. Only these can be written. */
        /* Same choice as the list's avatars (own picture, address-book photo, service icon, pin letters,
           initials), for the reader. Never fetches: an icon the list has not loaded yet shows letters. */
        async avatarFor(email, name) {
          const text = name ? `${name} <${email}>` : String(email || "");   // same text the list colours by
          email = String(email || "").toLowerCase();
          const custom = avatarStore.lookup(email);
          const host = (email.split("@")[1] || "").toLowerCase();
          const pin = custom ? null : avatarStore.pin(host);
          let image = custom?.image || avatarStore.photo(email), kind = "img";
          if (!image && !custom) {
            const icon = avatarStore.icon(host, pin, () => {}, true);
            if (icon) { image = icon; kind = "icon"; }
          }
          if (image) return { image, kind };
          return {
            initials: (custom?.initials || pin?.initials || "").trim() || initials(text),
            hue: Number.isFinite(custom?.hue) ? custom.hue : Number.isFinite(pin?.hue) ? pin.hue : hue(text),
          };
        },

        async getDisplayPrefs() {
          const out = {};
          const defaults = {}, branch = Services.prefs.getDefaultBranch("");
          for (const [name, type] of Object.entries(DISPLAY_PREFS)) {
            try { out[name] = type === "bool" ? Services.prefs.getBoolPref(name) : Services.prefs.getIntPref(name); } catch (e) { out[name] = null; }
            try { defaults[name] = type === "bool" ? branch.getBoolPref(name) : branch.getIntPref(name); } catch (e) { defaults[name] = null; }
            if (name in ONCE_DEFAULTS) defaults[name] = ONCE_DEFAULTS[name];   // Rekindle's own setup where it has one
          }
          out.__defaults = defaults;   // for the reset buttons: Rekindle's first-start value, else Betterbird's default
          // Thunderbird Conversations installed and on as well: both would take over the message pane
          try { out.__otherConversations = !!(await AddonManager.getAddonByID("gconversation@xulforum.org"))?.isActive; } catch (e) {}
          return out;
        },
        async setDisplayPref(name, value) {
          const type = DISPLAY_PREFS[name];
          if (!type) throw new Error("not a display setting: " + name);
          if (value === "__default") {
            // back to Rekindle's first-start value where it sets one, else to Betterbird's own default
            if (!(name in ONCE_DEFAULTS)) { Services.prefs.clearUserPref(name); return true; }
            value = ONCE_DEFAULTS[name];
          }
          if (type === "bool") Services.prefs.setBoolPref(name, !!value);
          else Services.prefs.setIntPref(name, Math.round(Number(value)) || 0);
          return true;
        },

        async restartApp() {
          const cancel = Cc["@mozilla.org/supports-PRBool;1"].createInstance(Ci.nsISupportsPRBool);
          Services.obs.notifyObservers(cancel, "quit-application-requested", "restart");
          if (cancel.data) return false;
          Services.startup.quit(Ci.nsIAppStartup.eAttemptQuit | Ci.nsIAppStartup.eRestart);
          return true;
        },

        async listMailboxes() {
          return listMailboxes();
        },

        async getDefaults() {
          const out = { favicons: false, iconService: "duckduckgo", seed: null, enabled: true, layout: {} };
          try { out.enabled = Services.prefs.getBoolPref(PREF_ENABLED, true); } catch (e) {}
          try {
            const servers = Services.prefs.getStringPref("extensions.minimalcards.noicons.servers", "").split(",").map(x => x.trim()).filter(Boolean);
            const names = {};
            for (const k of servers) { try { names[k] = MailServices.accounts.getIncomingServer(k).prettyName; } catch (e) { names[k] = k; } }
            out.noicons = { servers, folders: [], names };
          } catch (e) { out.noicons = { servers: [], folders: [], names: {} }; }
          try {
            const split = name => Services.prefs.getStringPref(name, "").split("|").map(x => x.trim()).filter(Boolean);   // "|"-separated: folder URIs can contain spaces and commas
            out.hidden = { servers: split("extensions.minimalcards.hidden.servers"), folders: split("extensions.minimalcards.hidden.folders") };
          } catch (e) { out.hidden = { servers: [], folders: [] }; }
          for (const k of LAYOUT_KEYS) { try { out.layout[k] = Services.prefs.getBoolPref("extensions.minimalcards.hide." + k, false); } catch (e) { out.layout[k] = false; } }
          try { out.favicons = Services.prefs.getBoolPref(PREF_FAVICONS, false); } catch (e) {}
          try { out.iconService = Services.prefs.getStringPref(PREF_SERVICE, "duckduckgo"); } catch (e) {}
          try {
            const path = Services.prefs.getStringPref(PREF_SEED, "");
            if (path) out.seed = await IOUtils.readJSON(path);
          } catch (e) { log("seed file not read: " + e); }
          return out;
        },

        onEditRequested: new ExtensionCommon.EventManager({
          context,
          name: "minimalCards.onEditRequested",
          register(fire) {
            avatarStore.editListeners.add(fire);
            return () => avatarStore.editListeners.delete(fire);
          },
        }).api(),

        onSave: new ExtensionCommon.EventManager({
          context,
          name: "minimalCards.onSave",
          register(fire) {
            avatarStore.saveListeners.add(fire);
            return () => avatarStore.saveListeners.delete(fire);
          },
        }).api(),

        onIconNeeded: new ExtensionCommon.EventManager({
          context,
          name: "minimalCards.onIconNeeded",
          register(fire) {
            avatarStore.iconListeners.add(fire);
            return () => avatarStore.iconListeners.delete(fire);
          },
        }).api(),
      },
    };
  }

  attachWindow(win, css) {
    const tabmail = win.document.getElementById("tabmail");
    if (!tabmail) return;
    applyLayoutToWindow(win);
    // App menu (≡): entry for the settings page, after "Add-ons and Themes"
    const addons = win.document.getElementById("appmenu_addons");
    if (addons && !win.document.getElementById("mc-appmenu")) {
      const b = win.document.createXULElement("toolbarbutton");
      b.id = "mc-appmenu";
      b.className = "subviewbutton subviewbutton-iconic";
      b.setAttribute("label", "Rekindle");
      b.addEventListener("command", () => {
        for (const fire of avatarStore.editListeners) { try { fire.async("", ""); } catch (e) {} }
      });
      addons.after(b);
      // line icon in the menu's text colour, like the other entries: the SVG is used as a mask
      // (context-fill does not reach add-on images). A sheet, because the panel builds the icon late.
      if (this.iconURL) {
        this.menuSheet = "data:text/css," + encodeURIComponent(
          `#mc-appmenu > .toolbarbutton-icon{list-style-image:none;background-color:currentColor;` +
          `mask:url("${this.iconURL}") center/16px 16px no-repeat}`);
        try { win.windowUtils.loadSheetUsingURIString(this.menuSheet, win.windowUtils.AUTHOR_SHEET); } catch (e) {}
      }
    }
    const handle = tab => {
      if (tab.mode?.name !== "mail3PaneTab" || !tab.chromeBrowser) return;
      const browser = tab.chromeBrowser;
      const tryDecorate = () => {
        if (!this.started) return true;            // stopped meanwhile: give up, decorate nothing
        const cw = browser.contentWindow;
        if (!cw || !cw.document?.getElementById("threadTree") || !cw.threadTree?.table?.body) return false;
        if (this.decorators.has(cw)) return true;
        const d = new PaneDecorator(cw);
        if (d.start(css)) { this.decorators.set(cw, d); return true; }
        return false;
      };
      if (!tryDecorate()) {
        let tries = 0;
        const timer = win.setInterval(() => { if (tryDecorate() || ++tries > 50) { win.clearInterval(timer); this.retryTimers.delete(timer); } }, 200);
        this.retryTimers.set(timer, win);
      }
    };
    for (const tab of tabmail.tabInfo) handle(tab);
    const monitor = {
      monitorName: LISTENER_ID,
      onTabOpened(tab) { handle(tab); },
      onTabTitleChanged() {}, onTabSwitched() {}, onTabClosing() {}, onTabPersist() {}, onTabRestored() {},
    };
    tabmail.registerTabMonitor(monitor);
    this.monitors.set(win, monitor);
  }

  detachWindow(win) {
    win.document.getElementById("mc-appmenu")?.remove();
    scrubDoc(win.document);
    if (this.menuSheet) { try { win.windowUtils.removeSheetUsingURIString(this.menuSheet, win.windowUtils.AUTHOR_SHEET); } catch (e) {} }
    for (const k of LAYOUT_KEYS) win.document.documentElement?.removeAttribute("mc-hide-" + k);
    const tabmail = win.document.getElementById("tabmail");
    const monitor = this.monitors.get(win);
    if (tabmail && monitor) tabmail.unregisterTabMonitor(monitor);
    this.monitors.delete(win);
  }

  onShutdown(isAppShutdown) {
    if (isAppShutdown) return;
    themeSheets.unload();                 // disabled, removed or updated: the look goes with it
    this.started = false;                 // first, so nothing pending starts decorating again
    for (const [timer, win] of this.retryTimers) { try { win.clearInterval(timer); } catch (e) {} }
    this.retryTimers.clear();
    ExtensionSupport.unregisterWindowListener(LISTENER_ID);
    for (const t of AB_TOPICS) { try { Services.obs.removeObserver(this.abObserver, t); } catch (e) {} }
    for (const [win] of this.monitors) this.detachWindow(win);
    for (const [, d] of this.decorators) d.stop();
    this.decorators.clear();
    removeMuteHook();
    remoteSync.stop();
    debugHarness.stop();
    contactMover.stop();
    avatarStore.editListeners.clear();
    avatarStore.iconListeners.clear();
    avatarStore.saveListeners.clear();
    avatarStore.fetching.clear();
    this.started = false;
    if (this.otherStarted) { try { Services.obs.removeObserver(this.otherStarted, "rekindle-started"); } catch (e) {} this.otherStarted = null; }
    if (this.addonListener) { try { AddonManager.removeAddonListener(this.addonListener); } catch (e) {} this.addonListener = null; }
    log("stopped");
  }
};

return minimalCards;
})();
