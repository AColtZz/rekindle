#!/usr/bin/env bash
# Package Rekindle for addons.thunderbird.net (ATN):
#   dist/rekindle-<version>-atn.xpi      the add-on without update_url (ATN delivers its own updates),
#                                        with strict_max_version (required for Experiment APIs; ATN_MAX)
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
import json, os, sys
p = sys.argv[1]; m = json.load(open(p))
g = m["browser_specific_settings"]["gecko"]
g.pop("update_url", None)
# ATN requires a maximum for add-ons with Experiment APIs: the newest Thunderbird it was tested on.
# Raise it (ATN_MAX=162.* scripts/package-atn.sh) after testing a new Thunderbird release.
g["strict_max_version"] = os.environ.get("ATN_MAX", "161.*")
json.dump(m, open(p, "w"), indent=2, ensure_ascii=False)
PY
# the demo's code runner (eval) is development-only and not part of the store build
rm -f "$STAGE/api/devtools.js"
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
