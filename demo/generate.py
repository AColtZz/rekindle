#!/usr/bin/env python3
"""Build a throw-away Betterbird profile with two fake accounts and realistic-looking mail.
Usage: generate.py <profile-dir>
Everything is fictional (.example / example.com domains, RFC 2606). No network is ever used:
the accounts are POP3 with "check for new mail" off, so Get Messages is the only thing that
could trigger a connection."""
import base64, os, random, struct, sys, time, zlib
from datetime import datetime, timedelta, timezone
from email.utils import format_datetime
from urllib.parse import quote

PROFILE = os.path.abspath(sys.argv[1])
random.seed(7)
NOW = datetime.now(timezone.utc).replace(microsecond=0)

ACCOUNTS = [  # key, full name, address, pop host
    ("work", "Alex Doe", "alex@northwind.example", "mail.northwind.example"),
    ("home", "Alex Doe", "alex.doe@example.com", "mail.example.com"),
]

PEOPLE = {
    "mia":    ("Mia Jansen", "mia.jansen@northwind.example"),
    "noah":   ("Noah de Vries", "noah@northwind.example"),
    "sofia":  ("Sofia Bakker", "sofia.bakker@brightlabs.example"),
    "liam":   ("Liam Visser", "liam@visser-design.example"),
    "olivia": ("Olivia Chen", "olivia.chen@tidalworks.example"),
    "emma":   ("Emma Smit", "emma.smit@example.org"),
    "daan":   ("Daan Mulder", "daan@example.org"),
    "lucas":  ("Lucas Martin", "lucas@example.net"),
    "bank":   ("Northwind Bank", "noreply@northwind-bank.example"),
    "shop":   ("Shoply", "orders@shoply.example"),
    "ship":   ("Fastlane Delivery", "track@fastlane.example"),
    "vault":  ("Keyvault", "security@keyvault.example"),
    "host":   ("Lumen Hosting", "billing@lumenhost.example"),
    "transit":("Metro Transit", "info@metrotransit.example"),
    "forge":  ("Pixelforge", "hello@pixelforge.example"),
    "gym":    ("Riverside Gym", "members@riversidegym.example"),
    # real services (fictional messages) so the service icons show up in the demo
    "github": ("GitHub", "noreply@github.com"),
    "mollie": ("Mollie", "noreply@mollie.com"),
    "kvk":    ("KVK", "noreply@kvk.nl"),
    "bd":     ("Belastingdienst", "noreply@belastingdienst.nl"),
    "linkedin": ("LinkedIn", "messages-noreply@linkedin.com"),
    "hetzner": ("Hetzner", "noreply@hetzner.com"),
    "bol":    ("bol.com", "noreply@bol.com"),
    "bitwarden": ("Bitwarden", "no-reply@bitwarden.com"),
    "paypal": ("PayPal", "service@paypal.com"),
    "apple":  ("Apple", "no_reply@email.apple.com"),
}

