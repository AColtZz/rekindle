#!/usr/bin/env bash
# Demo mode: a second Betterbird instance on a throw-away profile full of fictional mail,
# with the theme and add-on installed — for screenshots and screen recordings without
# showing real messages. Runs next to your normal Betterbird (separate profile, --no-remote).
#   scripts/demo.sh            start (creates demo/profile on first run)
#   scripts/demo.sh --reset    rebuild the profile from scratch
#   scripts/demo.sh --stop     quit the demo instance
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP="${APP:-eu.betterbird.Betterbird}"
# The Flatpak sandbox only sees its own data dir, so the profile lives there (a plain install uses demo/profile)
if flatpak info "$APP" >/dev/null 2>&1; then FLATPAK=1; DIR="$HOME/.var/app/$APP/.thunderbird/betterbird-minimal-demo"
else FLATPAK=; DIR="$REPO/demo/profile"; fi
# One demo per app: APP=org.mozilla.thunderbird scripts/demo.sh runs a Thunderbird demo next to the Betterbird one
SUFFIX=; [[ "$APP" != "eu.betterbird.Betterbird" ]] && SUFFIX="-${APP##*.}"
PIDFILE="$REPO/demo/demo$SUFFIX.pid"

# The app process sits below one or two bwrap processes; walk down to it
app_pid() {
  local p; p=$(cat "$PIDFILE" 2>/dev/null) || return 1
  kill -0 "$p" 2>/dev/null || return 1
  local c
  for _ in 1 2 3; do c=$(pgrep -P "$p" | head -1) || break; [[ -n "$c" ]] || break; p=$c; done
  echo "$p"
}
stop_demo() { local p; p=$(app_pid) || return 1; kill -TERM "$p"; for _ in $(seq 1 20); do kill -0 "$p" 2>/dev/null || break; sleep 1; done; rm -f "$PIDFILE"; }

case "${1:-}" in
  --stop)  stop_demo && echo "demo stopped" || echo "demo not running"; exit 0 ;;
  --reset) stop_demo 2>/dev/null || true; rm -rf "$DIR" ;;
esac
app_pid >/dev/null && { echo "demo already running (scripts/demo.sh --stop)"; exit 0; }

[[ -f "$DIR/prefs.js" ]] || python3 "$REPO/demo/generate.py" "$DIR"
LOCAL_DIR="$REPO/demo/local" FORCE_XULSTORE=1 "$REPO/scripts/install.sh" "$DIR"
# Seed the add-on's avatar editor (needs an absolute path, so it is appended here)
echo "user_pref(\"extensions.minimalcards.seedFile\", \"$DIR/seed.json\");" >> "$DIR/user.js"
# Fresh profile: start offline so nothing is ever contacted
LOG="$REPO/demo/betterbird-demo$SUFFIX.log"
if [[ -n "$FLATPAK" ]]; then setsid flatpak run "$APP" --no-remote --profile "$DIR" >"$LOG" 2>&1 &
else setsid betterbird --no-remote --profile "$DIR" >"$LOG" 2>&1 & fi
echo $! > "$PIDFILE"
sleep 5
app_pid >/dev/null && echo "demo running on $DIR (log: $LOG)" || { echo "demo did not start, see $LOG"; exit 1; }
