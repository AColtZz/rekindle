# Betterbird Minimal

A clean, quiet theme for [Betterbird](https://www.betterbird.eu/) (and Thunderbird 140+): three columns, hairline borders, rounded rows, system light/dark, no Chat, Calendar or Tasks in sight.

> Screenshots: see [`screenshots/`](screenshots/) — *coming soon*.

## What it does

- **Palette** follows the system scheme. Neutral greys, one blue accent, hairline dividers instead of borders.
- **Folder pane**: account names become small uppercase section labels, folders get rounded rows, unread counts are plain numbers. The duplicate header bar is gone.
- **Message list** (cards view): flat rows divided by hairlines, an accent bar marks the selection, threads always expanded.
- **Cards add-on** (`addon/`, installed by the installer): avatar circle per sender, Outlook-style checkbox on hover, tag names as chips, and no auto-opening of the next message after Delete or Archive.
- **Toolbar**: Write, Get Messages, search, Archive, Delete, Quick Filter. Menu bar hidden until you press `Alt`. Toolbar merges into the title bar.
- **Compose window**: rounded recipient pills and fields, quiet labels, Send as the single accent button.
- **Settings, Address Book, Account Settings**: same palette, rounded sidebar items and section cards (`theme/in-content.css`).
- **Removed**: Chat (disabled at pref level), Calendar, Tasks, Today pane, status bar, spaces strip, start page.
- **Prefs**: vertical layout, cards view, threaded by default, global search results as a list, auto-opened messages not marked read for 3 s.

The theme is CSS (`userChrome.css`, `userContent.css`) plus a `user.js` and a few window-state entries written by the installer (toolbar layout, hidden menu bar and spaces strip, folder-pane modes, message-header layout). The parts CSS cannot reach (avatars, checkboxes, tag chips, delete behaviour) live in a small MailExtension with an Experiment API; no patched binaries. Selectors are verified against the Betterbird build listed below.

## Avatars

The circle next to each sender shows, in this order:

1. a **custom picture or letters** you set in the add-on's *Avatars* page,
2. the contact's **photo from the address book** (click the sender in the message header, *Edit Contact* → *Edit Details* → photo),
3. **initials** derived from the sender name, coloured by a hash of the name.

Open the Avatars page by right-clicking any avatar in the message list (the sender is pre-filled), or via *Add-ons* → *Betterbird Minimal Cards* → *Options*. Pictures are centre-cropped to 512 × 512 and stored as WebP inside the add-on's own storage (under 512 KB each; uploads up to 10 MB). *Export JSON* / *Import JSON* back up the whole set, pictures included.

## Install

```sh
git clone https://github.com/<you>/betterbird-minimal.git
cd betterbird-minimal
cp examples/user.local.js.example        local/user.local.js        # optional, per-account prefs
cp examples/userChrome.local.css.example local/userChrome.local.css # optional, hide folders etc.
scripts/restart.sh          # quits the client, installs, relaunches
```

`scripts/install.sh` finds the profile on its own (Flatpak Betterbird, native Betterbird, Flatpak or native Thunderbird) and backs up the files it replaces into `backup/`. Pass a profile path as the first argument to override.

The `local/` folder is git-ignored. Put anything that names your accounts there: hidden folders, Exchange trash folder name, server keys.

## Hiding folders

Folder rows are addressed by a base64 of their URI. `scripts/hide-folder.sh` writes the rule for you:

```sh
scripts/hide-folder.sh 'imap://you%40example.com@outlook.office365.com/Calendar' >> local/userChrome.local.css
```

Useful for the Exchange system folders (Calendar, Contacts, Journal, Notes, Tasks, Conversation History) that Microsoft 365 exposes over IMAP and will not let you delete.

## Compatibility

| client | version | status |
|---|---|---|
| Betterbird (Flatpak) | 153.6.0esr-bb12 | developed on |
| Thunderbird | 140+ | should work, untested |

Selectors live in `theme/userChrome.css` with a comment per section. After a major client update, re-check them against `omni.ja`.

## Roadmap

What a `userChrome.css` theme can and cannot do, measured against a typical modern mail mock-up:

| element | CSS theme | note |
|---|---|---|
| dark palette, hairlines, rounded rows | yes | done |
| sidebar with icons and right-aligned counts | yes | done |
| date group headers (Today / Yesterday) | yes | set `mailnews.default_view_flags` to 64; mutually exclusive with threads |
| labels section in the sidebar | yes | Betterbird's *Tags* folder mode, enabled by the installer |
| filter chips (All / Unread / Starred) | yes | Quick Filter buttons restyled as chips |
| macOS-style window buttons | yes | GTK title-bar buttons restyled as dots |
| sender avatars (initials, contact photo, custom picture) | add-on | done |
| checkboxes in the list | add-on | done |
| tag names as chips on the card | add-on | done |
| preview snippet under the subject | no | not in this build's card markup |
| reply composed inline in the right column | no | compose is always a separate window |
| translucent, blurred window | no | GTK draws opaque windows |

The "add-on" rows are the MailExtension in `addon/`; the installer builds and sideloads it.

## Uninstall

Delete `chrome/userChrome.css` and `user.js` from the profile, or restore the copies in `backup/`. Chat, layout and the other prefs set by `user.js` stay as they are until you change them in Settings.

## License

MIT
