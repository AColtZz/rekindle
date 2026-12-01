# Conversations (vendored)

Source of the thread view in the Betterbird Minimal add-on.

- Upstream: https://github.com/thunderbird-conversations/thunderbird-conversations
- Imported: commit `cf37c61` (version 4.3.18), 2026-12-01
- License: MPL-2.0 (see `LICENSE`). Files here keep their MPL headers; changes made for
  Betterbird Minimal are marked with `Betterbird Minimal:` comments.

`scripts/build-addon.sh` builds this with webpack and merges the result into `dist/cards.xpi`.
The add-on manifest in `addon/manifest.json` already carries this part's permissions and APIs;
`conversations/addon/manifest.json` is kept only as the upstream reference.
