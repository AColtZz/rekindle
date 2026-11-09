#!/usr/bin/env python3
"""Remember how a profile looked before Betterbird Minimal, and put it back.

  profile_state.py snapshot <profile> <repo>   record the original state, once (no-op if already recorded)
  profile_state.py restore  <profile> <repo>   undo the theme: files, prefs and window state
  profile_state.py status   <profile>          print "on" or "off"

The record lives in the profile itself (betterbird-minimal-original.json), so it stays with the
profile and never ends up in the repo. The client must be closed for restore."""
import json, os, re, sys

STATE = "betterbird-minimal-original.json"
WINDOW = "chrome://messenger/content/messenger.xhtml"
XUL_KEYS = ["unifiedToolbar", "toolbar-menubar", "spacesToolbar", "folderTree", "messageHeader"]
FILES = ["chrome/userChrome.css", "chrome/userContent.css", "user.js"]
ADDON = "extensions/cards@betterbird-minimal.xpi"
PREF_RE = re.compile(r'^\s*user_pref\("([^"]+)",\s*(.*)\);\s*(?://.*)?$')

def theme_pref_keys(repo):
    keys = []
    for line in open(os.path.join(repo, "theme", "user.js"), encoding="utf-8"):
        m = PREF_RE.match(line)
        if m: keys.append(m.group(1))
    return keys

def read_prefs(path):
    out = {}
    if os.path.exists(path):
        for line in open(path, encoding="utf-8"):
            m = PREF_RE.match(line)
            if m: out[m.group(1)] = m.group(2)
    return out

def read_text(path):
    return open(path, encoding="utf-8").read() if os.path.exists(path) else None

def snapshot(profile, repo):
    path = os.path.join(profile, STATE)
    if os.path.exists(path):
        return
    prefs = read_prefs(os.path.join(profile, "prefs.js"))
    try: xul = json.load(open(os.path.join(profile, "xulstore.json"))).get(WINDOW, {})
    except (FileNotFoundError, ValueError): xul = {}
    state = {
        "prefs": {k: prefs.get(k) for k in theme_pref_keys(repo)},          # None = was at the default
        "xulstore": {k: xul.get(k) for k in XUL_KEYS},
        "files": {f: read_text(os.path.join(profile, f)) for f in FILES},   # None = did not exist
    }
    json.dump(state, open(path, "w"), indent=1)
    print("original state recorded in", path)

def restore(profile, repo):
    path = os.path.join(profile, STATE)
    if not os.path.exists(path):
        sys.exit("no record of the original state in this profile; nothing to restore")
    state = json.load(open(path))
    # 1. files: put back what was there, remove what the theme added
    for f, content in state["files"].items():
        p = os.path.join(profile, f)
        if content is None:
            if os.path.exists(p): os.remove(p)
        else:
            os.makedirs(os.path.dirname(p) or profile, exist_ok=True)
            open(p, "w", encoding="utf-8").write(content)
    # Keep the account fixes from local/user.local.js active (Exchange folders etc.); they are not theme
    local = os.environ.get("LOCAL_DIR") or os.path.join(repo, "local")
    local_js = read_text(os.path.join(local, "user.local.js"))
    if local_js:
        base = state["files"].get("user.js") or ""
        open(os.path.join(profile, "user.js"), "w", encoding="utf-8").write(base + "\n// Betterbird Minimal is off; personal prefs kept:\n" + local_js)
    # 2. add-on: removing the file uninstalls it; its data (avatars, pins, mutes) is kept by the prefs below
    a = os.path.join(profile, ADDON)
    if os.path.exists(a): os.remove(a)
    # 3. prefs the theme set: original value, or the default when it had none
    original = state["prefs"]
    keep = {"extensions.webextensions.keepStorageOnUninstall": "true", "extensions.webextensions.keepUuidOnUninstall": "true"}
    prefs_js = os.path.join(profile, "prefs.js")
    lines, seen = [], set()
    for line in open(prefs_js, encoding="utf-8"):
        m = PREF_RE.match(line)
        if m and m.group(1) in original:
            k = m.group(1); seen.add(k)
            if original[k] is None: continue
            line = f'user_pref("{k}", {original[k]});\n'
        if m and m.group(1) in keep: continue
        lines.append(line)
    for k, v in original.items():
        if v is not None and k not in seen: lines.append(f'user_pref("{k}", {v});\n')
    for k, v in keep.items(): lines.append(f'user_pref("{k}", {v});\n')
    open(prefs_js, "w", encoding="utf-8").writelines(lines)
    # 4. window state
    xp = os.path.join(profile, "xulstore.json")
    try: store = json.load(open(xp))
    except (FileNotFoundError, ValueError): store = {}
    win = store.setdefault(WINDOW, {})
    for k, v in state["xulstore"].items():
        if v is None: win.pop(k, None)
        else: win[k] = v
    json.dump(store, open(xp, "w"))
    print("theme removed; original prefs, window layout and files restored")

def status(profile):
    on = os.path.exists(os.path.join(profile, ADDON)) or "Betterbird" in (read_text(os.path.join(profile, "chrome/userChrome.css")) or "")
    print("on" if on else "off")

cmd, profile = sys.argv[1], sys.argv[2]
repo = sys.argv[3] if len(sys.argv) > 3 else os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
{"snapshot": lambda: snapshot(profile, repo), "restore": lambda: restore(profile, repo), "status": lambda: status(profile)}[cmd]()
