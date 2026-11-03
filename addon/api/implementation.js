/* Betterbird Minimal Cards — experiment API.
   Injects an avatar (initials) and a selection checkbox into every card of the
   message list (about:3pane). Rows are recycled by the tree view, so the avatar
   follows the sender text through a MutationObserver.                           */

"use strict";

var { ExtensionCommon } = ChromeUtils.importESModule("resource://gre/modules/ExtensionCommon.sys.mjs");
var { ExtensionSupport } = ChromeUtils.importESModule("resource:///modules/ExtensionSupport.sys.mjs");

const LISTENER_ID = "cards@betterbird-minimal";
const STYLE_ID = "mc-style";
const log = msg => {
  const line = `${new Date().toISOString()} ${msg}\n`;
  try { dump("[minimal-cards] " + line); } catch (e) {}
  try { Services.console.logStringMessage("[minimal-cards] " + msg); } catch (e) {}

};
var { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
const SUPPRESS_AFTER = ["cmd_delete", "cmd_shiftDelete", "cmd_deleteMessage", "cmd_archive"];

var { NetUtil } = ChromeUtils.importESModule("resource://gre/modules/NetUtil.sys.mjs");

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
      const badge = e.target.closest?.(".mc-thread");
      if (badge) {
        e.stopPropagation(); e.preventDefault();
        const row = badge.closest("tr");
        if (!row || !t || typeof row.index !== "number") return;
        if (t._view.isContainerOpen(row.index)) t.collapseRowAtIndex(row.index);
        else t.expandRowAtIndex(row.index);
        this.updateExpander(row);
      }
    };
    this.onMouseDown = e => { if (e.target.closest?.(".mc-check, .mc-thread")) { e.stopPropagation(); e.preventDefault(); } };
    tbody.addEventListener("mousedown", this.onMouseDown, true);
    tbody.addEventListener("click", this.onClick, true);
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
    card.prepend(avatar);
    card.prepend(check);
    const badge = this.doc.createElement("div");
    badge.className = "mc-thread";
    badge.hidden = true;
    badge.title = "Thread";
    const count = this.doc.createElement("span");
    count.className = "mc-thread-count";
    const chev = this.doc.createElement("span");
    chev.className = "mc-thread-chevron";
    badge.append(count, chev);
    card.append(badge);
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

  updateExpander(row) {
    if (!row) return;
    const badge = row.querySelector(".mc-thread");
    if (!badge) return;
    const isThread = row.classList.contains("children");
    badge.hidden = !isThread;
    if (!isThread) return;
    const open = !row.classList.contains("collapsed");
    let total = 0;
    try {
      const v = this.win.threadTree?._view;
      if (v && typeof row.index === "number") total = v.getThreadContainingIndex(row.index).numChildren;
    } catch (e) {}
    if (!total) {
      const n = (row.querySelector(".thread-replies")?.textContent || "").replace(/[^0-9]/g, "");
      total = n ? Number(n) + 1 : 0;
    }
    badge.firstElementChild.textContent = total ? String(total) : "";
    badge.classList.toggle("open", open);
  }

  /* Outlook-style: selecting a collapsed thread expands it and opens the newest message. */
  autoExpand() {
    const t = this.win.threadTree;
    const v = t?._view;
    const i = t?.selectedIndex;
    log(`autoExpand i=${i} count=${t?.selectedIndices?.length} container=${v && i >= 0 ? v.isContainer(i) : "?"} open=${v && i >= 0 ? v.isContainerOpen(i) : "?"}`);
    if (!v || i == null || i < 0 || t.selectedIndices.length !== 1) return;
    if (!v.isContainer(i) || v.isContainerOpen(i)) return;
    t.expandRowAtIndex(i);
    const level = v.getLevel(i);
    let last = i;
    for (let j = i + 1; j < v.rowCount && v.getLevel(j) > level; j++) last = j;
    if (last !== i) t.selectedIndex = last;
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
      try { this.autoExpand(); } catch (e) { log("autoExpand failed: " + e); }
    };
    win.__mcOnSelect = this.onSelect;
    win.threadTree.addEventListener("select", this.onSelect);
    log("select listener attached");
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

  updateAvatar(row) {
    if (!row) return;
    const avatar = row.querySelector(".mc-avatar");
    const sender = row.querySelector(".sender");
    if (!avatar || !sender) return;
    const text = sender.textContent || "";
    this.updateExpander(row);
    if (avatar.dataset.for === text) return;
    avatar.dataset.for = text;
    avatar.textContent = initials(text);
    avatar.style.setProperty("--mc-hue", String(hue(text)));
  }

  stop() {
    this.observer?.disconnect();
    if (this.sweep) this.win.clearInterval(this.sweep);
    this.win.threadTree?.removeEventListener("select", this.onSelect);
    this.tbody?.removeEventListener("mousedown", this.onMouseDown, true);
    this.tbody?.removeEventListener("click", this.onClick, true);
    this.doc.getElementById(STYLE_ID)?.remove();
    for (const el of this.doc.querySelectorAll(".mc-avatar, .mc-check, .mc-tags, .mc-thread")) el.remove();
  }
}

var minimalCards = class extends ExtensionCommon.ExtensionAPI {
  constructor(extension) {
    super(extension);
    this.decorators = new Map(); // about:3pane window -> PaneDecorator
    this.monitors = new Map();   // messenger window -> tab monitor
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
            log("started, css " + css.length + " bytes");
          } catch (e) {
            log("start failed: " + e + "\n" + e.stack);
            throw e;
          }
        },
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
    for (const [win] of this.monitors) this.detachWindow(win);
    for (const [, d] of this.decorators) d.stop();
    this.decorators.clear();
    log("stopped");
  }
};