# (sender, subject, body, days_ago, hour, flags) — flags: u unread, s starred, t<n> tag label n, r<id> reply-to
WORK = [
    ("github", "[northwind/platform] Review requested: Index migration (#482)", "noah requested your review on #482.\n\nIndex migration: dual-write, backfill, cut over.\n3 files changed, +412 −38\n\nView the pull request on GitHub.", 0, 10, "u t2", ""),
    ("mollie", "Payout of € 1.240,00 is on its way", "A payout of € 1.240,00 was sent to your bank account and should arrive within one business day.", 0, 7, "u", ""),
    ("hetzner", "Your invoice R0012345678 is available", "Your invoice for November is available in the Hetzner console.\n\nAmount: € 23,80", 1, 6, "", ""),
    ("kvk", "Your Business Register extract is ready", "The extract you requested is ready to download. The link is valid for 14 days.", 3, 9, "", ""),
    ("bd", "Your VAT return for Q3 has been received", "We received your VAT return for the third quarter. You do not need to do anything else.", 5, 8, "t2", ""),
    ("linkedin", "Olivia Chen sent you a message", "Olivia: \"Great meeting today — I'll send the notes over.\"", 6, 18, "", ""),
    ("mia", "Q4 roadmap — draft for review", "Hi Alex,\n\nAttached the first draft of the Q4 roadmap. Could you look at the platform section before Thursday? Mostly the sequencing of the search rewrite and the new onboarding flow.\n\nThanks,\nMia", 0, 9, "u t2", "rm1"),
    ("noah", "Re: Q4 roadmap — draft for review", "Looks good overall. One thing: the search rewrite depends on the index migration, which is not on the list yet. I'd pull it forward.\n\nNoah", 0, 10, "u", "rm2 pm1"),
    ("mia", "Re: Q4 roadmap — draft for review", "Good catch, adding it. Alex, can you estimate the migration?\n\nMia", 0, 11, "u t2", "rm3 pm2"),
    ("sofia", "Design review Friday 14:00?", "Hey! Would Friday at 14:00 work for the design review of the settings screens? I'll send the Figma link tomorrow.\n\nSofia", 0, 8, "u t4", ""),
    ("vault", "New sign-in from Linux", "A new device signed in to your Keyvault account.\n\nDevice: Firefox on Linux\nLocation: Amsterdam, NL\n\nIf this wasn't you, change your master password now.", 0, 2, "u", ""),
    ("olivia", "Contract renewal", "Hi Alex,\n\nThe Tidalworks contract runs out at the end of the month. Shall we keep the same scope for next year? Happy to jump on a call.\n\nBest,\nOlivia", 1, 16, "s t1", ""),
    ("liam", "Logo files", "Final logo files are in the shared folder: SVG, PNG at 1x/2x and the dark variant. Let me know if you need the brand colours as tokens.\n\nLiam", 1, 14, "", ""),
    ("host", "Invoice LH-2026-1183 is ready", "Your invoice for November is ready.\n\nAmount: € 48,00\nDue: 18 November\n\nThe PDF is available in your dashboard.", 1, 7, "t2", ""),
    ("noah", "Staging is back up", "The staging box is back after the disk swap. Deploys should work again; shout if anything looks off.\n\nNoah", 2, 17, "", ""),
    ("mia", "Lunch on Thursday", "Team lunch Thursday 12:30 at the place around the corner. Are you in?", 2, 11, "", ""),
    ("forge", "Your Pixelforge trial ends in 3 days", "Hi Alex, your trial ends on Friday. Upgrade to keep your projects and exports.", 2, 9, "", ""),
    ("sofia", "Onboarding flow — first screens", "First pass at the onboarding screens. Three steps, skippable, with a progress dot row at the top. Feedback welcome before I polish.\n\nSofia", 3, 15, "t4", "rs1"),
    ("noah", "Re: Onboarding flow — first screens", "Step two feels heavy; could the account picker move to step three? Otherwise great.\n\nNoah", 3, 16, "", "rs2 ps1"),
    ("olivia", "Kick-off notes", "Notes from today's kick-off are in the shared doc. Action items for you: data export spec and the timeline for phase two.\n\nOlivia", 4, 13, "t3", ""),
    ("bank", "Your monthly statement is available", "Your statement for October is ready in online banking.", 4, 6, "", ""),
    ("transit", "Planned maintenance this weekend", "Line 3 will not run between Central and Harbour on Saturday and Sunday. Replacement buses run every 10 minutes.", 5, 10, "", ""),
    ("liam", "Icon set v2", "Updated the icon set: consistent 1.5px strokes, rounded caps, 24px grid. SVGs attached.\n\nLiam", 5, 12, "", ""),
    ("mia", "1:1 moved to 15:00", "Moved our 1:1 to 15:00 today, the earlier slot clashed with the vendor call.", 6, 9, "", ""),
    ("host", "Scheduled maintenance: 12 Nov 02:00–04:00 CET", "We're upgrading the storage cluster. Expect up to 15 minutes of downtime in that window.", 6, 8, "", ""),
    ("noah", "Flaky test in the search suite", "search_rank_test fails about one in five runs on CI. Looks like a timing issue with the index warm-up. I'll take it unless you already have it.", 7, 14, "t5", ""),
    ("sofia", "Settings screens — final", "Final settings screens are in. Spacing tokens are on the handoff page.", 8, 17, "t4", ""),
    ("olivia", "Re: Scope question", "Yes, the export covers all three formats. Phase two adds the scheduled runs.", 9, 11, "", ""),
    ("vault", "Your weekly security report", "No breached passwords found. 2 reused passwords, 1 weak password.", 9, 7, "", ""),
    ("forge", "Welcome to Pixelforge", "Thanks for signing up! Here are three things to try first.", 10, 10, "", ""),
]
HOME = [
    ("bol", "Your order is on its way", "Your order will be delivered tomorrow.\n\n1× Bluetooth speaker\n\nTrack your parcel in the app.", 0, 12, "u", ""),
    ("bitwarden", "New device logged in from Linux", "A new device signed in to your Bitwarden account.\n\nDevice: Firefox on Linux\nIf this wasn't you, change your master password.", 1, 2, "u", ""),
    ("paypal", "You sent a payment of € 24,00", "You sent € 24,00 to Daan Mulder. Note: \"Board game night\".", 2, 21, "", ""),
    ("apple", "Your receipt from Apple", "Receipt for iCloud+ 200 GB, € 2,99 per month.", 8, 6, "", ""),
    ("shop", "Your order #48213 has shipped", "Good news — your order is on its way.\n\n1× Desk lamp, matte black\n1× USB-C cable 2 m\n\nTrack your parcel with the link below.", 0, 13, "u", ""),
    ("ship", "Parcel arriving tomorrow between 10:00 and 12:00", "Your parcel from Shoply arrives tomorrow. Not home? Choose a pickup point.", 0, 14, "u", ""),
    ("emma", "Weekend plans?", "Hey! Are you around this weekend? Thinking of a walk along the river on Sunday if the weather holds.\n\nEmma", 0, 19, "u s", ""),
    ("daan", "Photos from Saturday", "Here are the photos from Saturday. The one by the bridge is my favourite.\n\nDaan", 1, 21, "", ""),
    ("gym", "Your membership renews on 1 December", "Your annual membership renews automatically. No action needed.", 1, 8, "", ""),
    ("lucas", "Re: Board game night", "Thursday works for me. I'll bring the new one we talked about.\n\nLucas", 2, 20, "t3", ""),
    ("bank", "New card is on its way", "Your new debit card has been sent and should arrive within 5 working days.", 3, 9, "", ""),
    ("emma", "Recipe", "The recipe you asked for: roast the vegetables first, then add the lentils. 40 minutes total.", 4, 18, "", ""),
    ("shop", "Order confirmation #48213", "Thanks for your order! We'll let you know when it ships.", 4, 12, "", ""),
    ("transit", "Your travel history for October", "You travelled 23 times in October. Total: € 41,30.", 5, 7, "", ""),
    ("daan", "Dinner next week", "Dinner next week? Wednesday or Friday both work for me.", 7, 19, "", ""),
    ("gym", "Class schedule for November", "New classes on Tuesday and Thursday evenings. Book in the app.", 9, 8, "", ""),
]
PROJECTS = [
    ("olivia", "Phase two scope", "Phase two: scheduled exports, team roles, audit log. Rough estimate 6 weeks.", 12, 10, "t2", ""),
    ("sofia", "Component library handoff", "Everything is tokenised now. Colours, spacing and radii are in the handoff page.", 14, 15, "", ""),
    ("noah", "Index migration plan", "Three steps: dual-write, backfill, cut over. Backfill takes about four hours on prod data.", 15, 11, "t2", ""),
    ("mia", "Retro notes", "Keep: pairing on tricky bugs. Drop: Friday deploys. Try: demo every two weeks.", 18, 16, "", ""),
]
RECEIPTS = [
    ("host", "Receipt LH-2026-1102", "Paid: € 48,00 for October hosting.", 31, 7, "", ""),
    ("shop", "Receipt for order #47710", "Paid: € 89,95.", 36, 12, "", ""),
    ("forge", "Receipt: Pixelforge Pro, monthly", "Paid: € 12,00.", 40, 9, "", ""),
]
SENT = [
    ("mia", "Re: Lunch on Thursday", "I'm in!", 2, 11, "", ""),
    ("olivia", "Scope question", "Quick one: does the export cover CSV, JSON and XML, or only the first two?", 9, 10, "", ""),
    ("liam", "Re: Logo files", "Got them, thanks. Tokens would be great.", 1, 15, "", ""),
]
DRAFTS = [("sofia", "Re: Design review Friday 14:00?", "Friday 14:00 works. I'll bring the", 0, 9, "", "")]
TRASH = [("forge", "A gift for you: 20% off", "Use code SPRING20 at checkout.", 3, 9, "", ""), ("transit", "Survey: how was your trip?", "Tell us about your journey in 2 minutes.", 6, 18, "", "")]

