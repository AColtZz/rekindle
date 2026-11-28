#!/usr/bin/env bash
# Publish the add-on to the public update feed. Every Betterbird that has 0.13.0 or later
# installed finds the new version within a day (or at once via Add-ons > gear > Check for Updates).
#   1. bump "version" in addon/manifest.json and commit
#   2. scripts/release.sh
# The feed repo holds only updates.json and the .xpi files; the source stays in this private repo.
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FEED="${FEED_REPO:-AColtZz/betterbird-minimal-updates}"
ID="cards@betterbird-minimal"

V=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["version"])' "$REPO/addon/manifest.json")
MIN=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["browser_specific_settings"]["gecko"]["strict_min_version"])' "$REPO/addon/manifest.json")

# Only committed code goes out, and only once per version
if [[ -n "$(git -C "$REPO" status --porcelain addon)" ]]; then echo "addon/ has uncommitted changes; commit first" >&2; exit 1; fi
if gh release view "v$V" --repo "$FEED" >/dev/null 2>&1; then echo "v$V is already released; bump the version in addon/manifest.json" >&2; exit 1; fi

"$REPO/scripts/build-addon.sh" >/dev/null
XPI="$REPO/dist/cards-$V.xpi"
cp "$REPO/dist/cards.xpi" "$XPI"

gh release create "v$V" "$XPI" --repo "$FEED" --title "v$V" \
  --notes "Betterbird Minimal Cards $V (from $(git -C "$REPO" rev-parse --short HEAD))." >/dev/null

# Point the feed at the new file (after the upload, so the link is never dead)
FEED_JSON="$REPO/dist/updates.json"
python3 - "$FEED_JSON" "$ID" "$V" "$MIN" "https://github.com/$FEED/releases/download/v$V/cards-$V.xpi" <<'PY'
import json, sys
path, addon_id, version, min_version, link = sys.argv[1:]
feed = {"addons": {addon_id: {"updates": [
    {"version": version, "update_link": link, "applications": {"gecko": {"strict_min_version": min_version}}}]}}}
json.dump(feed, open(path, "w"), indent=2)
PY
SHA=$(gh api "repos/$FEED/contents/updates.json" -q .sha 2>/dev/null || true)
gh api -X PUT "repos/$FEED/contents/updates.json" -f message="v$V" -f content="$(base64 -w0 "$FEED_JSON")" \
  ${SHA:+-f sha="$SHA"} >/dev/null
echo "released v$V: https://github.com/$FEED/releases/tag/v$V"

# Windows bundle in this (private) repo: everything install.ps1 needs, no git required on the PC
if [[ -z "${SKIP_WINDOWS:-}" ]]; then
  WIN="$REPO/dist/betterbird-minimal-windows.zip"
  git -C "$REPO" archive --format=zip --prefix=betterbird-minimal/ -o "$WIN" HEAD \
    theme addon examples scripts/install.ps1 scripts/profile_state.py README.md LICENSE
  gh release create "v$V" "$WIN" "$XPI" --repo "$(git -C "$REPO" remote get-url origin | sed -E 's#.*github.com[:/](.*)\.git$#\1#; s#.*github.com[:/]##')" \
    --target "$(git -C "$REPO" rev-parse HEAD)" --title "v$V" \
    --notes "Windows: download betterbird-minimal-windows.zip, unzip, put your local folder next to scripts, quit Betterbird, run powershell -ExecutionPolicy Bypass -File scripts\\install.ps1 in the unzipped folder." >/dev/null
  echo "windows bundle: v$V in the private repo"
fi
