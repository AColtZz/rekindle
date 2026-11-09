#!/usr/bin/env bash
# Install the theme into a Betterbird/Thunderbird profile.
#   theme/userChrome.css + local/userChrome.local.css  ->  <profile>/chrome/userChrome.css
#   theme/user.js        + local/user.local.js         ->  <profile>/user.js
# Both files are read at startup; restart the client afterwards (scripts/restart.sh).
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOCAL_DIR="${LOCAL_DIR:-$REPO/local}"      # personal overrides; scripts/demo.sh points this at demo/local

find_profile() {
  local base ini
  for base in "$HOME/.var/app/eu.betterbird.Betterbird/.thunderbird" "$HOME/.betterbird" \
              "$HOME/.var/app/org.mozilla.Thunderbird/.thunderbird" "$HOME/.thunderbird"; do
    ini="$base/profiles.ini"
    [[ -f "$ini" ]] || continue
    # Prefer the profile locked in by the [Install...] section, else the first Default=1
    local p
    p=$(awk -F= '/^\[Install/{f=1} f&&/^Default=/{print $2; exit}' "$ini")
    [[ -z "$p" ]] && p=$(awk -F= '/^\[Profile/{p=""} /^Path=/{p=$2} /^Default=1/{print p; exit}' "$ini")
    [[ -n "$p" ]] && { echo "$base/$p"; return; }
  done
  return 1
}

PRINT_ONLY=; [[ "${1:-}" == "--print-profile" ]] && { PRINT_ONLY=1; shift; }
PROFILE="${1:-$(find_profile)}" || { echo "no profile found; pass the path as argument" >&2; exit 1; }
[[ -f "$PROFILE/prefs.js" ]] || { echo "not a profile: $PROFILE" >&2; exit 1; }
[[ -n "$PRINT_ONLY" ]] && { echo "$PROFILE"; exit 0; }

# Record how the profile looked before the theme, once, so scripts/toggle.sh off can put it back
python3 "$REPO/scripts/profile_state.py" snapshot "$PROFILE" "$REPO"

stamp=$(date +%Y%m%d-%H%M%S)
install -d "$PROFILE/chrome" "$REPO/backup"
for f in chrome/userChrome.css chrome/userContent.css user.js; do
  [[ -f "$PROFILE/$f" ]] && cp "$PROFILE/$f" "$REPO/backup/$(basename "$f").$stamp" || true
done

{ cat "$REPO/theme/userChrome.css"; echo; cat "$REPO/theme/in-content.css"; echo; [[ -f "$LOCAL_DIR/userChrome.local.css" ]] && cat "$LOCAL_DIR/userChrome.local.css"; } > "$PROFILE/chrome/userChrome.css"
cp "$REPO/theme/in-content.css" "$PROFILE/chrome/userContent.css"
{ cat "$REPO/theme/user.js";        echo; [[ -f "$LOCAL_DIR/user.local.js" ]]        && cat "$LOCAL_DIR/user.local.js"; }        > "$PROFILE/user.js"
# Add-on: build and sideload (enabled automatically via extensions.autoDisableScopes in user.js)
if [[ -d "$REPO/addon" ]]; then
  "$REPO/scripts/build-addon.sh" >/dev/null
  install -d "$PROFILE/extensions"
  cp "$REPO/dist/cards.xpi" "$PROFILE/extensions/cards@betterbird-minimal.xpi"
fi
echo "installed into $PROFILE"

# Toolbar layout + hidden menu bar live in xulstore.json, which the client rewrites on exit.
if [[ -z "${FORCE_XULSTORE:-}" ]] && pgrep -f 'lib/(betterbird|thunderbird)/[bt]' >/dev/null; then
  echo "client is running: toolbar layout not written (run scripts/restart.sh to do everything in one go)"
  exit 0
fi
python3 - "$PROFILE/xulstore.json" <<'PY'
import json, sys
path = sys.argv[1]
try: store = json.load(open(path))
except FileNotFoundError: store = {}
win = store.setdefault("chrome://messenger/content/messenger.xhtml", {})
win.setdefault("unifiedToolbar", {})["state"] = json.dumps({"mail": [
    "write-message", "get-messages", "spacer", "search-bar", "spacer", "archive", "delete"]})
win.setdefault("toolbar-menubar", {})["autohide"] = "true"
# Spaces strip hidden (its pinned menu button appears in the toolbar)
win.setdefault("spacesToolbar", {})["hidden"] = "true"
# Folder pane: all folders + tags ("Labels" section)
mode = win.setdefault("folderTree", {}).get("mode", "all")
if "tags" not in mode.split(","): win["folderTree"]["mode"] = mode + ",tags"
# Message header: icon-only buttons, sender avatar, large subject, no "From:/To:" labels
win.setdefault("messageHeader", {})["layout"] = json.dumps({
    "buttonStyle": "only-icons", "showAvatar": True, "showBigAvatar": False,
    "subjectLarge": True, "hideLabels": True, "showFullAddress": False})
json.dump(store, open(path, "w"), indent=2)
print("toolbar layout and menu-bar autohide written")
PY