def addr(key):
    n, e = PEOPLE[key]
    return f"{n} <{e}>"

def status(flags):
    v = 0 if "u" in flags.split() else 1
    if "s" in flags.split(): v |= 4
    return f"{v:04x}"

def keys(flags):
    tags = [f"$label{f[1]}" for f in flags.split() if f.startswith("t")]
    return " ".join(tags)

ids = {}
def message(sender, subject, body, days, hour, flags, thread, me, outgoing=False):
    dt = NOW - timedelta(days=days) + timedelta(hours=hour - NOW.hour)
    mid = f"<{random.randrange(10**12):012d}@{PEOPLE[sender][1].split('@')[1]}>"
    refs = ""
    for part in thread.split():
        if part.startswith("r"): ids[part[1:]] = mid
        if part.startswith("p") and part[1:] in ids: refs = ids[part[1:]]
    frm, to = (me, addr(sender)) if outgoing else (addr(sender), me)
    h = [
        f"From - {dt.strftime('%a %b %d %H:%M:%S %Y')}",
        f"X-Mozilla-Status: {status(flags)}",
        "X-Mozilla-Status2: 00000000",
        "X-Mozilla-Keys: " + keys(flags).ljust(70),
        f"Message-ID: {mid}",
        f"Date: {format_datetime(dt)}",
        f"From: {frm}",
        f"To: {to}",
        f"Subject: {subject}",
        "MIME-Version: 1.0",
        "Content-Type: text/plain; charset=utf-8",
        "Content-Transfer-Encoding: 8bit",
    ]
    if refs:
        h += [f"In-Reply-To: {refs}", f"References: {refs}"]
    return "\n".join(h) + "\n\n" + body.rstrip("\n") + "\n\n"

