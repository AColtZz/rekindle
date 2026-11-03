#!/usr/bin/env bash
# Print a userChrome.css rule that hides one folder (and its subfolders) in the folder pane.
# Usage: scripts/hide-folder.sh 'imap://you%40example.com@imap.example.com/Calendar' [more URIs...]
# Folder URIs are listed in <profile>/folderTree.json. Row IDs are "<mode>-" + base64(URI).
set -eu
[[ $# -gt 0 ]] || { sed -n '2,4p' "$0"; exit 1; }
for uri in "$@"; do
  b=$(printf '%s' "$uri" | base64 -w0)
  printf '#folderTree li[id$="%s"] /* %s */ {\n  display: none !important;\n}\n' "$b" "${uri##*/}"
done
