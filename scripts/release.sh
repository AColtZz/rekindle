#!/usr/bin/env bash
# Publish a release of Rekindle. Every install finds it within a day (or at once via
# Add-ons > gear > Check for Updates), because the add-on's update_url points at updates.json
# in this repo.
#   1. bump "version" in addon/manifest.json, commit, push (GitHub Desktop is fine)
#   2. scripts/release.sh
# The release gets the add-on (rekindle-<version>.xpi) and a Windows bundle (rekindle-windows.zip:
# theme, scripts, the ready-built add-on; no git or Node needed on the PC).
# updates.json is then updated on GitHub with one small commit: pull afterwards.
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SLUG="${RELEASE_REPO:-$(git -C "$REPO" remote get-url origin | sed -E 's#\.git$##; s#.*github.com[:/]##')}"
ID="acoltzz@rekindle"

V=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["version"])' "$REPO/addon/manifest.json")
MIN=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["browser_specific_settings"]["gecko"]["strict_min_version"])' "$REPO/addon/manifest.json")

# Only committed, pushed code goes out, and only once per version
if [[ -n "$(git -C "$REPO" status --porcelain addon conversations theme scripts)" ]]; then echo "uncommitted changes; commit first" >&2; exit 1; fi
git -C "$REPO" fetch -q origin
if [[ "$(git -C "$REPO" rev-parse HEAD)" != "$(git -C "$REPO" rev-parse '@{u}' 2>/dev/null)" ]]; then echo "HEAD is not pushed (or behind origin); push/pull first" >&2; exit 1; fi
if gh release view "v$V" --repo "$SLUG" >/dev/null 2>&1; then echo "v$V is already released; bump the version in addon/manifest.json" >&2; exit 1; fi

"$REPO/scripts/build-addon.sh" >/dev/null
XPI="$REPO/dist/rekindle-$V.xpi"
cp "$REPO/dist/rekindle.xpi" "$XPI"

# Windows bundle: the files install.ps1 needs plus the ready-built add-on
WIN="$REPO/dist/rekindle-windows.zip"
rm -f "$WIN"
git -C "$REPO" archive --format=zip --prefix=rekindle/ -o "$WIN" HEAD \
  theme addon examples scripts/install.ps1 scripts/profile_state.py README.md LICENSE
python3 - "$WIN" "$XPI" <<'PY'
import sys, zipfile
with zipfile.ZipFile(sys.argv[1], "a") as z:
    z.write(sys.argv[2], "rekindle/rekindle.xpi")
PY

gh release create "v$V" "$XPI" "$WIN" --repo "$SLUG" --target "$(git -C "$REPO" rev-parse HEAD)" --title "Rekindle $V" \
  --notes "Rekindle $V.

**Linux:** \`git clone\`, then \`scripts/restart.sh\` (see the README).
**Windows:** download rekindle-windows.zip, unzip, quit Betterbird, run \`powershell -ExecutionPolicy Bypass -File scripts\\install.ps1\` in the unzipped folder.
**Already installed:** Betterbird updates the add-on by itself (Add-ons > gear > Check for Updates to do it now)." >/dev/null

# Point the feed at the new file (after the upload, so the link is never dead)
FEED_JSON="$REPO/dist/updates.json"
python3 - "$FEED_JSON" "$ID" "$V" "$MIN" "https://github.com/$SLUG/releases/download/v$V/rekindle-$V.xpi" <<'PY'
import json, sys
path, addon_id, version, min_version, link = sys.argv[1:]
feed = {"addons": {addon_id: {"updates": [
    {"version": version, "update_link": link, "applications": {"gecko": {"strict_min_version": min_version}}}]}}}
json.dump(feed, open(path, "w"), indent=2)
PY
SHA=$(gh api "repos/$SLUG/contents/updates.json" -q .sha 2>/dev/null || true)
gh api -X PUT "repos/$SLUG/contents/updates.json" -f message="updates.json: v$V" -f content="$(base64 -w0 "$FEED_JSON")" \
  ${SHA:+-f sha="$SHA"} >/dev/null
echo "released v$V: https://github.com/$SLUG/releases/tag/v$V  (pull: updates.json changed on GitHub)"
