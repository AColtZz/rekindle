# addons.thunderbird.net: listing and reviewer notes

Copy these into the ATN forms when submitting. Packages: `scripts/package-atn.sh` (needs a clean, committed tree).

## Name

Rekindle

## Summary (max. 250 characters)

A quiet overhaul for Thunderbird and Betterbird: a card message list with threads and avatars, a conversation reader, a tag editor and a clean theme. No account, no tracking.

## Description

Rekindle gives your mail client a calm, modern look and a few things it was missing.

**Message list**
- Cards with an avatar per sender: a picture you choose, the address-book photo, a service icon (optional) or initials
- Threads fold into one card; one click opens the whole conversation
- Optional preview line, tag chips in your tag order, pinned messages, muted folders
- Compact density for small screens

**Reader**
- Every mail of a thread in one view, each in its own block (built on Thunderbird Conversations)
- Attachments as tiles with Open and Save
- Click a sender for a contact card with "Add to address book"

**Settings page**
- Everything in one place, with a live preview, and the same display settings as Thunderbird's own menus
- Tag editor, avatar editor, hidden folders, full backup and restore

**Theme**
- Light and dark follow your system, one accent colour of your choice
- Disable or remove Rekindle and the look goes with it, nothing left behind

Free and open source (MPL-2.0): https://github.com/AColtZz/rekindle

## Categories

Appearance; Message and News Reading

## Support

- Issues: https://github.com/AColtZz/rekindle/issues
- Questions and ideas: https://github.com/AColtZz/rekindle/discussions

## Privacy policy

Rekindle does not collect, send or sell any data. There is no telemetry and no account.

The only network access is optional and off by default: when you switch on "Load service icons from the internet", Rekindle asks for permission to reach icons.duckduckgo.com and www.google.com (whose icons are served from gstatic.com). It then fetches the favicon of a sender's domain once, sending only that domain name. Personal mail providers and the Junk folder are never looked up. Switching the option off gives the permission back.

Everything else (avatars, pins, settings) stays in Thunderbird's own storage on your computer.

## Notes for the reviewer

- **Experiment APIs.** Rekindle uses two kinds:
  - `minimalCards` (`addon/api/implementation.js`): the card list, avatars, folder-pane additions and the theme sheet. No WebExtension API exists for decorating the thread pane.
  - The `conv*` experiments come from Thunderbird Conversations 4.3.18 (MPL-2.0), vendored in `conversations/`. Changes are marked `Betterbird Minimal:`.
- **Built code.** Only the Conversations reader is bundled (webpack). Build steps are in `BUILDING.md` inside the source zip.
- **Theme.** `theme/rekindle.css` is registered as a user style sheet through nsIStyleSheetService while the add-on runs, limited by `@-moz-document` to the app's own chrome pages (never message content), and unregistered on disable or removal.
- **Files outside the add-on.** On first start, Rekindle renames copies of its theme that an older script-based install left in the profile (`chrome/userChrome.css`, `chrome/userContent.css`, `user.js`). It only touches files whose first lines carry its own header, and renames them (`*.rekindle-old-<date>`) instead of deleting them. A user's own files are left alone.
- **Prefs.** On first start it sets a few display prefs (cards view, sorting, density) only where the user has not chosen a value, and records which ones. On removal it resets exactly those, if they are still unchanged.
- **Permissions.** `messages*`, `accountsRead`, `addressBooks`, `tabs`, `storage` are used by the reader and the settings page. Host access is optional (see the privacy policy).
- **Linter warnings.** Expected ones:
  - "… is not supported" and "Invalid permissions" (about 125): Thunderbird WebExtension APIs and permissions (`messages`, `contacts`, `addressBooks`, `accounts`, `messagesRead`, …) that the Firefox-based linter does not know.
  - "Function constructor is eval" in `content/stub.bundle.js`: webpack's runtime helper that finds the global object (`new Function('return this')`), never reached because `globalThis` exists.
  - "Unsafe assignment to innerHTML" in `content/128.bundle.js`: React DOM's own handling of `dangerouslySetInnerHTML`, used by the Conversations reader for already-sanitized message parts.
  - "openDialog called with a non-literal uri" in `experiment-api/apis/msgWindowApi.js`: Thunderbird Conversations opening its own chrome:// windows (compose, gallery); never a remote URI.
  - The add-on's own development code runner (`api/devtools.js`, used only by the demo profile's test harness) is not included in this package.
- **Data collection.** The manifest declares `data_collection_permissions`: required `none`, optional `personalCommunications` (the sender's domain, sent to the icon service). It is requested together with the optional host permissions when the user switches on service icons, and given back when they switch it off.
- **Built with AI.** Much of the code is written with Claude (Anthropic) and reviewed and tested by the maintainer; commits say so.

## Testing instructions (for the reviewer)

No account or credentials are needed; any mail account (or Local Folders with a few mails) works. Tested on Thunderbird 161 and Betterbird 153.

1. Install the add-on and restart once. The message list turns into cards with avatars; the window gets Rekindle's theme.
2. Click a mail that is part of a thread: the card opens the thread, and the reader on the right shows every mail of it.
3. ≡ menu → **Rekindle** (or the Rekindle toolbar button) opens the settings page. Try Customize → Lines per card **3 · preview** (a line of the mail's text appears under each card) and Density **Compact**.
4. Avatars tab → switch on **Load service icons from the internet**: Thunderbird asks for the optional permission. Switch it off again: the permission is given back.
5. Add-ons Manager → **Disable** Rekindle: the cards, theme and toolbar changes go away without a restart. **Enable** brings them back. **Remove** also resets the display prefs it set on first start, where still unchanged.
