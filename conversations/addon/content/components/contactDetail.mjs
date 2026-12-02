/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { summaryActions } from "../reducer/reducerSummary.mjs";

const DEFAULT_AVATAR_URI =
  "chrome://messenger/skin/addressbook/icons/contact-generic.svg";

/**
 * Handles the ConversationFooter layout.
 */
export class ContactDetail extends HTMLElement {
  static observedAttributes = [
    "avatar",
    "contactid",
    "contactisreadonly",
    "name",
    "realemail",
  ];

  static dispatch;

  static get fragment() {
    if (!this._template) {
      let parser = new DOMParser();
      let doc = parser.parseFromString(
        `
        <template>
          <link rel="stylesheet" href="../content/conversation.css?v=1" />
          <link rel="stylesheet" href="../content/bbm-reader.css" />
          <div class="tooltip">
            <div class="arrow"></div>
            <div class="arrow inside"></div>
            <div class="authorInfoContainer">
              <div class="authorInfo">
                <span class="name"></span>
                <span class="authorEmail">
                  <span class="authorEmailAddress"></span>
                  <button class="copyEmail">
                    <svg-icon hash="content_copy"></svg-icon>
                  </button>
                </span>
              </div>
              <div class="authorPicture">
                <img src="${DEFAULT_AVATAR_URI}">
              </div>
            </div>
            <div class="tipFooter">
              <button class="sendEmail">
                <svg-icon hash="mail"><svg-icon>
              </button>
              <button class="showInvolving">
                <svg-icon hash="history"><svg-icon>
              </button>
              <button id="contact">
                <svg-icon hash="person">
              </button>
              <!-- Betterbird Minimal: the address book's own full editor, next to the quick add / quick edit -->
              <button class="bbm-full" title="Open in the address book">
                <svg-icon hash="contacts"></svg-icon>
              </button>
              <button class="createFilter">
              </button>
          </div>
            <!-- Betterbird Minimal: quick add to an address book, right here -->
            <form class="bbm-add" hidden>
              <label>Name<input class="bbm-add-name" type="text"></label>
              <label class="bbm-add-bookrow">Address book<select class="bbm-add-book"></select></label>
              <div class="bbm-add-actions">
                <span class="bbm-add-status"></span>
                <button type="button" class="bbm-add-cancel">Cancel</button>
                <button type="submit" class="bbm-add-save">Save</button>
              </div>
            </form>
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
    this.shadowRoot.appendChild(ContactDetail.fragment);

    let tooltip = this.shadowRoot.querySelector(".tooltip");
    tooltip.addEventListener("click", (event) => {
      event.stopPropagation();
      // Betterbird Minimal: the quick-add form needs its default actions (select, submit)
      if (!event.composedPath().some((el) => el.classList?.contains("bbm-add"))) {
        event.preventDefault();
      }
    });
    this.#bbmSetupQuickAdd();

    let copyEmail = /** @type {HTMLButtonElement} */ (
      this.shadowRoot.querySelector(".copyEmail")
    );
    copyEmail.title = browser.i18n.getMessage("contact.copyEmailTooltip");
    copyEmail.addEventListener("click", (event) => {
      event.stopPropagation();
      event.preventDefault();
      ContactDetail.dispatch(
        summaryActions.copyEmail({ email: this.getAttribute("realEmail") })
      );
    });

    let sendEmail = /** @type {HTMLButtonElement} */ (
      this.shadowRoot.querySelector(".sendEmail")
    );
    sendEmail.title = browser.i18n.getMessage("contact.sendEmailTooltip");
    sendEmail.addEventListener("click", (event) => {
      event.stopPropagation();
      event.preventDefault();
      ContactDetail.dispatch(
        summaryActions.sendEmail({
          msgId: this.getAttribute("msgId"),
          name: this.getAttribute("name"),
          email: this.getAttribute("realEmail"),
        })
      );
    });

    let showInvolving = /** @type {HTMLButtonElement} */ (
      this.shadowRoot.querySelector(".showInvolving")
    );
    showInvolving.title = browser.i18n.getMessage(
      "contact.recentConversationsTooltip"
    );
    showInvolving.addEventListener("click", (event) => {
      event.stopPropagation();
      event.preventDefault();
      ContactDetail.dispatch(
        summaryActions.showMessagesInvolving({
          name: this.getAttribute("name"),
          email: this.getAttribute("realEmail"),
        })
      );
    });

    let contactButton = /** @type {HTMLButtonElement} */ (
      this.shadowRoot.querySelector("#contact")
    );
    contactButton.title = browser.i18n.getMessage("contact.addContactTooltip");
    contactButton.addEventListener("click", (event) => {
      event.stopPropagation();
      event.preventDefault();
      let contactId = this.getAttribute("contactId");
      if (contactId && this.getAttribute("contactisreadonly")) {
        ContactDetail.dispatch(summaryActions.editContact({ contactId }));
      } else {
        // Betterbird Minimal: quick add / quick edit in the card; the ↗ button opens the full editor
        this.#bbmOpenQuickAdd();
      }
    });
    this.shadowRoot.querySelector(".bbm-full").addEventListener("click", (event) => {
      event.stopPropagation();
      event.preventDefault();
      const contactId = this.getAttribute("contactId");
      if (contactId) {
        ContactDetail.dispatch(summaryActions.editContact({ contactId }));
      } else {
        ContactDetail.dispatch(summaryActions.addContact({ email: this.getAttribute("realEmail"), name: this.getAttribute("name") }));
      }
    });

    let createFilter = /** @type {HTMLButtonElement} */ (
      this.shadowRoot.querySelector(".createFilter")
    );
    createFilter.textContent = browser.i18n.getMessage(
      "contact.createFilterTooltip"
    );
    createFilter.addEventListener("click", (event) => {
      event.stopPropagation();
      event.preventDefault();
      ContactDetail.dispatch(
        summaryActions.createFilter({
          email: this.getAttribute("realEmail"),
        })
      );
    });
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
      case "avatar": {
        let avatarElement = /** @type {HTMLImageElement} */ (
          this.shadowRoot.querySelector(".authorPicture > img")
        );
        avatarElement.src = newValue || DEFAULT_AVATAR_URI;
        break;
      }
      case "contactid": {
        this.setupContactDetails();
        break;
      }
      case "contactisreadonly": {
        this.setupContactDetails();
        break;
      }
      case "name": {
        let nameElement = /** @type {HTMLButtonElement} */ (
          this.shadowRoot.querySelector(".name")
        );
        nameElement.title = newValue;
        nameElement.textContent = newValue;
        break;
      }
      case "realemail": {
        let emailElement = /** @type {HTMLButtonElement} */ (
          this.shadowRoot.querySelector(".authorEmailAddress")
        );
        emailElement.title = newValue;
        emailElement.textContent = newValue;
        break;
      }
    }
  }

  /** Betterbird Minimal: quick add (name + address book) inside the contact card */
  #bbmSetupQuickAdd() {
    const form = this.shadowRoot.querySelector(".bbm-add");
    form.querySelector(".bbm-add-cancel").addEventListener("click", () => {
      form.hidden = true;
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const status = form.querySelector(".bbm-add-status");
      const name = form.querySelector(".bbm-add-name").value.trim();
      const email = this.getAttribute("realEmail") || "";
      const book = form.querySelector(".bbm-add-book").value;
      const editId = form.dataset.mode === "edit" ? this.getAttribute("contactId") : "";
      if (editId) {
        status.textContent = "Saving…";
        try {
          const contact = await browser.contacts.get(editId);
          const card = contact.properties?.vCard;
          if (card) {
            const fn = "FN:" + name.replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1");
            const next = /^FN[:;]/m.test(card) ? card.replace(/^FN[:;].*$/m, fn) : card.replace(/^END:VCARD/m, fn + "\r\nEND:VCARD");
            await browser.contacts.update(editId, { vCard: next });
          } else {
            await browser.contacts.update(editId, { DisplayName: name });
          }
          this.setAttribute("name", name);
          status.textContent = "Saved";
          setTimeout(() => { form.hidden = true; status.textContent = ""; }, 900);
        } catch (e) {
          console.error(e);
          status.textContent = "Could not save" + (e?.message ? ": " + e.message : "");
          status.title = String(e?.message || e);
        }
        return;
      }
      if (!book || !email) {
        return;
      }
      const esc = (v) => v.replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1").replace(/\n/g, "\\n");
      const vCard = [
        "BEGIN:VCARD",
        "VERSION:4.0",
        "FN:" + esc(name || email),
        "EMAIL;PREF=1:" + esc(email),
        "END:VCARD",
      ].join("\r\n");
      status.textContent = "Saving…";
      try {
        // Betterbird Minimal: in manifest v2 the card goes in as properties { vCard } (a plain string is
        // refused: "Incorrect argument types"); addressBooks.contacts is the manifest v3 name, absent here
        const id = await browser.contacts.create(book, { vCard });
        await browser.storage.local.set({ quickAddBook: book });
        this.setAttribute("contactid", id);
        status.textContent = "Saved";
        setTimeout(() => {
          form.hidden = true;
          status.textContent = "";
        }, 900);
      } catch (e) {
        console.error(e);
        status.textContent = "Could not save" + (e?.message ? ": " + e.message : "");
        status.title = String(e?.message || e);
      }
    });
  }

  async #bbmOpenQuickAdd() {
    const form = this.shadowRoot.querySelector(".bbm-add");
    if (!form.hidden) {
      form.hidden = true;
      return;
    }
    const editing = !!this.getAttribute("contactId");
    form.dataset.mode = editing ? "edit" : "add";
    form.querySelector(".bbm-add-bookrow").hidden = editing;
    form.querySelector(".bbm-add-name").value = this.getAttribute("name") || "";
    form.querySelector(".bbm-add-status").textContent = "";
    const select = form.querySelector(".bbm-add-book");
    select.replaceChildren();
    try {
      const books = (await browser.addressBooks.list(false)).filter((b) => !b.readOnly && !b.remote);
      const { quickAddBook } = await browser.storage.local.get("quickAddBook");
      for (const b of books) {
        const opt = document.createElement("option");
        opt.value = b.id;
        opt.textContent = b.name;
        opt.selected = b.id == quickAddBook;
        select.append(opt);
      }
    } catch (e) {
      console.error(e);
    }
    form.hidden = false;
    form.querySelector(".bbm-add-name").select();
  }

  setupContactDetails() {
    let contactButton = /** @type {HTMLButtonElement} */ (
      this.shadowRoot.querySelector("#contact")
    );
    let contactImage = this.shadowRoot.querySelector("#contact > svg-icon");

    if (this.getAttribute("contactId")) {
      if (this.getAttribute("contactisreadonly")) {
        contactButton.title = browser.i18n.getMessage(
          "contact.viewContactTooltip"
        );
        contactImage.setAttribute("hash", "person");
      } else {
        contactButton.title = "Quick edit";
        contactImage.setAttribute("hash", "edit");
      }
    } else {
      contactButton.title = browser.i18n.getMessage(
        "contact.addContactTooltip"
      );
      contactImage.setAttribute("hash", "add");
    }
  }
}
customElements.define("contact-detail", ContactDetail);
