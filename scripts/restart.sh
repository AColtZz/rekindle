#!/usr/bin/env bash
# Quit the client cleanly, run install.sh, start it again. Flatpak Betterbird by default.
set -u
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP="${APP:-eu.betterbird.Betterbird}"
pat='lib/(betterbird|thunderbird)/[bt]'      # bracket trick: never matches this script itself
if pgrep -f "$pat" >/dev/null; then
  pkill -TERM -f "$pat"
  for _ in $(seq 1 25); do pgrep -f "$pat" >/dev/null || break; sleep 1; done
  pgrep -f "$pat" >/dev/null && { echo "forcing quit"; flatpak kill "$APP" 2>/dev/null; sleep 2; }
fi
"$REPO/scripts/install.sh" "$@"
LOG="$REPO/backup/betterbird.log"; mkdir -p "$REPO/backup"
if flatpak info "$APP" >/dev/null 2>&1; then setsid flatpak run "$APP" >"$LOG" 2>&1 &
else setsid betterbird >"$LOG" 2>&1 & fi
sleep 5
pgrep -f "$pat" >/dev/null && echo "client restarted" || echo "client did not start"
