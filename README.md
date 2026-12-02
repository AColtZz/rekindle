# Rekindle

An overhaul for [Betterbird](https://www.betterbird.eu/) and Thunderbird (153 or newer): a clean, quiet theme plus an add-on that turns the message list into cards with threads and avatars, adds a conversation reader, a tag editor, and syncs contacts and remote-content allows through your own CardDAV server.

Free and open source. No account, no tracking, nothing leaves your machine unless you switch it on.

https://github.com/user-attachments/assets/a6e202ba-4b73-4581-aa1c-15618e65805d

<sub>Music: [Andrii Hroza](https://pixabay.com/users/gr0za-54059129/) from [Pixabay](https://pixabay.com/music/)</sub>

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

There are two ways to get Rekindle. Both are the same add-on; they differ in where updates come from.

| | **addons.thunderbird.net** | **GitHub release** |
|---|---|---|
| Install | [Rekindle on addons.thunderbird.net](https://addons.thunderbird.net/addon/rekindle/) → *Add to Thunderbird* | the `.xpi` from the [latest release](https://github.com/AColtZz/rekindle/releases/latest), see below |
| Updates | reviewed versions, through addons.thunderbird.net | every release as soon as it is out, straight from this repo |
| Pick this if | you want the reviewed, stable version | you want fixes as soon as they are out |

Install only one of the two: they are the same add-on and would replace each other.

**From a GitHub release:**

1. Download `rekindle-<version>.xpi` from the [latest release](https://github.com/AColtZz/rekindle/releases/latest). In a Firefox-based browser, right-click the link and choose *Save Link As*, otherwise the browser tries to install it into itself.
2. In Betterbird or Thunderbird: *≡ → Add-ons and Themes → gear icon → Install Add-on From File*, pick the file, click *Add*.
3. Restart once. The look and the features work right away; the starting window layout (toolbar buttons, menu bar on `Alt`, Tags in the folder pane) is set once, and only where you have not changed it yourself.

That is all: the theme is part of the add-on, no scripts or `userChrome.css` needed. Tested on Linux and Windows (macOS should work but is untested).

Personal CSS rules go in `chrome/rekindle-local.css` inside your profile folder (*Help → Troubleshooting Information → Profile Folder*); Rekindle loads it after its own theme.

### Updates

Rekindle updates itself, theme included. The GitHub version checks this repo's `updates.json` about once a day; the addons.thunderbird.net version gets its updates from there. *Add-ons → gear → Check for Updates* checks at once.

### Coming from an older version

- **Rekindle 1.0.x, installed with the scripts:** those copied the theme into `chrome/userChrome.css` and `chrome/userContent.css`. Rekindle 1.1 moves those copies aside by itself (renamed to `*.rekindle-old-<date>`) and keeps any personal part as `rekindle-local.css`. One more restart and they are gone. Files of your own are left alone.
- **"Betterbird Minimal"** (the old name) has a different add-on ID, so Betterbird sees Rekindle as a new add-on with empty settings:
  1. In the old add-on: *Backup → Export JSON* (0.14.0 or later exports everything).
  2. Install Rekindle as above, then remove *Betterbird Minimal* in the Add-ons Manager.
  3. In Rekindle: *Backup → Import JSON*.

### From source (development)

```sh
git clone https://github.com/AColtZz/rekindle.git
cd rekindle
scripts/restart.sh          # quits Betterbird, builds and sideloads the add-on, starts it again
```

Building needs [Node.js](https://nodejs.org/) once (for the reader part). `scripts/install.sh` finds the profile itself (Flatpak or native Betterbird or Thunderbird); pass a path to choose one. Optional personal settings go in `local/` (git-ignored, templates in `examples/`). On Windows, `rekindle-windows.zip` from the release plus `scripts\install.ps1` does the same without git or Node.

## Turning it off

*Add-ons Manager → Rekindle → Disable*: the theme and every feature go away at once, without a restart; *Enable* brings them back. *Remove* uninstalls it (export your settings first under *Backup* if you may come back). The window layout it set once (toolbar buttons and so on) stays as it is; change it with *Customize* like any other layout.

For a development profile, `scripts/toggle.sh off|on|status|uninstall` also puts back the prefs and window state recorded before the first scripted install.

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
| `theme/` | the look: `userChrome.css` (one commented section per area) and `in-content.css` (Settings, Address Book, dialogs), built into the add-on as one sheet; `user.js` holds the prefs for script installs |
| `addon/` | the MailExtension: `api/` (Experiment API, runs in the mail window), `background.js`, `options.*` (settings page), `content/cards.css` (list) |
| `conversations/` | the reader: Thunderbird Conversations 4.3.18, changes marked `Rekindle:` (see `conversations/UPSTREAM.md`) |
| `design/mockups/` | the HTML mockups the UI is built from |
| `scripts/` | install, restart, toggle, demo, `build-addon.sh` (→ `dist/rekindle.xpi`), `release.sh`, `devtest.py` (drives the demo for tests) |

Releasing: bump `version` in `addon/manifest.json`, commit and push, run `scripts/release.sh` (needs the GitHub CLI).

Developed on Betterbird 153 (Flatpak, Linux), tested on Thunderbird 161 and on Windows. Version 153 or newer is needed. The add-on uses an Experiment API, so a major Betterbird update can break parts of it.

## Support

This is a hobby project, written largely with Claude (see the note at the top), and offered as is, without warranty. **Issues are welcome; pull requests are not accepted.** There is no promise of support or fixes.

## License

[Mozilla Public License 2.0](LICENSE). In short: you may use, copy, change and share Rekindle, also as part of something bigger, as long as the copyright and license notices stay, and files of Rekindle that you change stay open under the MPL. Files of your own may carry any license. The name "Rekindle" is not covered by the license.

The reader in `conversations/` is Thunderbird Conversations, also MPL-2.0. Betterbird and Thunderbird are names of their respective projects; Rekindle is not affiliated with either.

Copyright © 2026 AColtZz.