def mbox(path, items, me, outgoing=False):
    items = sorted(items, key=lambda m: (-m[3], m[4]))  # oldest first in the file
    with open(path, "w", encoding="utf-8") as f:
        for it in items:
            f.write(message(*it, me=me, outgoing=outgoing))

# ---- a tiny PNG writer for "photo" avatars (gradient discs), used by the seed file ----
def png(size, c1, c2):
    rows = []
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            t = (x + y) / (2 * size)
            r = int(c1[0] + (c2[0] - c1[0]) * t); g = int(c1[1] + (c2[1] - c1[1]) * t); b = int(c1[2] + (c2[2] - c1[2]) * t)
            # a lighter blob top-left, like a soft highlight
            d = ((x - size * 0.35) ** 2 + (y - size * 0.3) ** 2) ** 0.5 / size
            if d < 0.25: r, g, b = [min(255, int(v + (0.25 - d) * 260)) for v in (r, g, b)]
            row += bytes((r, g, b))
        rows.append(bytes(row))
    raw = b"".join(rows)
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")

def data_url(b):
    return "data:image/png;base64," + base64.b64encode(b).decode()

# ---- write everything ----
os.makedirs(PROFILE, exist_ok=True)
prefs = [
    ('mail.accountmanager.accounts', '"account1,account2,account3"'),
    ('mail.accountmanager.defaultaccount', '"account1"'),
    ('mail.accountmanager.localfoldersserver', '"server3"'),
    ('mail.account.account3.server', '"server3"'),
    ('mail.server.server3.type', '"none"'),
    ('mail.server.server3.hostname', '"Local Folders"'),
    ('mail.server.server3.name', '"Local Folders"'),
    ('mail.server.server3.directory-rel', '"[ProfD]Mail/Local Folders"'),
    ('mail.smtpservers', '"smtp1,smtp2"'),
    ('mail.smtp.defaultserver', '"smtp1"'),
    ('mail.shell.checkDefaultClient', 'false'),
    ('mail.provider.suppress_dialog_on_startup', 'true'),
    ('mailnews.start_page.enabled', 'false'),
    ('app.donation.eoy.version.viewed', '999'),
    ('datareporting.policy.dataSubmissionPolicyBypassNotification', 'true'),
    ('toolkit.telemetry.reportingpolicy.firstRun', 'false'),
    ('mail.ui-rdf.version', '999'),
    ('mailnews.database.global.indexer.enabled', 'false'),
]
os.makedirs(os.path.join(PROFILE, "Mail", "Local Folders"), exist_ok=True)
for i, (key, name, email, host) in enumerate(ACCOUNTS, start=1):
    d = os.path.join(PROFILE, "Mail", host)
    os.makedirs(d, exist_ok=True)
    me = f"{name} <{email}>"
    prefs += [
        (f'mail.account.account{i}.identities', f'"id{i}"'),
        (f'mail.account.account{i}.server', f'"server{i}"'),
        (f'mail.server.server{i}.type', '"pop3"'),
        (f'mail.server.server{i}.hostname', f'"{host}"'),
        (f'mail.server.server{i}.port', '995'),
        (f'mail.server.server{i}.socketType', '3'),
        (f'mail.server.server{i}.userName', f'"{email}"'),
        (f'mail.server.server{i}.name', f'"{email}"'),
        (f'mail.server.server{i}.directory-rel', f'"[ProfD]Mail/{host}"'),
        (f'mail.server.server{i}.login_at_startup', 'false'),
        (f'mail.server.server{i}.check_new_mail', 'false'),
        (f'mail.server.server{i}.download_on_biff', 'false'),
        (f'mail.server.server{i}.leave_on_server', 'true'),
        (f'mail.identity.id{i}.fullName', f'"{name}"'),
        (f'mail.identity.id{i}.useremail', f'"{email}"'),
        (f'mail.identity.id{i}.smtpServer', f'"smtp{i}"'),
        (f'mail.identity.id{i}.valid', 'true'),
        (f'mail.smtpserver.smtp{i}.hostname', f'"smtp.{host.split(".", 1)[1]}"'),
        (f'mail.smtpserver.smtp{i}.username', f'"{email}"'),
        (f'mail.smtpserver.smtp{i}.port', '465'),
        (f'mail.smtpserver.smtp{i}.try_ssl', '3'),
    ]
    if key == "work":
        mbox(os.path.join(d, "Inbox"), WORK, me)
        mbox(os.path.join(d, "Projects"), PROJECTS, me)
        mbox(os.path.join(d, "Receipts"), RECEIPTS, me)
        mbox(os.path.join(d, "Sent"), SENT, me, outgoing=True)
        mbox(os.path.join(d, "Drafts"), DRAFTS, me, outgoing=True)
        mbox(os.path.join(d, "Trash"), TRASH, me)
        startup = f"mailbox://{quote(email)}@{host}/Inbox"
    else:
        mbox(os.path.join(d, "Inbox"), HOME, me)
        for empty in ("Sent", "Drafts", "Trash"):
            open(os.path.join(d, empty), "w").close()
