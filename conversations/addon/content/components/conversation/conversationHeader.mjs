/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { messageActions } from "../../reducer/reducerMessages.mjs";
import { summaryActions } from "../../reducer/reducerSummary.mjs";

const LINKS_REGEX = /((\w+):\/\/[^<>()'"\s]+|www(\.[-\w]+){2,})/;

/**
 * Handles inserting links into the subject of a message.
 */
class LinkifiedSubject extends HTMLElement {
  static observedAttributes = ["subject", "loading"];

  static get fragment() {
    if (!this._template) {
      let parser = new DOMParser();
      let doc = parser.parseFromString(
        `
        <template>
          <link rel="stylesheet" href="../content/conversation.css?v=1" />
          <!-- Rekindle: our look reaches inside these shadow roots too -->
          <link rel="stylesheet" href="../content/bbm-reader.css" />
          <div class="subject">
          </div>
        </template>
        `,
        "text/html"
      );
      this._template = document.importNode(doc.querySelector("template"), true);
    }
    return this._template.content.cloneNode(true);
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.appendChild(LinkifiedSubject.fragment);
  }

  /**
   * Handles an attribute change.
   *
   * @param {string} name
   * @param {string} oldValue
   * @param {string} newValue
   */
  attributeChangedCallback(name, oldValue, newValue) {
    let subjectElement = this.shadowRoot.querySelector(".subject");
    let subject = this.getAttribute("subject");

    if (this.getAttribute("loading") == "true") {
      subjectElement.textContent = browser.i18n.getMessage("message.loading");
    } else if (!subject) {
      subjectElement.textContent = browser.i18n.getMessage("message.noSubject");
    } else if (LINKS_REGEX.test(subject)) {
      let contents = document.createDocumentFragment();
      let text = subject;

      while (text && LINKS_REGEX.test(text)) {
        let matches = LINKS_REGEX.exec(text);
        let [pre, ...post] = text.split(matches[1]);
        let link = document.createElement("a");
        link.href = matches[1];
        link.title = matches[1];
        link.classList.add("link");
        link.addEventListener("click", this.handleClick.bind(this));
        link.textContent = matches[1];
        if (pre) {
          contents.append(pre);
        }
        contents.append(link);
        text = post.join(matches[1]);
      }
      if (text) {
        contents.append(text);
      }

      subjectElement.replaceChildren(contents);
    } else {
      subjectElement.textContent = subject;
    }
    if (name == "subject") {
      document.title = subjectElement.textContent;
    }
  }

  handleClick(event) {
    ConversationHeader.dispatch(
      summaryActions.openLink({ url: event.target.title })
    );
    event.preventDefault();
  }
}
customElements.define("linkified-subject", LinkifiedSubject);

/**
 * Handles inserting links into the subject of a message.
 */
class ConversationActionButtons extends HTMLElement {
  static observedAttributes = [
    "aresomemessagesunread",
    "aresomemessagescollapsed",
    "canjunk",
    "darkreaderenabled",
  ];

  static get fragment() {
    if (!this._template) {
      let parser = new DOMParser();
      let doc = parser.parseFromString(
        `
        <template>
          <link rel="stylesheet" href="../content/conversation.css?v=1" />
          <!-- Rekindle: our look reaches inside these shadow roots too -->
          <link rel="stylesheet" href="../content/bbm-reader.css" />
          <button class="button-flat actions-button open-in-new">
            <svg-icon aria-hidden="true" hash="open_in_new"></svg-icon>
          </button>
          <button class="button-flat actions-button toggle-unread">
            <svg-icon aria-hidden="true" hash="new"></svg-icon>
          </button>
          <button class="button-flat actions-button expand">
            <svg-icon aria-hidden="true" class="expand-more" hash="expand_more"></svg-icon>
            <svg-icon aria-hidden="true" class="expand-less" hash="expand_less"></svg-icon>
          </button>
          <!-- Rekindle: two labelled buttons instead of one toggle -->
          <button class="button-flat actions-button bbm-expand-all">
            <svg-icon aria-hidden="true" hash="expand_more"></svg-icon><span>Expand all</span>
          </button>
          <button class="button-flat actions-button bbm-collapse-all">
            <svg-icon aria-hidden="true" hash="expand_less"></svg-icon><span>Collapse all</span>
          </button>
          <!-- Rekindle: sun/moon after the expand/collapse buttons, before archive -->
          <button class="button-flat actions-button hidden dark-mode-toggle" role="switch">
            <svg-icon aria-hidden="true" hash="dark_mode"></svg-icon>
          </button>
          <button class="button-flat actions-button junk">
            <svg-icon aria-hidden="true" hash="whatshot"></svg-icon>
          </button>
          <button class="button-flat actions-button archive">
            <svg-icon aria-hidden="true" hash="archive"></svg-icon>
          </button>
          <button class="button-flat actions-button trash">
            <svg-icon aria-hidden="true" hash="delete"></svg-icon>
          </button>
        </template>
        `,
        "text/html"
      );
      this._template = document.importNode(doc.querySelector("template"), true);
    }
    return this._template.content.cloneNode(true);
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.appendChild(ConversationActionButtons.fragment);

    let prefersDarkQuery = window.matchMedia("(prefers-color-scheme: dark)");
    let darkModeToggle = /** @type {HTMLButtonElement} */ (
      this.shadowRoot.querySelector(".dark-mode-toggle")
    );

    darkModeToggle.title = browser.i18n.getMessage(
      "message.turnDarkModeOff.tooltip"
    );
    darkModeToggle.addEventListener("click", this.#toggleDarkMode.bind(this));

    if (prefersDarkQuery.matches) {
      darkModeToggle.classList.remove("hidden");
    }
    prefersDarkQuery.addEventListener(
      "change",
      this.#darkModeUpdated.bind(this)
    );

    let openInNew = /** @type {HTMLButtonElement} */ (
      this.shadowRoot.querySelector(".open-in-new")
    );
    openInNew.title = browser.i18n.getMessage("message.detach.tooltip");
    openInNew.addEventListener("click", this.#detachTab.bind(this));

    let toggleUnread = /** @type {HTMLButtonElement} */ (
      this.shadowRoot.querySelector(".toggle-unread")
    );
    toggleUnread.title = browser.i18n.getMessage("message.read.tooltip");
    toggleUnread.addEventListener("click", this.#toggleRead.bind(this));

    let expand = /** @type {HTMLButtonElement} */ (
      this.shadowRoot.querySelector(".expand")
    );
    expand.title = browser.i18n.getMessage("message.expand.tooltip");
    expand.addEventListener("click", this.#expandCollapse.bind(this));
    for (const [cls, open] of [[".bbm-expand-all", true], [".bbm-collapse-all", false]]) {
      const button = this.shadowRoot.querySelector(cls);
      button.title = open ? "Open every mail in this conversation" : "Close every mail in this conversation";
      button.addEventListener("click", () =>
        ConversationHeader.dispatch(messageActions.toggleConversationExpanded({ expand: open }))
      );
    }

    let junk = /** @type {HTMLButtonElement} */ (
      this.shadowRoot.querySelector(".junk")
    );
    junk.title = browser.i18n.getMessage("message.junk.tooltip");
    junk.addEventListener("click", this.#junk.bind(this));

    let archive = /** @type {HTMLButtonElement} */ (
      this.shadowRoot.querySelector(".archive")
    );
    archive.title = browser.i18n.getMessage("message.archive.tooltip");
    archive.addEventListener("click", this.#archive.bind(this));

    let trash = /** @type {HTMLButtonElement} */ (
      this.shadowRoot.querySelector(".trash")
    );
    trash.title = browser.i18n.getMessage("message.trash.tooltip");
    trash.addEventListener("click", this.#trash.bind(this));
  }

  /**
   * Handles an attribute change.
   *
   * @param {string} name
   * @param {string} oldValue
   * @param {string} newValue
   */
  attributeChangedCallback(name, oldValue, newValue) {
    switch (name) {
      case "aresomemessagesunread": {
        let toggleUnread = this.shadowRoot.querySelector(".toggle-unread");
        if (newValue === "true") {
          toggleUnread.classList.add("unread");
        } else {
          toggleUnread.classList.remove("unread");
        }
        break;
      }
      case "aresomemessagescollapsed": {
        let expand = this.shadowRoot.querySelector(".expand");
        if (newValue === "true") {
          expand.classList.remove("collapse");
        } else {
          expand.classList.add("collapse");
        }
        break;
      }
      case "canjunk": {
        let junk = this.shadowRoot.querySelector(".junk");
        if (newValue === "true") {
          junk.classList.remove("hidden");
        } else {
          junk.classList.add("hidden");
        }
        break;
      }
      case "darkreaderenabled": {
        let darkToggle = /** @type {HTMLButtonElement} */ (
          this.shadowRoot.querySelector(".dark-mode-toggle")
        );
        darkToggle.setAttribute("aria-checked", newValue === "true" ? "true" : "false");   // Rekindle: it is a switch
        darkToggle.title = browser.i18n.getMessage(
          newValue === "true"
            ? "message.turnDarkModeOff.tooltip"
            : "message.turnDarkModeOn.tooltip"
        );
        darkToggle
          .querySelector("svg-icon")
          .setAttribute(
            "hash",
            // Rekindle: a switch; the free half shows the mode: moon = dark, sun = white sheet
            newValue === "true" ? "dark_mode" : "light_mode"
          );
        break;
      }
    }
  }

  handleClick(event) {
    ConversationHeader.dispatch(
      summaryActions.openLink({ url: event.target.title })
    );
    event.preventDefault();
  }

  #darkModeUpdated(event) {
    let darkModeToggle = this.shadowRoot.querySelector(".dark-mode-toggle");
    if (event.matches) {
      darkModeToggle.classList.remove("hidden");
    } else {
      darkModeToggle.classList.add("hidden");
    }
  }

  #toggleDarkMode(event) {
    ConversationHeader.dispatch(summaryActions.toggleDarkReaderEnabled());
  }

  /**
   * This function gathers various information, encodes it in a URL query
   * string, and then opens a regular chrome tab that contains our
   * conversation.
   *
   * @param {Event} event
   */
  #detachTab(event) {
    ConversationHeader.dispatch(messageActions.detachTab());
  }

  // Mark the current conversation as read/unread. The conversation driver
  //  takes care of setting the right class on us whenever the state
  //  changes...
  #toggleRead(event) {
    ConversationHeader.dispatch(
      messageActions.toggleConversationRead({
        read: this.getAttribute("aresomemessagesunread") === "true",
      })
    );
  }

  #expandCollapse(event) {
    ConversationHeader.dispatch(
      messageActions.toggleConversationExpanded({
        expand: this.getAttribute("aresomemessagescollapsed") === "true",
      })
    );
  }

  #junk(event) {
    // This callback is only activated when the conversation is not a
    //  conversation in a tab AND there's only one message in the conversation,
    //  i.e. the currently selected message
    ConversationHeader.dispatch(
      messageActions.markAsJunk({
        id: this.getAttribute("firstid"),
        isJunk: true,
      })
    );
  }

  #archive(event) {
    ConversationHeader.dispatch(messageActions.archiveConversation());
  }

  #trash(event) {
    ConversationHeader.dispatch(messageActions.deleteConversation());
  }
}
customElements.define("conv-actions-buttons", ConversationActionButtons);

/**
 * Defines the custom element for the conversation header.
 */
export class ConversationHeader extends HTMLElement {
  static dispatch;

  static get fragment() {
    if (!this._template) {
      let parser = new DOMParser();
      let doc = parser.parseFromString(
        `
        <template>
          <link rel="stylesheet" href="../content/conversation.css?v=1" />
          <!-- Rekindle: our look reaches inside these shadow roots too -->
          <link rel="stylesheet" href="../content/bbm-reader.css" />
          <div class="conversationHeaderWrapper" />
            <div class="conversationHeader">
              <div class="bbm-title">
                <linkified-subject></linkified-subject>
                <div class="bbm-sub"></div>
              </div>
              <conv-actions-buttons class="actions"></conv-actions-buttons>
            </div>
          </div>
        </template>
        `,
        "text/html"
      );
      this._template = document.importNode(doc.querySelector("template"), true);
    }
    return this._template.content.cloneNode(true);
  }

  /** @type {LinkifiedSubject} */
  #linkifiedSubject;
  /** @type {ConversationActionButtons} */
  #convActionButtons;

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot.appendChild(ConversationHeader.fragment);
  }

  connectedCallback() {
    this.#linkifiedSubject = this.shadowRoot.querySelector("linkified-subject");
    this.#convActionButtons = this.shadowRoot.querySelector(
      "conv-actions-buttons"
    );
  }

  disconnectedCallback() {
    this.#linkifiedSubject = null;
    this.#convActionButtons = null;
  }

  areSomeMessagesCollapsed(msgData) {
    return !msgData?.some((msg) => msg.expanded);
  }

  areSomeMessagesUnread(msgData) {
    return !!msgData?.some((msg) => !msg.read);
  }

  canJunk(msgData) {
    // TODO: Disable if in just a new tab? (e.g. double-click)
    // as per old comment:
    // We can never junk a conversation in a new tab, because the junk
    // command only operates on selected messages, and we're not in a
    // 3pane context anymore.

    return msgData.length <= 1 && msgData.some((msg) => !msg.isJunk);
  }

  setData(summary, msgData) {
    if (
      this.#linkifiedSubject.getAttribute("loading") !=
      summary.loading.toString()
    ) {
      this.#linkifiedSubject.setAttribute("loading", summary.loading);
    }
    if (this.#linkifiedSubject.getAttribute("subject") != summary.subject) {
      this.#linkifiedSubject.setAttribute("subject", summary.subject);
    }
    this.#linkifiedSubject.toggleAttribute(
      "wrap",
      summary.isVerticalLayout || summary.isInTab || summary.isStandalone
    );
    if (
      this.#convActionButtons.getAttribute("darkreaderenabled") !=
      summary.darkReaderEnabled.toString()
    ) {
      this.#convActionButtons.setAttribute(
        "darkreaderenabled",
        summary.darkReaderEnabled
      );
    }

    if (msgData) {
      // Rekindle: "4 messages · 1 unread · Mia Jansen, Noah de Vries" under the subject
      const sub = this.shadowRoot.querySelector(".bbm-sub");
      if (sub) {
        const names = [...new Set(msgData.map((m) => m.from?.name || m.from?.email).filter(Boolean))];
        const unread = msgData.filter((m) => !m.read).length;
        const parts = [`${msgData.length} ${msgData.length == 1 ? "message" : "messages"}`];
        if (unread) parts.push(`${unread} unread`);
        if (names.length) parts.push(names.slice(0, 4).join(", ") + (names.length > 4 ? ` +${names.length - 4}` : ""));
        sub.textContent = parts.join(" · ");
      }
      // Rekindle: Expand all / Collapse all only make sense with more than one mail
      this.#convActionButtons.toggleAttribute("bbm-single", msgData.length <= 1);
      let someCollapsed = this.areSomeMessagesCollapsed(msgData);
      if (
        this.#convActionButtons.getAttribute("aresomemessagescollapsed") !=
        someCollapsed.toString()
      ) {
        this.#convActionButtons.setAttribute(
          "aresomemessagescollapsed",
          someCollapsed.toString()
        );
      }
      let someUnread = this.areSomeMessagesUnread(msgData);
      if (
        this.#convActionButtons.getAttribute("aresomemessagesunread") !=
        someUnread.toString()
      ) {
        this.#convActionButtons.setAttribute(
          "aresomemessagesunread",
          someUnread.toString()
        );
      }
      let canJunk = this.canJunk(msgData);
      if (
        this.#convActionButtons.getAttribute("canjunk") != canJunk.toString()
      ) {
        this.#convActionButtons.setAttribute("canjunk", canJunk.toString());
      }
    }
  }
}
customElements.define("conversation-header", ConversationHeader);
