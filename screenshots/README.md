# Screenshots

All taken on the demo profile (`scripts/demo.sh`): fictional accounts and mail, nothing real.

| file | what it shows |
|---|---|
| `overview.png` | full window: folder pane, card list with a thread open, the conversation reader |
| `message-list.png` | the card list close-up: avatars, preview line, tags, an open thread |
| `settings-general.png` | settings page, General tab |
| `settings-customize.png` | settings page, Customize tab with the live preview |
| `settings-tags.png` | settings page, Tags editor |
| `rekindle-reader.gif` | 9 s loop: a thread opens in the list and the reader (README) |
| `rekindle-promo.mp4` | 21 s promo cut to music: thread, reader, attachments, contacts, settings (music: Andrii Hroza, Pixabay) |
| `social-preview.png` | 1280×640 image for the GitHub social preview and link cards |

## Taking new ones

With the demo running, `scripts/devtest.py shot NAME` saves the demo window to
`<demo profile>/mc-out/NAME.png`. Crop with ImageMagick, e.g.
`magick in.png -crop 1220x720+380+135 +repage -strip out.png`.

On GNOME: press **Print**, choose the window, the file lands in `~/Pictures/Screenshots/`.
A short clip: **Ctrl+Alt+Shift+R** starts and stops a recording, saved to `~/Videos/Screencasts/`
(WebM; `ffmpeg -i in.webm -vf scale=1280:-2 -c:v libx264 -crf 26 -an out.mp4` for a small MP4).