prefs.append(('mail.tabs.firstTab.startupURI', f'"{startup}"'))

with open(os.path.join(PROFILE, "prefs.js"), "w") as f:
    f.write("// Demo profile generated by demo/generate.py\n")
    for k, v in prefs:
        f.write(f'user_pref("{k}", {v});\n')

# Service icons for the real domains above, fetched once now so the offline demo can show them.
# Same URLs the add-on would use: the bundled pin's icon URL, else the DuckDuckGo favicon.
import json, urllib.request, ssl
def fetch_icons(domains):
    pins = {}
    try:
        pins = json.load(open(os.path.join(os.path.dirname(__file__), "..", "addon", "domains.json")))
    except Exception: pass
    out = {}
    ctx = ssl.create_default_context()
    for d in domains:
        pin = pins.get(d) or {}
        url = pin["icon"] if isinstance(pin.get("icon"), str) else f"https://icons.duckduckgo.com/ip3/{d}.ico"
        data = ""
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0"})
            with urllib.request.urlopen(req, timeout=15, context=ctx) as r:
                ct = r.headers.get("content-type", "").split(";")[0].strip()
                body = r.read(300 * 1024 + 1)
                if ct.startswith("image/") and 100 < len(body) <= 300 * 1024:
                    data = f"data:{ct};base64," + base64.b64encode(body).decode()
        except Exception as e:
            print("  icon", d, "skipped:", str(e)[:60])
        out[d] = {"data": data, "t": int(time.time() * 1000), "url": url}
    return out

