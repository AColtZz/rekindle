#!/usr/bin/env bash
# Turn Betterbird Minimal on or off. Quits the client, applies, starts it again.
#   scripts/toggle.sh off      back to how the profile was before the first install
#   scripts/toggle.sh on       install again (same as scripts/restart.sh)
#   scripts/toggle.sh status   print on / off
# "off" keeps your personal account prefs (local/user.local.js) and the add-on's data
# (avatars, pins, muted folders), so "on" brings everything back as it was.
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP="${APP:-eu.betterbird.Betterbird}"
pat='lib/(betterbird|thunderbird)/[bt]'      # bracket trick: never matches this script itself
PROFILE_ARG="${2:-}"
profile() { "$REPO/scripts/install.sh" --print-profile ${PROFILE_ARG:+"$PROFILE_ARG"}; }

quit_client() {
  pgrep -f "$pat" >/dev/null || return 0
  pkill -TERM -f "$pat"
  for _ in $(seq 1 25); do pgrep -f "$pat" >/dev/null || return 0; sleep 1; done
  echo "forcing quit"; flatpak kill "$APP" 2>/dev/null || true; sleep 2
}
start_client() {
  local log="$REPO/backup/betterbird.log"; mkdir -p "$REPO/backup"
  if flatpak info "$APP" >/dev/null 2>&1; then setsid flatpak run "$APP" >"$log" 2>&1 &
  else setsid betterbird >"$log" 2>&1 & fi
  sleep 3
}

case "${1:-}" in
  on)     was=$(python3 "$REPO/scripts/profile_state.py" status "$(profile)")
          "$REPO/scripts/restart.sh" ${PROFILE_ARG:+"$PROFILE_ARG"}
          # After "off" the add-on is reinstalled on this start and only runs from the next one
          if [[ "$was" == off ]]; then echo "finishing add-on reinstall…"; sleep 15; "$REPO/scripts/restart.sh" ${PROFILE_ARG:+"$PROFILE_ARG"}; fi
          echo "Betterbird Minimal is on" ;;
  off)    P="$(profile)"; quit_client; python3 "$REPO/scripts/profile_state.py" restore "$P" "$REPO"; start_client; echo "Betterbird Minimal is off" ;;
  status) python3 "$REPO/scripts/profile_state.py" status "$(profile)" ;;
  *)      echo "usage: scripts/toggle.sh on|off|status [profile-path]" >&2; exit 2 ;;
esac
