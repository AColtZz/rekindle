#!/usr/bin/env python3
"""Drive the demo Betterbird through the add-on's debug harness (pref extensions.minimalcards.debug,
set only in demo/local/user.local.js).

  scripts/devtest.py shot NAME [SCALE]       -> <demo profile>/mc-out/NAME.png  (prints the path)
  scripts/devtest.py eval NAME 'CODE'         -> runs CODE with (win, cw, doc, Services, MailServices),
                                                prints the JSON result. CODE may use await and return.
  scripts/devtest.py eval NAME @file.js       -> same, code read from a file
"""
import json, os, sys, time

# DEMO_APP=org.mozilla.thunderbird drives the Thunderbird demo instead (scripts/demo.sh with the same APP)
PROFILE = os.path.expanduser(f"~/.var/app/{os.environ.get('DEMO_APP', 'eu.betterbird.Betterbird')}/.thunderbird/betterbird-minimal-demo")
if not os.path.isdir(PROFILE):
    PROFILE = os.path.join(os.path.dirname(__file__), "..", "demo", "profile")
OUT = os.path.join(PROFILE, "mc-out")
CMD = os.path.join(PROFILE, "mc-cmd.json")


def run(cmd, timeout=20):
    name = cmd["name"]
    target = os.path.join(OUT, name + (".png" if cmd["cmd"] == "shot" else ".json"))
    err = os.path.join(OUT, name + ".json")
    for f in (target, err):
        if os.path.exists(f):
            os.remove(f)
    with open(CMD + ".tmp", "w") as fh:
        json.dump(cmd, fh)
    os.replace(CMD + ".tmp", CMD)          # atomic: the add-on never reads half a file
    end = time.time() + timeout
    while time.time() < end:
        if os.path.exists(target):
            time.sleep(0.15)
            return target
        if cmd["cmd"] == "shot" and os.path.exists(err):
            return err
        time.sleep(0.2)
    sys.exit(f"no answer within {timeout}s (is the demo running with the debug pref?)")


def main():
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    kind, name = sys.argv[1], sys.argv[2]
    if kind == "shot":
        scale = float(sys.argv[3]) if len(sys.argv) > 3 else 1
        print(run({"cmd": "shot", "name": name, "scale": scale}))
    elif kind == "eval":
        code = sys.argv[3]
        if code.startswith("@"):
            code = open(code[1:]).read()
        path = run({"cmd": "eval", "name": name, "code": code})
        print(json.dumps(json.load(open(path)), indent=1)[:20000])
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