REAL = sorted({PEOPLE[k][1].split("@")[1] for k in ("github", "mollie", "kvk", "bd", "linkedin", "hetzner", "bol", "bitwarden", "paypal")} | {"apple.com"})
icons = fetch_icons(REAL)
print("  icons fetched:", sum(1 for i in icons.values() if i["data"]), "of", len(icons))

# Seed for the add-on: a few "photo" avatars, domain pins for the fictional services, and the icon cache
seed = {
    "icons": icons,
    "settings": {"favicons": True, "iconService": "duckduckgo"},
    "avatars": {
        PEOPLE["mia"][1]:   {"name": PEOPLE["mia"][0],   "image": data_url(png(128, (214, 96, 120), (120, 60, 160)))},
        PEOPLE["sofia"][1]: {"name": PEOPLE["sofia"][0], "image": data_url(png(128, (60, 150, 200), (40, 80, 160)))},
        PEOPLE["emma"][1]:  {"name": PEOPLE["emma"][0],  "image": data_url(png(128, (240, 170, 80), (200, 90, 60)))},
        PEOPLE["noah"][1]:  {"name": PEOPLE["noah"][0],  "initials": "NV", "hue": 150},
    },
    "domains": {
        "northwind-bank.example": {"initials": "NB", "hue": 215, "icon": False},
        "shoply.example":         {"initials": "SH", "hue": 20,  "icon": False},
        "fastlane.example":       {"initials": "FL", "hue": 45,  "icon": False},
        "keyvault.example":       {"initials": "KV", "hue": 250, "icon": False},
        "lumenhost.example":      {"initials": "LH", "hue": 180, "icon": False},
        "metrotransit.example":   {"initials": "MT", "hue": 0,   "icon": False},
        "pixelforge.example":     {"initials": "PF", "hue": 290, "icon": False},
        "riversidegym.example":   {"initials": "RG", "hue": 120, "icon": False},
        # people's domains: never look these up (the demo profile is offline anyway)
        "northwind.example": {"icon": False}, "brightlabs.example": {"icon": False}, "visser-design.example": {"icon": False},
        "tidalworks.example": {"icon": False}, "example.org": {"icon": False}, "example.net": {"icon": False}, "example.com": {"icon": False},
    },
}
import json
with open(os.path.join(PROFILE, "seed.json"), "w") as f:
    json.dump(seed, f)
print("demo profile written to", PROFILE)
