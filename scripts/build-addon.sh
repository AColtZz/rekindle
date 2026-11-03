#!/usr/bin/env bash
# Pack addon/ into dist/cards.xpi (plain zip). install.sh sideloads it into the profile.
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
mkdir -p "$REPO/dist"
python3 - "$REPO/addon" "$REPO/dist/cards.xpi" <<'PY'
import sys, os, zipfile
src, out = sys.argv[1:]
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for root, _, files in os.walk(src):
        for f in files:
            p = os.path.join(root, f)
            z.write(p, os.path.relpath(p, src))
print("built", out)
PY
