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
    "jerky":  ("Smokehouse Jerky", "deals@smokehouse.example"),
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
    # a long thread, so scrolling inside the reader can be tested
    ("sofia", "Website relaunch — launch plan", "Hi all,\n\nHere is the plan for the relaunch next Tuesday. I split it into three blocks so nobody has to read the whole thing.\n\n1. Freeze: Friday 16:00 no more content changes on the old site. Anything after that goes into the new one directly.\n\n2. Cut over: Tuesday 07:00 DNS switch, Noah watches the logs, Mia checks the forms and checkout, I check every page in the main menu on mobile.\n\n3. After: we keep the old server running for a week as a fallback, read-only.\n\nPlease reply with anything that is missing. If I hear nothing by Thursday I'll assume it's fine.\n\nSofia", 1, 8, "t2", "rwl1"),
    ("noah", "Re: Website relaunch — launch plan", "Two things from the hosting side:\n\n- DNS TTL is still 24 hours. I'll drop it to 5 minutes on Friday, otherwise the switch takes a day to reach everybody.\n\n- The old server is read-only from Tuesday, so the contact form there should show a short notice instead of failing silently.\n\nOtherwise it looks good to me.\n\nNoah", 1, 9, "", "rwl2 pwl1"),
    ("mia", "Re: Website relaunch — launch plan", "Thanks Sofia, clear plan.\n\nFor the checkout I want to run three real orders on Tuesday morning: one with iDEAL, one with a card and one with a discount code. I'll refund them right after.\n\nCan someone make sure the payment provider has the new domain whitelisted before Monday? Last time that took them two days.\n\nMia", 1, 10, "", "rwl3 pwl2"),
    ("olivia", "Re: Website relaunch — launch plan", "Marketing side: the newsletter announcing the new site is scheduled for Tuesday 11:00, so after your checks.\n\nIf anything goes wrong in the morning just tell me before 10:30 and I'll move it to Wednesday. No problem at all.\n\nOlivia", 1, 11, "", "rwl4 pwl3"),
    ("sofia", "Re: Website relaunch — launch plan", "Good points, all added:\n\n- TTL drop on Friday (Noah)\n\n- Notice on the old contact form (me)\n\n- Payment provider whitelist (Mia, I'll send you their contact)\n\n- Newsletter at 11:00, go/no-go at 10:30 (Olivia)\n\nUpdated plan is in the shared folder.\n\nSofia", 1, 13, "", "rwl5 pwl4"),
    ("noah", "Re: Website relaunch — launch plan", "TTL is lowered, already done today so we have some margin.\n\nI also set up a status page at status.northwind.example. It shows the old and the new server side by side, so on Tuesday we can see at a glance where the traffic goes.\n\nNoah", 1, 14, "", "rwl6 pwl5"),
    ("mia", "Re: Website relaunch — launch plan", "Payment provider confirmed the whitelist, so we're good there.\n\nOne more question: do the old blog URLs redirect? We have quite a few links from other sites to the 2023 posts and I'd hate to lose those.\n\nMia", 1, 15, "u", "rwl7 pwl6"),
    ("sofia", "Re: Website relaunch — launch plan", "Yes, all 214 old blog URLs have a redirect to their new address. I tested a random 30 of them this afternoon, all fine.\n\nThat should be everything. See you Tuesday at 07:00, coffee is on me.\n\nSofia", 1, 16, "u t2", "rwl8 pwl7"),
    # a newsletter with remote images: the reader shows the "remote content blocked" bar (.example never loads)
    ("shop", "This week at Shoply: desk lamps -20%", "<remote>", 0, 4, "u", ""),
    # one big image with the text inside it, nothing else: the preview line says "Image only"
    ("jerky", "Black Friday: 30% off all jerky", "<html:promo-banner.png>", 0, 5, "u", ""),
    # a light newsletter with coloured panels and a button: tests the dark reader (Invert vs Smart colours)
    ("host", "Your November usage report", "<html-light>", 0, 3, "u", ""),
    # a mail designed dark, without saying so in its code: the dark reader shows it as sent
    ("forge", "Pixelforge 3.0 is here", "<html-dark>", 0, 7, "u", ""),
    # photos only, no text: the card's preview line shows the attachment names instead
    ("mia", "Team day photos", "", 0, 6, "u", ""),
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
# Attachments for a few mails (fake files: right name, type and size, filler content), so the
# conversation view's attachment tiles can be tested; "Logo files" has six to test "N more".
ATTACH = {
    "Q4 roadmap — draft for review": [("q4-roadmap-draft.pdf", "application/pdf", 1_200_000)],
    "Invoice LH-2026-1183 is ready": [("invoice-LH-2026-1183.pdf", "application/pdf", 96_000)],
    "Team day photos": [("team-day-boat.png", "image/png", 0), ("team-day-dinner.png", "image/png", 0), ("team-day-group.png", "image/png", 0)],
    "Icon set v2": [("icons-v2.zip", "application/zip", 2_400_000), ("preview.png", "image/png", 0)],
    "Logo files": [
        ("logo-primary.svg", "image/svg+xml", 14_000), ("logo-primary@2x.png", "image/png", 0),
        ("logo-dark.png", "image/png", 0), ("brand-colours.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", 24_000),
        ("brand-guidelines-2027-final-version-with-comments.pdf", "application/pdf", 3_100_000),
        ("fonts.zip", "application/zip", 860_000),
    ],
}

