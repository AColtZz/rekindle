#!/usr/bin/env bash
# Install Rekindle into a Betterbird/Thunderbird profile (for development; users install the .xpi).
#   the add-on (theme included: it loads theme/*.css itself)  ->  <profile>/extensions/acoltzz@rekindle.xpi
#   local/userChrome.local.css (optional)                     ->  <profile>/chrome/rekindle-local.css
#   theme/user.js + local/user.local.js                       ->  <profile>/user.js  (sideload + personal prefs)
# Read at startup; restart the client afterwards (scripts/restart.sh).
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
[[ -f "$PROFILE/user.js" ]] && cp "$PROFILE/user.js" "$REPO/backup/user.js.$stamp"
# The theme lives in the add-on now; theme copies from older installs are moved aside by the add-on itself
if [[ -f "$LOCAL_DIR/userChrome.local.css" ]]; then cp "$LOCAL_DIR/userChrome.local.css" "$PROFILE/chrome/rekindle-local.css"
else rm -f "$PROFILE/chrome/rekindle-local.css"; fi
{ cat "$REPO/theme/user.js";        echo; [[ -f "$LOCAL_DIR/user.local.js" ]]        && cat "$LOCAL_DIR/user.local.js"; }        > "$PROFILE/user.js"
# Add-on: build and sideload (enabled automatically via extensions.autoDisableScopes in user.js)
if [[ -d "$REPO/addon" ]]; then
  "$REPO/scripts/build-addon.sh" >/dev/null
  install -d "$PROFILE/extensions"
  cp "$REPO/dist/rekindle.xpi" "$PROFILE/extensions/acoltzz@rekindle.xpi"
  rm -f "$PROFILE/extensions/cards@betterbird-minimal.xpi"   # the add-on before its rename to Rekindle
fi
echo "installed into $PROFILE"
