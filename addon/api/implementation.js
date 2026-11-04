/* Betterbird Minimal Cards — experiment API.
   Injects an avatar and a selection checkbox into every card of the message
   list (about:3pane). Rows are recycled by the tree view, so the avatar
   follows the sender text through a MutationObserver.

   Avatar sources, in order:
     1. override from the add-on's storage (custom picture or letters)
     2. the contact's photo in the address book
     3. initials derived from the sender, coloured by a hash of the name      */

"use strict";

var { ExtensionCommon } = ChromeUtils.importESModule("resource://gre/modules/ExtensionCommon.sys.mjs");
var { ExtensionSupport } = ChromeUtils.importESModule("resource:///modules/ExtensionSupport.sys.mjs");
var { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
var { NetUtil } = ChromeUtils.importESModule("resource://gre/modules/NetUtil.sys.mjs");

const LISTENER_ID = "cards@betterbird-minimal";
const STYLE_ID = "mc-style";
const SUPPRESS_AFTER = ["cmd_delete", "cmd_shiftDelete", "cmd_deleteMessage", "cmd_archive"];
const AB_TOPICS = ["addrbook-contact-created", "addrbook-contact-updated", "addrbook-contact-deleted"];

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

/* Shared between all panes: overrides pushed from background.js and a cache of
   address-book photos (email -> URL or ""). */
const avatarStore = {
  overrides: {},
  photos: new Map(),
  editListeners: new Set(),

  lookup(email) {
    if (!email) return null;
    return this.overrides[email.toLowerCase()] || null;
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
     Wrap the command controller: when one of those commands runs, the next
     selection change is cancelled so nothing opens. */
  installDeleteGuard() {
    const win = this.win;
    const cc = win.commandController;
    if (cc && !cc.__mcWrapped) {
      const orig = cc.doCommand;
      cc.doCommand = function (command, ...args) {
        if (SUPPRESS_AFTER.includes(command)) { win.__mcSuppressUntil = Date.now() + 1500; log("3pane command " + command + " selected=" + win.threadTree.selectedIndex); }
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
    this.onFolderChange = () => this.expandAll();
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
        if (SUPPRESS_AFTER.includes(command)) { win.__mcSuppressUntil = Date.now() + 1500; log("message-pane command " + command); }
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
    const custom = avatarStore.lookup(email);
    const image = custom?.image || avatarStore.photo(email);
    if (image) {
      avatar.textContent = "";
      avatar.dataset.img = "1";
      avatar.style.setProperty("--mc-img", `url("${image.replace(/"/g, '\\"')}")`);
      avatar.style.removeProperty("--mc-hue");
      return;
    }
    delete avatar.dataset.img;
    avatar.style.removeProperty("--mc-img");
    avatar.textContent = (custom?.initials || "").trim() || initials(text);
    const h = Number.isFinite(custom?.hue) ? custom.hue : hue(text);
    avatar.style.setProperty("--mc-hue", String(h));
  }

  /* Re-render every avatar (overrides or address book changed) */
  refreshAvatars() {
    if (!this.tbody) return;
    for (const row of this.tbody.querySelectorAll("tr")) this.updateAvatar(row);
  }

  stop() {
    this.observer?.disconnect();
    if (this.sweep) this.win.clearInterval(this.sweep);
    this.win.threadTree?.removeEventListener("select", this.onSelect);
    if (this.onFolderChange) this.win.removeEventListener("folderURIChanged", this.onFolderChange);
    this.tbody?.removeEventListener("mousedown", this.onMouseDown, true);
    this.tbody?.removeEventListener("click", this.onClick, true);
    this.tbody?.removeEventListener("contextmenu", this.onContextMenu, true);
    this.doc.getElementById(STYLE_ID)?.remove();
    for (const el of this.doc.querySelectorAll(".mc-avatar, .mc-check, .mc-tags, .mc-thread")) el.remove();
  }
}

avatarStore.generation = "0";

var minimalCards = class extends ExtensionCommon.ExtensionAPI {
  constructor(extension) {
    super(extension);
    this.decorators = new Map(); // about:3pane window -> PaneDecorator
    this.monitors = new Map();   // messenger window -> tab monitor
    this.abObserver = { observe: () => this.invalidate("address book changed") };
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
          try {
            const css = await readText(context.extension.rootURI.resolve("content/cards.css"));
            ExtensionSupport.registerWindowListener(LISTENER_ID, {
              chromeURLs: ["chrome://messenger/content/messenger.xhtml"],
              onLoadWindow(win) { try { api.attachWindow(win, css); } catch (e) { log("attach failed: " + e + "\n" + e.stack); } },
              onUnloadWindow(win) { api.detachWindow(win); },
            });
            for (const t of AB_TOPICS) Services.obs.addObserver(api.abObserver, t);
            log("started, css " + css.length + " bytes");
          } catch (e) {
            log("start failed: " + e + "\n" + e.stack);
            throw e;
          }
        },

        async setAvatars(map) {
          avatarStore.overrides = {};
          for (const [k, v] of Object.entries(map || {})) if (v && typeof v === "object") avatarStore.overrides[k.toLowerCase()] = v;
          api.invalidate(Object.keys(avatarStore.overrides).length + " overrides");
        },

        onEditRequested: new ExtensionCommon.EventManager({
          context,
          name: "minimalCards.onEditRequested",
          register(fire) {
            avatarStore.editListeners.add(fire);
            return () => avatarStore.editListeners.delete(fire);
          },
        }).api(),
      },
    };
  }

  attachWindow(win, css) {
    const tabmail = win.document.getElementById("tabmail");
    if (!tabmail) return;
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
    avatarStore.editListeners.clear();
    log("stopped");
  }
};