def pdf(title):
    """A tiny valid one-page PDF with the file name as its text."""
    text = title.replace("\\", "").replace("(", "").replace(")", "")
    stream = f"BT /F1 24 Tf 72 720 Td ({text}) Tj 0 -40 Td /F1 12 Tf (Rekindle demo attachment) Tj ET".encode()
    objs = [b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
            b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    out, offsets = b"%PDF-1.4\n", []
    for i, o in enumerate(objs, 1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n".encode() + o + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
    out += b"".join(f"{n:010d} 00000 n \n".encode() for n in offsets)
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return out

def attachment_part(name, ctype, size, boundary):
    import base64
    if ctype == "image/png":
        data = png(96, (61, 155, 255), (191, 90, 242))       # a real little gradient image
    elif ctype == "application/pdf":
        data = pdf(name)                                       # a real one-page PDF, so it opens
    else:
        data = (f"Demo file {name}\n".encode() * (size // 20 + 1))[:size]
    b64 = base64.encodebytes(data).decode()
    return (f"--{boundary}\nContent-Type: {ctype}; name=\"{name}\"\n"
            f"Content-Disposition: attachment; filename=\"{name}\"\nContent-Transfer-Encoding: base64\n\n{b64}\n")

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
    ]
    if refs:
        h += [f"In-Reply-To: {refs}", f"References: {refs}"]
    if body == "<remote>":
        h += ["Content-Type: text/html; charset=utf-8", "Content-Transfer-Encoding: 8bit"]
        return "\n".join(h) + ('\n\n<html><body style="font-family:sans-serif">'
            '<img src="https://cdn.shoply.example/mail/header.png" width="600" height="120" alt="Shoply">'
            '<p>Hi Alex, this week every desk lamp is 20% off. Matte black, brass or white, all with a warm LED.</p>'
            '<p><img src="https://img.shoply.example/lamps/matte-black.jpg" width="280" alt="Desk lamp, matte black"></p>'
            '<p><a href="https://shoply.example/lamps">See all lamps</a></p>'
            '<img src="https://track.mailer.example/open.gif" width="1" height="1" alt="">'
            '</body></html>\n\n')
    if body == "<html-light>":
        h += ["Content-Type: text/html; charset=utf-8", "Content-Transfer-Encoding: 8bit"]
        return "\n".join(h) + ('\n\n<html><body style="margin:0;background:#f2f4f7;font-family:Arial,sans-serif;color:#1f2933">'
            '<table width="100%" cellpadding="0" cellspacing="0" bgcolor="#f2f4f7"><tr><td align="center" style="padding:24px">'
            '<table width="560" cellpadding="0" cellspacing="0" style="background:#ffffff;border:1px solid #dde3ea;border-radius:8px">'
            '<tr><td style="padding:20px 24px;border-bottom:1px solid #e6eaf0"><b style="color:#0b5cad;font-size:18px">Lumen Hosting</b></td></tr>'
            '<tr><td style="padding:20px 24px"><h2 style="margin:0 0 8px;color:#111827">Your November usage</h2>'
            '<p style="margin:0 0 16px;color:#4b5563">Hi Alex, here is how your three sites did this month.</p>'
            '<table width="100%" cellpadding="10" cellspacing="0" style="background:#eef6ff;border-radius:6px"><tr>'
            '<td style="color:#0b5cad"><b>Bandwidth</b><br><span style="color:#374151">182 GB of 500 GB</span></td>'
            '<td style="color:#0b5cad"><b>Storage</b><br><span style="color:#374151">41 GB of 100 GB</span></td></tr></table>'
            '<p style="margin:16px 0;padding:10px 12px;background:#fff7e0;border-left:4px solid #f5a524;color:#7a4b00">'
            'Your SSL certificate for shop.example renews on 14 December.</p>'
            '<p style="margin:20px 0 4px"><a href="https://lumenhost.example/usage" style="background:#0b5cad;color:#ffffff;'
            'padding:10px 18px;border-radius:6px;text-decoration:none;display:inline-block">Open the dashboard</a></p>'
            '</td></tr><tr><td style="padding:14px 24px;background:#f8fafc;color:#8a94a3;font-size:12px;border-top:1px solid #e6eaf0">'
            'Lumen Hosting · Keizersgracht 1 · Amsterdam</td></tr></table></td></tr></table></body></html>\n\n')
    if body == "<html-dark>":
        h += ["Content-Type: text/html; charset=utf-8", "Content-Transfer-Encoding: 8bit"]
        return "\n".join(h) + ('\n\n<html><body style="margin:0;font-family:Arial,sans-serif">'
            '<table width="100%" cellpadding="0" cellspacing="0" style="background:#111318"><tr><td align="center" style="padding:28px">'
            '<table width="560" cellpadding="0" cellspacing="0"><tr><td style="color:#f5f5f7">'
            '<h1 style="margin:0 0 6px;font-size:26px;color:#ffffff">Pixelforge 3.0</h1>'
            '<p style="margin:0 0 18px;color:#a1a1aa">Layers, live colour grading and a new export panel.</p>'
            '<p style="margin:0 0 18px;padding:14px;background:#1d2029;border-radius:8px;color:#d4d4d8">'
            'Upgrade is free for everyone on a 2.x licence.</p>'
            '<a href="https://pixelforge.example/3" style="background:#7c5cff;color:#ffffff;padding:10px 18px;border-radius:6px;'
            'text-decoration:none;display:inline-block">See what is new</a></td></tr></table></td></tr></table></body></html>\n\n')
    if body.startswith("<html:"):
        # an HTML mail that is one picture (inlined as data:), no text and no attachments
        import base64
        img = base64.b64encode(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), body[6:-1]), "rb").read()).decode()
        h += ["Content-Type: text/html; charset=utf-8", "Content-Transfer-Encoding: 8bit"]
        return "\n".join(h) + f'\n\n<html><body style="margin:0"><a href="https://smokehouse.example/deals"><img src="data:image/png;base64,{img}" width="600" height="300"></a></body></html>\n\n'
    files = ATTACH.get(subject) if not subject.startswith("Re:") else None
    if not files:
        h += ["Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: 8bit"]
        return "\n".join(h) + "\n\n" + body.rstrip("\n") + "\n\n"
    boundary = f"----=_demo_{random.randrange(10**9)}"
    h += [f"Content-Type: multipart/mixed; boundary=\"{boundary}\""]
    parts = [f"--{boundary}\nContent-Type: text/plain; charset=utf-8\nContent-Transfer-Encoding: 8bit\n\n{body.rstrip()}\n"] if body.strip() else []
    parts += [attachment_part(n, t, z, boundary) for n, t, z in files]
    return "\n".join(h) + "\n\n" + "\n".join(parts) + f"--{boundary}--\n\n"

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
    "settings": {"favicons": True, "iconService": "duckduckgo", "conversations": True, "autoOpen": True, "repliesMode": "card"},   # demo shows the approved list design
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
