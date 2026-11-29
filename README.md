# Betterbird Minimal

A clean, quiet theme for [Betterbird](https://www.betterbird.eu/) (and Thunderbird 140+): three columns, hairline borders, rounded rows, system light/dark, and switches to hide whatever you don't use (Chat, Calendar, Tasks, Local Folders, …). A small add-on adds what CSS cannot: sender avatars, hover checkboxes, tag chips, and a Delete that does not open the next message.

> Screenshots: see [`screenshots/`](screenshots/) — *coming soon*. Recorded on the built-in [demo profile](#demo-mode), so no real mail is shown.

## What it does

- **Palette** follows the system scheme. Neutral greys, one blue accent, hairline dividers instead of borders.
- **Folder pane**: account names become small uppercase section labels, folders get rounded rows, unread counts are plain numbers. The duplicate header bar is gone. Tags appear as a *Labels* section.
- **Message list** (cards view): flat rows divided by hairlines, an accent bar marks the selection, threads always expanded.
- **Cards add-on**: avatar circle per sender (picture, contact photo, service icon or initials), Outlook-style checkbox on hover, tag names as chips, messages pinned above the list, per-account or per-folder notification muting, and in Junk/Spam folders no auto-opening of the next message after Delete or Archive.
- **Toolbar**: Write, Get Messages, search, Archive, Delete, Quick Filter. Menu bar hidden until you press `Alt`. Toolbar merges into the title bar.
- **Compose window**: rounded recipient pills and fields, quiet labels, Send as the single accent button.
- **Settings, Address Book, Account Settings**: same palette, rounded sidebar items and section cards (`theme/in-content.css`).
- **Layout switches**: Chat, Calendar with the Today pane, Tasks, the Spaces bar, the status bar and Local Folders can each be hidden from the settings page. Everything is visible until you switch it off. The start page is always off.
- **Prefs**: vertical layout, cards view, threaded by default, global search results as a list, auto-opened messages not marked read for 3 s.

The theme is CSS (`userChrome.css`, `userContent.css`) plus a `user.js` and a few window-state entries written by the installer (toolbar layout, hidden menu bar and spaces strip, folder-pane modes, message-header layout). The parts CSS cannot reach live in a MailExtension with an Experiment API (`addon/`). No patched binaries. Selectors are verified against the Betterbird build listed below.

## Install

```sh
git clone https://github.com/<you>/betterbird-minimal.git
cd betterbird-minimal
cp examples/user.local.js.example        local/user.local.js        # optional, per-account prefs
cp examples/userChrome.local.css.example local/userChrome.local.css # optional, hide folders etc.
scripts/restart.sh          # quits the client, installs, relaunches
```

`scripts/install.sh` finds the profile on its own (Flatpak Betterbird, native Betterbird, Flatpak or native Thunderbird) and backs up the files it replaces into `backup/`. Pass a profile path as the first argument to override. It also builds the add-on and sideloads it; `user.js` enables sideloaded add-ons.

The `local/` folder is git-ignored. Put anything that names your accounts there: hidden folders, Exchange trash folder name, server keys, the favicon opt-in.

### Windows

Quit Betterbird first (*File → Exit*), then in PowerShell from the repo folder:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install.ps1
```

`scripts\install.ps1` does what `install.sh` does: theme, `user.js`, add-on, toolbar layout. It looks for the profile in `%APPDATA%\Betterbird`, then `%APPDATA%\Thunderbird`; pass `-ProfileDir "C:\path\to\profile"` to choose one, or `-PrintProfile` to see which it picks. It needs nothing beyond the built-in Windows PowerShell. With Python installed it also records the original profile state, like the Linux installer. `-ExecutionPolicy Bypass` applies to this one run only. Run it again after every `git pull`.

`restart.sh`, `toggle.sh` and the demo are Linux-only. To undo on Windows, restore the files from `backup\` and remove `extensions\cards@betterbird-minimal.xpi` from the profile. The title-bar buttons are styled for GTK and look different on Windows.

**Moving an existing setup from Linux.** Copy the profile once, with Betterbird closed on both machines, leaving out `ImapMail\` (the mail downloads again from the server). Then run the installer on Windows. Don't keep the two profiles in sync; Betterbird does not support two machines sharing one profile. OAuth2 accounts (Microsoft 365, Gmail) ask you to sign in again.

## Settings page

Open it from the **≡ menu → Betterbird Minimal**, by right-clicking any avatar in the message list, or via *Add-ons* → *Betterbird Minimal Cards* → *Options*. Every change applies immediately.

**Layout** hides features you don't use: Chat, Calendar and the Today pane, Tasks, the Spaces bar, the status bar, and Local Folders. A fresh install hides nothing. Hidden features stay installed and come back the moment you switch them on; only Chat needs a restart, because it is switched at the pref level. To preset the switches before the first start, add any of these to `local/user.local.js`:

```js
user_pref("extensions.minimalcards.hide.chat", true);   // also: calendar, tasks, spaces, statusbar, localfolders
```

They are read once, when the add-on has no saved layout yet. After that the settings page is the place to change them.

**Mailboxes** lists every account with its folders and three switches per row. *Spam* treats a folder as Junk (no icon lookups, and Delete there doesn't open the next message); folders Betterbird already flags as Junk are ticked and locked. *No icons* skips icon lookups, for example on a busy shared mailbox, and drops icons that only came from there. *Muted* silences new-mail alerts and sound. A switch on the account covers all its folders. *Muted* and *No icons* are also in the folder pane's right-click menu.

## Avatars

The circle next to each sender shows the first of these that exists:

1. **Your own picture or letters** for that address, set on the add-on's *Avatars* page.
2. The contact's **photo from the address book** (click the sender in the message header, *Edit Contact* → *Edit Details* → photo).
3. A **service icon**: the domain pin's icon URL, or the domain's favicon when the lookup is switched on.
4. **Letters and colour from a domain pin** (`addon/domains.json`, plus your own pins).
5. **Initials** derived from the sender name, coloured by a hash of the name.

Avatars are set on the settings page; right-clicking an avatar opens it with that sender pre-filled. Everything there applies live.

- **People**: letters (up to three), a colour, or a picture. Pictures are centre-cropped to 512 × 512 and stored as WebP inside the add-on's own storage (under 512 KB each; uploads up to 10 MB).
- **Service icons** are **off by default**. When on, the first message from an unknown domain asks the icon service for that domain's favicon, once, falling back to the other service when the first has none (DuckDuckGo then Google by default; Google's grey placeholder counts as a miss). The answer is cached for 30 days, a miss for 48 hours, so nothing is fetched at startup or on scrolling. A domain without an icon can be pinned (set letters, colour or your own URL) or ignored, which stops its lookups for good; ignored domains sit in a collapsed list where they can be restored. The service learns which domains mail you; that is why it is opt-in. Personal mail providers (gmail, outlook, …) are never looked up, and neither is anything in a Junk/Spam folder; domains that only ever appear in Junk are dropped from the cache at startup. To switch it on from the installer, put `user_pref("extensions.minimalcards.favicons", true);` in `local/user.local.js` before the add-on's first run.
- **Domain pins** give a whole domain letters and a colour for when there is no icon, can point at a picture URL instead of the favicon (the bundled pins use the sites' own high-resolution icons where they publish one), or set *none* to never look a domain up. Pins that ship with the add-on can be edited in place; *Reset* returns to the bundled version. The repo hosts no artwork, only links; the opt-in switch governs pin URLs too.
- **Cached icons → pins**: click a cached icon (or *Pin all as domains*) to turn it into a domain pin with the picture saved inside. Saved pictures show without any network, even with lookups off, and travel with Export/Import. The × on a cached icon forgets it instead.
- **Export JSON / Import JSON** back up people, pins and settings, pictures included. The icon cache is left out; it rebuilds itself. A JSON file can also seed a fresh profile: `user_pref("extensions.minimalcards.seedFile", "/absolute/path/avatars.json");`.

## Syncing remote-content allows

Betterbird remembers *Allow remote content from <sender>* per machine. The add-on mirrors that list into an address book named **Remote content**: allowing a sender adds a contact there, deleting the contact revokes the allow. Make that book a CardDAV book on your own server (Radicale, Nextcloud, …) and add it on every machine, and they all share one list, in both directions.

1. Create an address book called `Remote content` on your CardDAV server.
2. In Betterbird: *Address Book → New Address Book → Add CardDAV Address Book*, pick that book. Repeat on each machine.
3. Restart Betterbird. The first sync merges what each machine already allowed.

Contacts there only need an email address. A different book name can be set with `user_pref("extensions.minimalcards.remoteBook", "My allows");`. Removing many entries at once (an emptied or re-added book, cleared permissions) is not passed on: the add-on keeps the union instead, so a mistake cannot wipe the other machines. Without a book of that name the sync stays idle. The last synced list is kept in `minimalcards-remote-sync.json` in the profile.

## Moving contacts into a synced book

The star next to a sender in the message header always saves to the local *Personal Address Book*, which never leaves the machine. On the settings page, under **Contacts**, switch on *Move new contacts into a synced address book* and name the book (default `Contacts`). Everything in Personal Address Book, existing contacts included, then moves there within a few seconds, and every new one follows. Mailing lists and their members stay put; a contact whose addresses the target already has is left where it is. Before the settings page is used, `extensions.minimalcards.moveContacts` and `extensions.minimalcards.contactsBook` in `local/user.local.js` set the same.

## Pinned messages

Right-click a message and choose **Pin to top**. Pinned messages appear in a *Pinned* section above the list of that folder, newest pin first, with the same avatar, sender and subject as a card. Click one to jump to it in the list; the × on hover unpins it, as does **Unpin from top** in the context menu. Pinned rows in the list carry a small pin on their avatar. Pins are per folder and survive restarts; a pinned message that is moved or deleted simply disappears from the section until it comes back.

## Muting an account or folder

Right-click an account or folder in the folder pane and choose **Mute notifications for this account** (or *folder*). New mail there still arrives and counts as unread, but produces no alert and no sound. A bell-off mark appears after the name of anything muted. Choose the item again to unmute.

## Hiding folders

Folder rows are addressed by a base64 of their URI. `scripts/hide-folder.sh` writes the rule for you:

```sh
scripts/hide-folder.sh 'imap://you%40example.com@outlook.office365.com/Calendar' >> local/userChrome.local.css
```

Useful for the Exchange system folders (Calendar, Contacts, Journal, Notes, Tasks, Conversation History) that Microsoft 365 exposes over IMAP and will not let you delete.

## Demo mode

`scripts/demo.sh` starts a second Betterbird next to your own, on a throw-away profile with two fictional accounts, a few dozen generated messages (threads, tags, unread, starred), sample avatars and domain pins. Use it for screenshots and screen recordings without showing real mail.

```sh
scripts/demo.sh            # start (the profile is generated on first run)
scripts/demo.sh --reset    # rebuild the profile from scratch
scripts/demo.sh --stop     # quit the demo instance
```

The accounts are POP3 with *check for new mail* off and the profile starts in offline mode, so it never contacts anything. On Flatpak the profile lives in the app's own data directory (the sandbox cannot see the repo). `demo/generate.py` holds the content; `demo/local/` holds the demo-only overrides. On GNOME, **Ctrl+Alt+Shift+R** records the screen to `~/Videos/Screencasts/`.

## Where things are

| path | what |
|---|---|
| `theme/userChrome.css` | the theme, one commented section per area (tokens, folder pane, message list, header, compose, …) |
| `theme/in-content.css` | Settings, Address Book, Account Settings, dialogs |
| `theme/user.js` | prefs applied at every start |
| `addon/` | the MailExtension: `api/implementation.js` (experiment, runs in the mail window), `background.js` (storage, icon fetches), `options.*` (Avatars page), `content/cards.css` (card layout), `domains.json` (bundled pins) |
| `scripts/install.sh`, `scripts/install.ps1` | install into a profile (theme, prefs, window state, add-on); `.ps1` is the Windows version |
| `scripts/restart.sh` | quit, install, relaunch |
| `scripts/toggle.sh`, `scripts/profile_state.py` | switch the theme off and on; records and restores the original profile state |
| `scripts/demo.sh`, `demo/` | demo profile |
| `scripts/hide-folder.sh` | CSS rule for hiding one folder |
| `scripts/release.sh` | publish the add-on to the update feed |
| `examples/` | templates for `local/` |
| `local/` | your overrides (git-ignored) |
| `backup/` | copies of replaced profile files and the client log (git-ignored) |

## Compatibility

| client | version | status |
|---|---|---|
| Betterbird (Flatpak) | 153.6.0esr-bb12 | developed on |
| Thunderbird | 140+ | should work, untested |

Selectors live in `theme/userChrome.css` with a comment per section. After a major client update, re-check them against `omni.ja`. The add-on uses an Experiment API, so it is tied to the same internals; `strict_min_version` is 128.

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
| sender avatars (initials, contact photo, service icon, custom picture) | add-on | done |
| checkboxes in the list | add-on | done |
| tag names as chips on the card | add-on | done |
| pinned messages above the list | add-on | done |
| mute notifications per account / folder | add-on | done |
| remote-content allows shared between machines | add-on + CardDAV | done |
| preview snippet under the subject | no | not in this build's card markup |
| reply composed inline in the right column | no | compose is always a separate window |
| translucent, blurred window | no | GTK draws opaque windows |

## Updates

From 0.13.0 the add-on updates itself. Betterbird checks [`betterbird-minimal-updates`](https://github.com/AColtZz/betterbird-minimal-updates) about once a day and installs a newer version on its own; *Add-ons → gear → Check for Updates* does it at once. That repository holds only `updates.json` and the `.xpi` files.

To publish a version: bump `version` in `addon/manifest.json`, commit, run `scripts/release.sh`. Theme CSS and `user.js` are not part of the add-on, so changes there still need `scripts/restart.sh` (Linux) or `scripts\install.ps1` (Windows).

## Turning it off and on

```sh
scripts/toggle.sh off      # back to stock Betterbird
scripts/toggle.sh on       # theme and add-on back
scripts/toggle.sh status   # prints on / off
scripts/toggle.sh uninstall   # off, and remove the add-on too
```

Each one quits the client, applies, and starts it again once. The first install records how the profile looked before (prefs the theme changes, toolbar and window layout, any existing `userChrome.css`, `userContent.css` and `user.js`) in `betterbird-minimal-original.json` inside the profile. **Off** puts all of that back and leaves the add-on installed but idle, so **on** brings back your layout switches, avatars, pins and muted folders exactly as they were. Your personal prefs from `local/user.local.js` (account fixes such as the Exchange trash folder) stay active while off.

To remove the project for good, run `scripts/toggle.sh uninstall`, then delete the repo folder.

## License

MIT
