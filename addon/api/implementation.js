/* Betterbird Minimal Cards — experiment API.
   Injects an avatar and a selection checkbox into every card of the message
   list (about:3pane). Rows are recycled by the tree view, so the avatar
   follows the sender text through a MutationObserver.

   Avatar sources, in order:
     1. override from the add-on's storage (custom picture or letters)
     2. the contact's photo in the address book
     3. a service icon: the domain pin's icon URL, or the favicon (opt-in), cached
     4. letters + colour from a domain pin (domains.json / user pins)
     5. initials derived from the sender, coloured by a hash of the name      */

"use strict";

var { ExtensionCommon } = ChromeUtils.importESModule("resource://gre/modules/ExtensionCommon.sys.mjs");
var { ExtensionSupport } = ChromeUtils.importESModule("resource:///modules/ExtensionSupport.sys.mjs");
var { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
var { NetUtil } = ChromeUtils.importESModule("resource://gre/modules/NetUtil.sys.mjs");
var { MailNotificationManager } = ChromeUtils.importESModule("resource:///modules/MailNotificationManager.sys.mjs");
var { AddrBookCard } = ChromeUtils.importESModule("resource:///modules/AddrBookCard.sys.mjs");

const LISTENER_ID = "cards@betterbird-minimal";
const STYLE_ID = "mc-style";
const SUPPRESS_AFTER = ["cmd_delete", "cmd_shiftDelete", "cmd_deleteMessage", "cmd_archive"];
const AB_TOPICS = ["addrbook-contact-created", "addrbook-contact-updated", "addrbook-contact-deleted"];
const PREF_FAVICONS = "extensions.minimalcards.favicons";
const PREF_SERVICE = "extensions.minimalcards.iconService";
const PREF_SEED = "extensions.minimalcards.seedFile";
const PREF_ENABLED = "extensions.minimalcards.enabled";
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
  try { dump("[minimal-cards] " + line); } catch (e) {}
  try { Services.console.logStringMessage("[minimal-cards] " + msg); } catch (e) {}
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
  settings: { favicons: false, iconService: "duckduckgo" },
  muted: { servers: [], folders: [] },
  noicons: { servers: [], folders: [], names: {} },
  spam: { folders: [] },     // extra folders treated as Junk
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
function applyLayoutToDoc(doc) {
  const root = doc?.documentElement;
  if (!root) return;
  for (const k of LAYOUT_KEYS) root.toggleAttribute("mc-hide-" + k, !!avatarStore.layout[k]);
}

function applyLayoutToWindow(win) {
  applyLayoutToDoc(win.document);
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
        if (t.nodeType === 3 && t.parentNode?.classList?.contains("sender")) this.updateAvatar(t.parentNode.closest("tr"));
        else if (t.nodeType === 1 && t.classList.contains("sender")) this.updateAvatar(t.closest("tr"));
      }
    });
    this.observer.observe(tbody, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["tags", "class"] });
    this.installDeleteGuard();
    this.onClick = e => {
      const t = this.win.threadTree;
      const check = e.target.closest?.(".mc-check");
      if (check) {
        e.stopPropagation(); e.preventDefault();
        const row = check.closest("tr");
        if (row && t && typeof row.index === "number") t.toggleSelectionAtIndex(row.index);
        return;
      }
    };
    this.onMouseDown = e => { if (e.target.closest?.(".mc-check")) { e.stopPropagation(); e.preventDefault(); } };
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
    this.installMenus();
    this.installPinned();
    this.installMuteBadges();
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
    const avatar = this.doc.createElement("div");
    avatar.className = "mc-avatar";
    avatar.title = "Right-click to change this avatar";
    card.prepend(avatar);
    card.prepend(check);
    const tagsEl = row.querySelector("thread-card-tags");
    if (tagsEl && !tagsEl.previousElementSibling?.classList?.contains("mc-tags")) {
      const chips = this.doc.createElement("span");
      chips.className = "mc-tags";
      tagsEl.before(chips);
    }
    this.updateAvatar(row);
    this.updateTags(row);
    this.updateExpander(row);
  }

  updateExpander() {}

  /* Threads are always expanded: set the folder's kExpandAll view flag (persisted
     per folder by Betterbird) and expand the current view. */
  expandAll(attempt = 0) {
    const win = this.win;
    const w = win.gViewWrapper;
    const v = w?.dbView;
    if (!v) { if (attempt < 10) win.setTimeout(() => this.expandAll(attempt + 1), 300); return; }
    try {
      const flag = Ci.nsMsgViewFlagsType.kExpandAll;
      if (!(v.viewFlags & flag)) {
        w._viewFlags = w._viewFlags | flag;
        v.doCommand(Ci.nsMsgViewCommandType.expandAll);
        log("expandAll applied to " + (win.gFolder?.URI || "?"));
      }
      w._threadExpandAll = true;
    } catch (e) { log("expandAll failed: " + e); }
  }

  updateTags(row) {
    if (!row) return;
    const tagsEl = row.querySelector("thread-card-tags");
    const chips = row.querySelector(".mc-tags");
    if (!tagsEl || !chips) return;
    const keys = (tagsEl.getAttribute("tags") || "").split(" ").filter(k => k && MailServices.tags.isValidKey(k));
    const sig = keys.join(" ");
    if (chips.dataset.sig === sig) return;
    chips.dataset.sig = sig;
    chips.replaceChildren();
    for (const key of keys.slice(0, 3)) {
      const chip = this.doc.createElement("span");
      chip.className = "mc-tag";
      chip.textContent = MailServices.tags.getTagForKey(key);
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
      cc.doCommand = function (command, ...args) {
        if (SUPPRESS_AFTER.includes(command) && isJunkFolder(win.gDBView?.hdrForFirstSelectedMessage?.folder || win.gFolder)) { win.__mcSuppressUntil = Date.now() + 1500; log("junk: " + command + ", next message not opened"); }
        return orig.call(this, command, ...args);
      };
      cc.__mcWrapped = true;
    }
    if (win.__mcOnSelect) win.threadTree.removeEventListener("select", win.__mcOnSelect);
    this.onSelect = () => {
      const t = win.threadTree;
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
      mcc.doCommand = function (command, ...args) {
        if (SUPPRESS_AFTER.includes(command) && isJunkFolder(win.gDBView?.hdrForFirstSelectedMessage?.folder || win.gFolder)) { win.__mcSuppressUntil = Date.now() + 1500; log("junk (message pane): " + command + ", next message not opened"); }
        return o.call(this, command, ...args);
      };
      mcc.__mcWrapped = true;
    };
    wrapMsg();
    mb?.addEventListener("load", wrapMsg, true);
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
    const text = sender.textContent || "";
    this.updateExpander(row);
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
    this.onSelectForPinned = () => this.renderPinned(true);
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
    if (this.onSelectForPinned) this.win.threadTree?.removeEventListener("select", this.onSelectForPinned);
    this.doc.getElementById("mc-mute")?.remove();
    this.doc.getElementById("mc-pin")?.remove();
    this.doc.getElementById("mc-pinned")?.remove();
    this.doc.getElementById(STYLE_ID)?.remove();
    for (const el of this.doc.querySelectorAll(".mc-avatar, .mc-check, .mc-tags, .mc-thread, .mc-muted")) el.remove();
    for (const tr of this.doc.querySelectorAll("tr[data-mc-pinned]")) delete tr.dataset.mcPinned;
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
          if (!Services.prefs.getBoolPref(PREF_ENABLED, true)) { log("idle: Betterbird Minimal is switched off"); return; }
          api.started = true;
          try {
            const css = await readText(context.extension.rootURI.resolve("content/cards.css"));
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
            contactsBook: typeof s.contactsBook === "string" ? s.contactsBook : "" };
          if (api.started) contactMover.schedule(500);
          const hits = Object.values(avatarStore.icons).filter(i => i.data).length;
          const misses = Object.entries(avatarStore.icons).filter(([, i]) => !i.data).map(([d, i]) => d + " (" + (i.url || "?") + ")");
          if (misses.length) log("icon misses: " + misses.join(", "));
          api.invalidate(`${Object.keys(avatarStore.overrides).length} avatars, ${Object.keys(avatarStore.domains).length} pins, ${hits} icons + ${Object.keys(avatarStore.icons).length - hits} misses, favicons ${avatarStore.settings.favicons ? "on" : "off"}`);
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
      b.setAttribute("label", "Betterbird Minimal");
      b.addEventListener("command", () => {
        for (const fire of avatarStore.editListeners) { try { fire.async("", ""); } catch (e) {} }
      });
      addons.after(b);
    }
    const handle = tab => {
      if (tab.mode?.name !== "mail3PaneTab" || !tab.chromeBrowser) return;
      const browser = tab.chromeBrowser;
      const tryDecorate = () => {
        const cw = browser.contentWindow;
        if (!cw || !cw.document?.getElementById("threadTree") || !cw.threadTree?.table?.body) return false;
        if (this.decorators.has(cw)) return true;
        const d = new PaneDecorator(cw);
        if (d.start(css)) { this.decorators.set(cw, d); return true; }
        return false;
      };
      if (!tryDecorate()) {
        let tries = 0;
        const timer = win.setInterval(() => { if (tryDecorate() || ++tries > 50) win.clearInterval(timer); }, 200);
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
    for (const k of LAYOUT_KEYS) win.document.documentElement?.removeAttribute("mc-hide-" + k);
    const tabmail = win.document.getElementById("tabmail");
    const monitor = this.monitors.get(win);
    if (tabmail && monitor) tabmail.unregisterTabMonitor(monitor);
    this.monitors.delete(win);
  }

  onShutdown(isAppShutdown) {
    if (isAppShutdown) return;
    ExtensionSupport.unregisterWindowListener(LISTENER_ID);
    for (const t of AB_TOPICS) { try { Services.obs.removeObserver(this.abObserver, t); } catch (e) {} }
    for (const [win] of this.monitors) this.detachWindow(win);
    for (const [, d] of this.decorators) d.stop();
    this.decorators.clear();
    removeMuteHook();
    remoteSync.stop();
    contactMover.stop();
    avatarStore.editListeners.clear();
    avatarStore.iconListeners.clear();
    avatarStore.saveListeners.clear();
    avatarStore.fetching.clear();
    log("stopped");
  }
};
