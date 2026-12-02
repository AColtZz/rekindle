# Rekindle

An overhaul for [Betterbird](https://www.betterbird.eu/) (and Thunderbird 140+): a clean, quiet theme plus an add-on that turns the message list into cards with threads and avatars, adds a conversation reader, a tag editor, and syncs contacts and remote-content allows through your own CardDAV server.

Free and open source. No account, no tracking, nothing leaves your machine unless you switch it on.

https://github.com/user-attachments/assets/a6e202ba-4b73-4581-aa1c-15618e65805d

> **Built with AI.** Rekindle is written largely with [Claude](https://claude.ai) (Anthropic), directed, tested and reviewed by its maintainer. Commits made with Claude say so in a `Co-Authored-By` line.

![Rekindle: card list with an open thread and the conversation reader](screenshots/overview.png)

<p>
  <img src="screenshots/settings-customize.png" alt="Settings: Customize tab with live preview" width="49%">
  <img src="screenshots/settings-tags.png" alt="Settings: Tags editor" width="49%">
</p>

![Clicking a thread: the list opens it, the reader shows every mail](screenshots/rekindle-reader.gif)

Screenshots and the [20-second promo video](screenshots/rekindle-promo.mp4) are recorded on the built-in [demo profile](#demo-mode) (fictional mail). More in [`screenshots/`](screenshots/). Music in the video by [Andrii Hroza](https://pixabay.com/users/gr0za-54059129/) from [Pixabay](https://pixabay.com/music/).

## What you get

**Theme** (`theme/`)
- System light/dark palette, one accent colour (yours to pick), hairline dividers, rounded rows.
- Folder pane with section labels, plain unread counts, and a *Tags* section in your tag colours that folds away.
- Quiet toolbar (Write, Get Messages, search, Archive, Delete), menu bar on `Alt`, compose window and Settings in the same style.

**Message list** (add-on)
- Cards with an avatar per sender: your own picture or letters, the address-book photo, a service icon, or initials.
- Threads collapse into one card with an arrow and a "N more" pill; open with a click or the arrow, with smooth animations.
- One line of the mail's text under each card, tag chips in your tag order, star on hover.
- Compact density drops avatars and preview, and shows tags as coloured dots.
- Pin messages to the top of a folder, mute notifications per account or folder, hide folders.
- Quick Filter with full-width search; filter chips that don't fit move into the filter menu.

**Reader** (built on [Thunderbird Conversations](https://github.com/thunderbird-conversations/thunderbird-conversations), MPL-2.0)
- Click a mail and see the whole thread, every mail its own block, open as many as you like.
- Attachments as tiles with *Open* (in your system's default app) and *Save as*.
- Click a sender for a contact card with quick *Add to address book*.

**Settings page** (≡ menu → Rekindle, or the Rekindle toolbar button)
- General, Customize (with Betterbird's own display settings and a live preview), Mailboxes, Contacts & sync, Tags editor, Avatars, Backup.
- Every option says when it needs a restart; nothing overrides your own Betterbird settings.

**Sync without a cloud account**
- *Remote content*: the senders you allow remote images for are kept in an address book. Make it a CardDAV book on your own server (Radicale, Nextcloud, …) and every machine shares one list.
- *Contacts*: new contacts move from the local Personal Address Book into a synced book.

## Install

### Linux

```sh
git clone https://github.com/AColtZz/rekindle.git
cd rekindle
scripts/restart.sh          # quits Betterbird, installs theme + add-on, starts it again
```

`scripts/install.sh` finds the profile itself (Flatpak or native Betterbird or Thunderbird) and backs up the files it replaces into `backup/`. Pass a profile path to choose one. Building the add-on needs [Node.js](https://nodejs.org/) once (for the reader part).

Optional personal settings go in `local/` (git-ignored): copy the templates from `examples/`.

### Windows

1. Download `rekindle-windows.zip` from the [latest release](https://github.com/AColtZz/rekindle/releases/latest) and unzip it.
2. Quit Betterbird (*File → Exit*).
3. In PowerShell, in the unzipped folder:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\install.ps1
   ```

It looks for the profile in `%APPDATA%\Betterbird`, then `%APPDATA%\Thunderbird`; `-ProfileDir "C:\path"` picks one, `-PrintProfile` shows which it would use. `-ExecutionPolicy Bypass` applies to this one run only.

### Updates

The add-on updates itself: Betterbird checks this repo's `updates.json` about once a day (*Add-ons → gear → Check for Updates* does it at once). The theme (CSS, `user.js`) is not part of the add-on: after a `git pull`, run `scripts/restart.sh` again (on Windows: a new zip and `install.ps1`).

### Coming from "Betterbird Minimal"

This project used to be called Betterbird Minimal. The add-on has a new ID, so Betterbird sees it as a new add-on and starts with empty storage:

1. In the old add-on: *Backup → Export JSON* (version 0.14.0 or later exports everything).
2. Install Rekindle as above; the installer removes the old add-on.
3. In Rekindle: *Backup → Import JSON*.

## Turning it off

```sh
scripts/toggle.sh off         # back to stock Betterbird (add-on stays, idle)
scripts/toggle.sh on          # everything back as it was
scripts/toggle.sh status
scripts/toggle.sh uninstall   # off, and remove the add-on too
```

The first install records how the profile looked before (prefs, toolbar and window layout, your own `userChrome.css`/`userContent.css`/`user.js`); *off* puts that back. On Windows: restore the files from `backup\` and remove `extensions\acoltzz@rekindle.xpi` from the profile.

## Details

### Avatars

The circle next to a sender shows the first of: your own picture or letters for that address (*Avatars* tab, or right-click an avatar), the contact's address-book photo, a service icon, the letters of a domain pin, initials.

Service icons are **off by default**. When on, the first mail from an unknown domain fetches its favicon once (DuckDuckGo, then Google), cached for 30 days. The icon service learns which domains mail you; that is why it is opt-in. Personal mail providers and Junk folders are never looked up. Cached icons can be turned into domain pins with the picture saved inside, so they never need the network again.

### Syncing remote-content allows

1. Create an address book called `Remote content` on your CardDAV server.
2. In Betterbird: *Address Book → New Address Book → Add CardDAV Address Book*, pick that book. Repeat on each machine.
3. Restart Betterbird. The first sync merges what each machine already allowed.

Removing many entries at once (an emptied book, cleared permissions) is not passed on; the add-on keeps the union, so a mistake cannot wipe the other machines. A different book name: `user_pref("extensions.minimalcards.remoteBook", "My allows");`.

### Hiding folders

Right-click a folder or account → *Hide*, or tick it under *Mailboxes*. Useful for the Exchange system folders (Calendar, Contacts, Notes, …) that Microsoft 365 shows over IMAP.

### Demo mode

`scripts/demo.sh` starts a second Betterbird next to yours, on a throw-away profile with fictional accounts and mail, for screenshots without showing real messages. It never contacts anything (POP3, offline). `--reset` rebuilds it, `--stop` quits it.

## Development

| path | what |
|---|---|
| `theme/` | `userChrome.css` (one commented section per area), `in-content.css` (Settings, Address Book, dialogs), `user.js` |
| `addon/` | the MailExtension: `api/` (Experiment API, runs in the mail window), `background.js`, `options.*` (settings page), `content/cards.css` (list) |
| `conversations/` | the reader: Thunderbird Conversations 4.3.18, changes marked `Betterbird Minimal:` (see `conversations/UPSTREAM.md`) |
| `design/mockups/` | the HTML mockups the UI is built from |
| `scripts/` | install, restart, toggle, demo, `build-addon.sh` (→ `dist/rekindle.xpi`), `release.sh`, `devtest.py` (drives the demo for tests) |

Releasing: bump `version` in `addon/manifest.json`, commit and push, run `scripts/release.sh` (needs the GitHub CLI).

Developed on Betterbird 153.6.0esr (Flatpak, Linux). Thunderbird 140+ should work but is untested. The add-on uses an Experiment API, so a major Betterbird update can break parts of it.

## Support

This is a hobby project, written largely with Claude (see the note at the top), and offered as is, without warranty. **Issues are welcome; pull requests are not accepted.** There is no promise of support or fixes.

## License

[Mozilla Public License 2.0](LICENSE). In short: you may use, copy, change and share Rekindle, also as part of something bigger, as long as the copyright and license notices stay, and files of Rekindle that you change stay open under the MPL. Files of your own may carry any license. The name "Rekindle" is not covered by the license.

The reader in `conversations/` is Thunderbird Conversations, also MPL-2.0. Betterbird and Thunderbird are names of their respective projects; Rekindle is not affiliated with either.

Copyright © 2026 AColtZz.
