#!/usr/bin/env bash
# Package Rekindle for addons.thunderbird.net (ATN):
#   dist/rekindle-<version>-atn.xpi      the add-on without update_url (ATN delivers its own updates)
#   dist/rekindle-<version>-source.zip   the source as committed, for the reviewers (BUILDING.md inside)
# Upload both on ATN: the xpi as the add-on, the zip under "source code".
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
V=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["version"])' "$REPO/addon/manifest.json")
if [[ -n "$(git -C "$REPO" status --porcelain addon conversations theme scripts)" ]]; then
  echo "uncommitted changes; commit first (the source zip is built from HEAD)" >&2; exit 1
fi

"$REPO/scripts/build-addon.sh" >/dev/null
STAGE="$REPO/dist/stage"
python3 - "$STAGE/manifest.json" <<'PY'
import json, sys
p = sys.argv[1]; m = json.load(open(p))
m["browser_specific_settings"]["gecko"].pop("update_url", None)
json.dump(m, open(p, "w"), indent=2, ensure_ascii=False)
PY
XPI="$REPO/dist/rekindle-$V-atn.xpi"
python3 - "$STAGE" "$XPI" <<'PY'
import os, sys, zipfile
src, out = sys.argv[1:]
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for root, _, files in os.walk(src):
        for f in files:
            p = os.path.join(root, f)
            z.write(p, os.path.relpath(p, src))
PY

SRC="$REPO/dist/rekindle-$V-source.zip"
git -C "$REPO" archive --format=zip --prefix="rekindle-$V/" -o "$SRC" HEAD \
  addon conversations theme scripts/build-addon.sh BUILDING.md README.md LICENSE
echo "ATN add-on: $XPI"
echo "ATN source: $SRC"
