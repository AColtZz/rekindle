#!/usr/bin/env bash
# Build dist/rekindle.xpi: the add-on (addon/) with the conversation view (conversations/,
# Thunderbird Conversations, MPL-2.0) merged in. install.sh sideloads it; release.sh publishes it.
#   1. conversations/: webpack bundles its React reader (needs Node.js + npm; first run: npm ci)
#   2. stage: conversations/dist, then addon/ on top (our manifest carries both parts)
#   3. zip the stage into dist/rekindle.xpi
# SKIP_CONV=1 builds only addon/ (no Node needed; the conversation view is then missing).
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONV="$REPO/conversations"
STAGE="$REPO/dist/stage"
mkdir -p "$REPO/dist"
rm -rf "$STAGE"; mkdir -p "$STAGE"

if [[ -z "${SKIP_CONV:-}" ]]; then
  command -v npm >/dev/null || { echo "npm not found: install Node.js (Fedora: sudo dnf install nodejs), or SKIP_CONV=1" >&2; exit 1; }
  # Rebuild only when the vendored source changed since the last build
  stamp="$CONV/dist/.built"
  if [[ ! -f "$stamp" ]] || [[ -n "$(find "$CONV/addon" "$CONV/webpack.config.cjs" -newer "$stamp" -print -quit)" ]]; then
    ( cd "$CONV"
      [[ -d node_modules ]] || npm ci --no-audit --no-fund --loglevel=error
      ./scripts/build.sh --prod >/dev/null )
    touch "$stamp"
  fi
  cp -r "$CONV/dist/." "$STAGE/"
  rm -f "$STAGE/manifest.json" "$STAGE/.built"
  mv "$STAGE/LICENSE" "$STAGE/LICENSE-conversations.txt" 2>/dev/null || true
  mv "$STAGE/README.md" "$STAGE/README-conversations.md" 2>/dev/null || true
fi
cp -r "$REPO/addon/." "$STAGE/"
# Theme: theme/*.css become one sheet the add-on registers while it runs (no userChrome.css needed).
# Scoped to the app's own pages, so message bodies and the compose editor are never touched.
mkdir -p "$STAGE/theme"
{ echo '/* Rekindle theme, built from theme/userChrome.css + theme/in-content.css by scripts/build-addon.sh */'
  echo '@-moz-document url-prefix("chrome://"), url-prefix("about:3pane"), url-prefix("about:message"),'
  echo '  url-prefix("about:preferences"), url-prefix("about:addressbook"), url-prefix("about:accountsettings") {'
  cat "$REPO/theme/userChrome.css"; echo; cat "$REPO/theme/in-content.css"
  echo '}'; } > "$STAGE/theme/rekindle.css"
if [[ -n "${SKIP_CONV:-}" ]]; then
  # Without the conversation part, drop its manifest entries so the add-on still loads
  python3 - "$STAGE/manifest.json" <<'PY'
import json, sys
p = sys.argv[1]; m = json.load(open(p))
m["experiment_apis"] = {k: v for k, v in m["experiment_apis"].items() if k == "minimalCards"}
m["background"] = {"scripts": ["background.js"], "type": "module"}
m.pop("commands", None); m.pop("default_locale", None)
json.dump(m, open(p, "w"), indent=2)
PY
fi

python3 - "$STAGE" "$REPO/dist/rekindle.xpi" <<'PY'
import sys, os, zipfile
src, out = sys.argv[1:]
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for root, _, files in os.walk(src):
        for f in files:
            p = os.path.join(root, f)
            z.write(p, os.path.relpath(p, src))
print("built", out)
PY
