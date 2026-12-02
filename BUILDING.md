# Building Rekindle from source

Notes for reviewers on addons.thunderbird.net, and for anyone who wants to build it themselves.

## What is built, and what is not

- `addon/` (the add-on: manifest, background script, settings page, Experiment API in `addon/api/`) is shipped **as is**, not minified or bundled.
- `theme/userChrome.css` + `theme/in-content.css` are concatenated into one sheet, `theme/rekindle.css`, wrapped in an `@-moz-document` rule. Nothing else changes.
- `conversations/` is [Thunderbird Conversations](https://github.com/thunderbird-conversations/thunderbird-conversations) 4.3.18 (MPL-2.0) with changes marked `Betterbird Minimal:`. Its React reader is **bundled with webpack**; this is the only generated code in the package.

## Requirements

- Linux or macOS with `bash`, `python3` and `zip`-capable Python (standard library only)
- Node.js 22 (tested with 22.23) and npm

## Steps

```sh
cd conversations
npm ci               # exact versions from package-lock.json
cd ..
scripts/build-addon.sh
```

The result is `dist/rekindle.xpi`. `scripts/build-addon.sh` does, in order:

1. `conversations/scripts/build.sh --prod`: webpack bundles the reader into `conversations/dist/`
2. copies `conversations/dist/` into a staging folder, then `addon/` on top (the add-on's own manifest wins)
3. writes `theme/rekindle.css` from the two theme files
4. zips the staging folder into `dist/rekindle.xpi`

The package on addons.thunderbird.net is the same, with three differences made by `scripts/package-atn.sh`: no `update_url` in the manifest, a `strict_max_version` (the newest Thunderbird it was tested on), and without `api/devtools.js` (a development-only code runner for the demo profile's test harness).

## Comparing with the uploaded package

Unzip both and compare. Files from `addon/` (manifest, `api/`, `background.js`, `options.*`, `content/cards.css`, `icons/`, `ui/`) and `theme/rekindle.css` are plain copies. Everything else (`content/*.bundle.js`, `background/`, `assistant/`, `compose/`, `gallery/`, `options/`, `experiment-api/`, `_locales/`) comes out of step 1, the reader's own build; with the same Node major version and `npm ci` it should be identical.
