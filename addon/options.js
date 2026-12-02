/* Avatar editor. Storage keys (browser.storage.local):
   avatars  { email:  { name, initials, hue, image } }
   domains  { domain: { initials, hue, icon } }        user pins, merged over bundled domains.json
   icons    { domain: { data, t, url } }               fetched service icons
   settings { favicons, iconService }                                                       */

const SIZE = 512;                 // stored picture is SIZE x SIZE
const MAX_STORED = 512 * 1024;    // bytes, after resize/encode
const MAX_UPLOAD = 10 * 1024 * 1024;

const $ = id => document.getElementById(id);
const list = $("list"), domList = $("domList"), status = $("status");
let avatars = {}, domains = {}, icons = {}, settings = { favicons: false, iconService: "duckduckgo" };
const ICON_ORIGINS = ["https://icons.duckduckgo.com/*", "https://www.google.com/*", "https://*.gstatic.com/*"];
// what that sends, as the manifest declares it: the domain of a mail's sender
const ICON_DATA = ["personalCommunications"];
let bundled = {};
let pendingImage = "";            // picture chosen in the "add" form, not yet saved

function say(msg, ms = 2500) {
  status.textContent = msg;
  clearTimeout(say.t);
  if (ms) say.t = setTimeout(() => { status.textContent = ""; }, ms);
}

function derivedInitials(s) {
  s = (s || "").trim();
  if (!s) return "?";
  if (s.includes("@")) return s[0].toUpperCase();
  const p = s.split(/\s+/);
  return ((p[0][0] || "") + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase();
}

function paint(el, entry, fallbackText, iconData) {
  delete el.dataset.img; delete el.dataset.icon;
  if (entry.image) {
    el.dataset.img = "1";
    el.style.backgroundImage = `url("${entry.image}")`;
    el.textContent = "";
  } else if (iconData) {
    el.dataset.icon = "1";
    el.style.backgroundImage = `url("${iconData}")`;
    el.textContent = "";
  } else {
    el.style.backgroundImage = "";
    el.textContent = (entry.initials || "").trim() || derivedInitials(fallbackText);
  }
  el.style.setProperty("--hue", String(Number.isFinite(entry.hue) ? entry.hue : 210));
}

const save = () => browser.storage.local.set({ avatars });
const saveDomains = () => browser.storage.local.set({ domains });
const saveSettings = () => browser.storage.local.set({ settings });

/* Resize to SIZE x SIZE (cover crop) and encode as WebP, shrinking quality until under MAX_STORED. */
async function encodePicture(file) {
  if (file.size > MAX_UPLOAD) throw new Error("file is larger than 10 MB");
  const bmp = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext("2d");
  const side = Math.min(bmp.width, bmp.height);
  const sx = (bmp.width - side) / 2, sy = (bmp.height - side) / 2;
  ctx.drawImage(bmp, sx, sy, side, side, 0, 0, SIZE, SIZE);
  bmp.close?.();
  for (const q of [0.86, 0.75, 0.6, 0.45, 0.3]) {
    const blob = await new Promise(r => canvas.toBlob(r, "image/webp", q));
    if (!blob) throw new Error("could not encode picture");
    if (blob.size <= MAX_STORED) {
      return await new Promise((res, rej) => {
        const fr = new FileReader();
        fr.onload = () => res(fr.result);
        fr.onerror = () => rej(fr.error);
        fr.readAsDataURL(blob);
      });
    }
  }
  throw new Error("picture still over 512 KB after compression");
}

function pickFile(input) {
  return new Promise(resolve => {
    input.value = "";
    input.onchange = () => resolve(input.files[0] || null);
    input.click();
  });
}

function button(cls, text, onClick) {
  const b = document.createElement("button");
  b.className = cls; b.type = "button"; b.textContent = text;
  b.addEventListener("click", onClick);
  return b;
}

/* ---- layout ---- */
let layout = {};
function renderLayout() {
  for (const box of document.querySelectorAll("[data-layout]")) box.checked = !!layout[box.dataset.layout];
}
for (const box of document.querySelectorAll("[data-layout]")) {
  box.addEventListener("change", async () => {
    layout = { ...layout, [box.dataset.layout]: box.checked };
    await browser.storage.local.set({ layout });
    updateBubble();
  });
}

/* ---- mailboxes excluded from lookups ---- */
let noicons = { servers: [], folders: [], names: {} };
function renderExcluded() {
  const box = $("exList");
  box.replaceChildren();
  for (const [kind, list] of [["servers", noicons.servers], ["folders", noicons.folders]]) {
    for (const key of list) {
      const chip = document.createElement("span");
      chip.className = "chip";
      chip.textContent = noicons.names?.[key] || key;
      chip.append(button("", "×", async () => {
        noicons = { ...noicons, [kind]: noicons[kind].filter(k => k !== key), names: { ...noicons.names } };
        delete noicons.names[key];
        await browser.storage.local.set({ noicons });
        renderExcluded();
      }));
      chip.lastChild.title = "Look up icons here again";
      box.append(chip);
    }
  }
}

/* ---- mailboxes: spam / no icons / muted per account or folder ---- */
let muted = { servers: [], folders: [] }, spam = { folders: [] }, hidden = { servers: [], folders: [] }, mailboxes = [];

function toggleIn(obj, kind, key, on) {
  const list = new Set(obj[kind] || []);
  on ? list.add(key) : list.delete(key);
  return { ...obj, [kind]: [...list] };
}

function mbCheckbox(checked, disabled, title, onChange) {
  const label = document.createElement("label");
  const box = document.createElement("input");
  box.type = "checkbox"; box.checked = checked; box.disabled = disabled; box.title = title;
  box.addEventListener("change", () => onChange(box.checked));
  label.append(box);
  return label;
}

function renderMailboxes() {
  const root = $("mailboxes");
  const open = new Set([...root.querySelectorAll("details[open]")].map(d => d.dataset.key));
  root.replaceChildren();
  if (!mailboxes.length) { root.textContent = "No accounts found."; return; }
  const head = document.createElement("div");
  head.className = "mb-row head";
  for (const t of ["", "Spam", "No icons", "Muted", "Hidden"]) { const c = document.createElement("span"); c.className = "mb-col"; c.textContent = t; head.append(c); }
  root.append(head);
  for (const acc of mailboxes) {
    const det = document.createElement("details");
    det.dataset.key = acc.key;
    det.open = open.has(acc.key);
    const sum = document.createElement("summary");
    const row = document.createElement("div");
    row.className = "mb-row account";
    const name = document.createElement("span"); name.className = "mb-name"; name.textContent = acc.name;
    const accNoIcons = noicons.servers.includes(acc.key), accMuted = muted.servers.includes(acc.key), accHidden = hidden.servers.includes(acc.key);
    const spacer = document.createElement("span");
    row.append(name, spacer,
      mbCheckbox(accNoIcons, false, "No icon lookups for this whole account", async on => {
        noicons = toggleIn(noicons, "servers", acc.key, on);
        noicons.names = { ...noicons.names }; on ? (noicons.names[acc.key] = acc.name) : delete noicons.names[acc.key];
        await browser.storage.local.set({ noicons }); renderExcluded(); renderMailboxes();
      }),
      mbCheckbox(accMuted, false, "No alerts or sound for this whole account", async on => {
        muted = toggleIn(muted, "servers", acc.key, on);
        await browser.storage.local.set({ muted }); renderMailboxes();
      }),
      mbCheckbox(accHidden, false, "Hide this whole account in the folder pane", async on => {
        hidden = toggleIn(hidden, "servers", acc.key, on);
        await browser.storage.local.set({ hidden }); renderMailboxes();
      }));
    for (const el of row.querySelectorAll("label")) el.addEventListener("click", e => e.stopPropagation());
    sum.append(row);
    det.append(sum);
    for (const f of acc.folders) {
      const r = document.createElement("div");
      r.className = "mb-row folder";
      const n = document.createElement("span"); n.className = "mb-name";
      n.style.paddingInlineStart = (14 + f.depth * 16) + "px";
      n.textContent = f.name + (f.junk ? "  · Junk" : "");
      const isSpam = f.junk || spam.folders.includes(f.uri);
      r.append(n,
        mbCheckbox(isSpam, f.junk, f.junk ? "Betterbird already treats this as Junk" : "Treat this folder as Junk", async on => {
          spam = toggleIn(spam, "folders", f.uri, on);
          await browser.storage.local.set({ spam }); renderMailboxes();
        }),
        mbCheckbox(accNoIcons || isSpam || noicons.folders.includes(f.uri), accNoIcons || isSpam, accNoIcons ? "Covered by the account setting" : "No icon lookups in this folder", async on => {
          noicons = toggleIn(noicons, "folders", f.uri, on);
          noicons.names = { ...noicons.names }; on ? (noicons.names[f.uri] = `${f.name} (${acc.name})`) : delete noicons.names[f.uri];
          await browser.storage.local.set({ noicons }); renderExcluded(); renderMailboxes();
        }),
        mbCheckbox(accMuted || muted.folders.includes(f.uri), accMuted, accMuted ? "Covered by the account setting" : "No alerts or sound for this folder", async on => {
          muted = toggleIn(muted, "folders", f.uri, on);
          await browser.storage.local.set({ muted }); renderMailboxes();
        }),
        mbCheckbox(accHidden || hidden.folders.includes(f.uri), accHidden, accHidden ? "The whole account is hidden" : "Hide this folder (and its subfolders) in the folder pane", async on => {
          hidden = toggleIn(hidden, "folders", f.uri, on);
          await browser.storage.local.set({ hidden }); renderMailboxes();
        }));
      det.append(r);
    }
    root.append(det);
  }
}

/* ---- settings ---- */
function renderSettings() {
  $("favicons").checked = !!settings.favicons;
  // switched on before the permission existed (versions up to 1.1.1): ask once, with a button
  if (settings.favicons) browser.permissions.contains({ origins: ICON_ORIGINS }).then(ok => { $("iconPerm").hidden = ok; }).catch(() => {});
  $("iconService").value = settings.iconService || "duckduckgo";
  $("moveContacts").checked = !!settings.moveContacts;
  $("conversations").checked = !!settings.conversations;
  $("checkboxes").checked = !!settings.checkboxes;
  $("autoOpen").checked = settings.autoOpen !== false;
  $("quickFilterAlways").checked = !!settings.quickFilterAlways;
  $("senderFull").checked = settings.senderFull === true;
  setSeg($("repliesMode"), settings.repliesMode === "all" ? "all" : "card");
  setSeg($("winButtons"), settings.windowButtons === "dots" ? "dots" : "system");
  // the dots exist on Linux only (Windows draws its own caption buttons, macOS already has round ones)
  browser.runtime.getPlatformInfo().then(i => { $("winButtonsRow").hidden = i.os !== "linux"; }).catch(() => {});
  $("cardSpacing").value = settings.cardSpacing ?? 12;
  $("cardSpacingOut").textContent = ($("cardSpacing").value) + "px";
  if (typeof renderResets === "function") renderResets();
  renderCustom();
  if ([...$("contactsBook").options].some(o => o.value === (settings.contactsBook || "Contacts"))) $("contactsBook").value = settings.contactsBook || "Contacts";
  const n = Object.keys(icons).length, hits = Object.values(icons).filter(i => i.data).length;
  const bytes = Object.values(icons).reduce((a, i) => a + (i.data ? i.data.length : 0), 0);
  $("cacheInfo").textContent = n ? `${hits} icons cached (${Math.round(bytes / 1024)} KB), ${n - hits} domains without one` : "Nothing cached yet.";
}
// The icon services are an optional permission (ICON_ORIGINS): asked for when switching this on, given back when off
$("favicons").addEventListener("change", async () => {
  const on = $("favicons").checked;
  if (on) {
    let ok = false;
    try { ok = await browser.permissions.request({ origins: ICON_ORIGINS, data_collection: ICON_DATA }); } catch (e) {}
    if (!ok) { $("favicons").checked = false; say("icons need permission to reach the icon services", 4000); return; }
  } else {
    try { await browser.permissions.remove({ origins: ICON_ORIGINS, data_collection: ICON_DATA }); } catch (e) {}
  }
  $("iconPerm").hidden = true;
  settings.favicons = on; await saveSettings(); say(on ? "icon lookup on" : "icon lookup off");
});
$("iconPermAllow").addEventListener("click", async () => {
  let ok = false;
  try { ok = await browser.permissions.request({ origins: ICON_ORIGINS, data_collection: ICON_DATA }); } catch (e) {}
  $("iconPerm").hidden = ok;
});
$("iconService").addEventListener("change", async () => { settings.iconService = $("iconService").value; await saveSettings(); });
$("moveContacts").addEventListener("change", async () => { settings.moveContacts = $("moveContacts").checked; await saveSettings(); say(settings.moveContacts ? "new contacts move to " + (settings.contactsBook || "Contacts") : "contacts stay where they are"); });
$("conversations").addEventListener("change", async () => { settings.conversations = $("conversations").checked; await saveSettings(); });
$("cardSpacing").addEventListener("input", () => { $("cardSpacingOut").textContent = $("cardSpacing").value + "px"; renderPreview(); });
$("cardSpacing").addEventListener("change", async () => { settings.cardSpacing = Number($("cardSpacing").value); await saveSettings(); renderResets(); });
$("convOptions").addEventListener("click", e => { e.preventDefault(); browser.tabs.create({ url: browser.runtime.getURL("options/options.html") }); });
async function restartNow() {
  try { const ok = await browser.minimalCards.restartApp(); if (!ok) say("restart cancelled"); }
  catch (e) { say("restart failed: " + e.message); }
}
for (const id of ["checkboxes", "autoOpen", "quickFilterAlways", "senderFull"]) {
  $(id).addEventListener("change", async () => { settings[id] = $(id).checked; await saveSettings(); });
}
$("winButtons").addEventListener("click", async e => {
  const b = e.target.closest("button[data-v]"); if (!b) return;
  setSeg($("winButtons"), b.dataset.v); settings.windowButtons = b.dataset.v; await saveSettings();
});
$("repliesMode").addEventListener("click", async e => {
  const b = e.target.closest("button[data-v]"); if (!b || b.disabled) return;
  setSeg($("repliesMode"), b.dataset.v); settings.repliesMode = b.dataset.v; await saveSettings();
});
$("contactsBook").addEventListener("change", async () => { settings.contactsBook = $("contactsBook").value; await saveSettings(); say("contacts go to " + settings.contactsBook); });
$("pinAll").addEventListener("click", async () => {
  const list = Object.keys(icons).filter(d => icons[d].data && !(typeof domains[d]?.icon === "string" && domains[d].icon.startsWith("data:")));
  if (!list.length) return;
  await pinIcons(list);
  say(`pinned ${list.length} domains`);
});
$("clearCache").addEventListener("click", async () => { icons = {}; await browser.storage.local.set({ icons }); renderSettings(); renderIconGrid(); renderDomains(); say("icon cache cleared"); });

function renderIconGrid() {
  const grid = $("iconGrid"), missList = $("missList");
  grid.replaceChildren(); missList.replaceChildren();
  const hits = Object.keys(icons).filter(d => icons[d].data && !(typeof domains[d]?.icon === "string" && domains[d].icon.startsWith("data:"))).sort();
  $("pinAll").hidden = !hits.length;
  const misses = Object.keys(icons).filter(d => !icons[d].data && !(d in domains) && !ignored.includes(d)).sort();
  for (const domain of hits) {
    const cell = document.createElement("div");
    cell.className = "cell";
    cell.title = `${domain}\nfrom ${icons[domain].from || icons[domain].url || "?"}\nclick to pin as a domain`;
    const av = document.createElement("div");
    av.className = "avatar"; av.dataset.icon = "1"; av.style.backgroundImage = `url("${icons[domain].data}")`;
    const label = document.createElement("div"); label.className = "label"; label.textContent = domain;
    const forget = document.createElement("button");
    forget.type = "button"; forget.className = "forget"; forget.textContent = "×"; forget.title = "Forget this icon (looked up again next time)";
    forget.addEventListener("click", async e => { e.stopPropagation(); delete icons[domain]; await browser.storage.local.set({ icons }); renderSettings(); renderIconGrid(); renderDomains(); });
    cell.append(av, label, forget);
    cell.addEventListener("click", async () => { await pinIcons([domain]); say("pinned " + domain); });
    grid.append(cell);
  }
  $("missHead").hidden = $("missHint").hidden = !misses.length;
  for (const domain of misses) {
    const li = document.createElement("li");
    li.className = "row miss";
    const av = document.createElement("div"); av.className = "avatar"; av.textContent = derivedInitials(domain);
    const who = document.createElement("div"); who.className = "who";
    const name = document.createElement("div"); name.className = "name"; name.textContent = domain;
    const sub = document.createElement("div"); sub.className = "email"; sub.textContent = "no icon found";
    who.append(name, sub);
    const buttons = document.createElement("div"); buttons.className = "buttons";
    buttons.append(button("primary", "Pin", async () => {
      domains[domain] = { initials: derivedInitials(domain), hue: 210 };
      await saveDomains(); renderIconGrid(); renderDomains(); say("pinned " + domain);
    }));
    buttons.append(button("ghost", "Ignore", async () => {
      ignored = [...new Set([...ignored, domain])].sort();
      delete icons[domain];
      await browser.storage.local.set({ ignored, icons });
      renderSettings(); renderIconGrid(); say("ignored " + domain);
    }));
    li.append(av, who, buttons);
    missList.append(li);
  }
}

/* Ignored domains: collapsed list under "Without an icon" */
let ignored = [];
function renderIgnored() {
  const box = $("ignoredBox"), list = $("ignoredList");
  list.replaceChildren();
  box.hidden = !ignored.length;
  $("ignoredCount").textContent = `Ignored (${ignored.length})`;
  for (const domain of ignored) {
    const li = document.createElement("li");
    li.className = "row miss";
    const av = document.createElement("div"); av.className = "avatar"; av.textContent = derivedInitials(domain);
    const who = document.createElement("div"); who.className = "who";
    const name = document.createElement("div"); name.className = "name"; name.textContent = domain;
    who.append(name);
    const buttons = document.createElement("div"); buttons.className = "buttons";
    buttons.append(button("ghost", "Restore", async () => {
      ignored = ignored.filter(d => d !== domain);
      await browser.storage.local.set({ ignored });
      renderIgnored(); say(domain + " will be looked up again");
    }));
    li.append(av, who, buttons);
    list.append(li);
  }
}

/* Turn cached icons into domain pins with the picture saved inside: they then
   travel with Export/Import and never need the network again. */
async function pinIcons(list) {
  for (const d of list) {
    if (!icons[d]?.data) continue;
    domains[d] = { ...(bundled[d] || {}), ...(domains[d] || {}), icon: icons[d].data };
  }
  await saveDomains();
  renderIconGrid(); renderDomains();
}

/* ---- people ---- */
function render() {
  list.replaceChildren();
  const emails = Object.keys(avatars).sort((a, b) => (avatars[a].name || a).localeCompare(avatars[b].name || b));
  for (const email of emails) {
    const entry = avatars[email];
    const li = document.createElement("li");
    li.className = "row";

    const av = document.createElement("div");
    av.className = "avatar";
    paint(av, entry, entry.name || email);

    const who = document.createElement("div");
    who.className = "who";
    const name = document.createElement("div"); name.className = "name"; name.textContent = entry.name || email;
    const mail = document.createElement("div"); mail.className = "email"; mail.textContent = email;
    who.append(name, mail);

    const letters = document.createElement("input");
    letters.type = "text"; letters.maxLength = 3; letters.placeholder = derivedInitials(entry.name || email);
    letters.value = entry.initials || "";
    letters.title = "Letters shown when there is no picture";
    letters.addEventListener("input", async () => {
      entry.initials = letters.value.toUpperCase();
      paint(av, entry, entry.name || email);
      await save();
    });

    const hueIn = document.createElement("input");
    hueIn.type = "range"; hueIn.min = 0; hueIn.max = 359; hueIn.value = Number.isFinite(entry.hue) ? entry.hue : 210;
    hueIn.title = "Circle colour";
    hueIn.addEventListener("input", () => { entry.hue = Number(hueIn.value); paint(av, entry, entry.name || email); });
    hueIn.addEventListener("change", save);

    const buttons = document.createElement("div");
    buttons.className = "buttons";
    buttons.append(button("ghost", entry.image ? "Replace picture" : "Picture…", async () => {
      const f = await pickFile($("file"));
      if (!f) return;
      try { entry.image = await encodePicture(f); await save(); render(); say("picture saved"); }
      catch (e) { say("could not use that picture: " + e.message, 6000); }
    }));
    if (entry.image) buttons.append(button("ghost", "Use letters", async () => { delete entry.image; await save(); render(); }));
    buttons.append(button("danger", "Remove", async () => { delete avatars[email]; await save(); render(); }));

    li.append(av, who, letters, hueIn, buttons);
    list.append(li);
  }
}

function addEntry() {
  return {
    name: $("addName").value.trim(),
    initials: $("addInitials").value.trim().toUpperCase(),
    hue: Number($("addHue").value),
    image: pendingImage,
  };
}
function refreshAddPreview() {
  const e = addEntry();
  paint($("addPreview"), e, e.name || $("addEmail").value);
}
for (const id of ["addEmail", "addName", "addInitials", "addHue"]) $(id).addEventListener("input", refreshAddPreview);

$("addPicture").addEventListener("click", async () => {
  const f = await pickFile($("file"));
  if (!f) return;
  try { pendingImage = await encodePicture(f); refreshAddPreview(); say("picture ready, press Add"); }
  catch (e) { say("could not use that picture: " + e.message, 6000); }
});

$("addSave").addEventListener("click", async () => {
  const email = $("addEmail").value.trim().toLowerCase();
  if (!email.includes("@")) { say("enter the sender's e-mail address", 4000); $("addEmail").focus(); return; }
  const e = addEntry();
  if (!e.image) delete e.image;
  if (!e.initials) delete e.initials;
  avatars[email] = { ...(avatars[email] || {}), ...e };
  await save();
  pendingImage = "";
  for (const id of ["addEmail", "addName", "addInitials"]) $(id).value = "";
  $("addSave").textContent = "Add";
  refreshAddPreview();
  render();
  say("saved " + email);
});

/* ---- domain pins ---- */
function iconOf(domain) {
  return icons[domain]?.data || "";
}

function renderDomains() {
  domList.replaceChildren();
  const all = { ...bundled, ...domains };
  for (const domain of Object.keys(all).sort()) {
    const isUser = domain in domains;
    const entry = all[domain];
    const li = document.createElement("li");
    li.className = "row domain";
    li.dataset.domain = domain;

    const av = document.createElement("div");
    av.className = "avatar";
    const saved = typeof entry.icon === "string" && entry.icon.startsWith("data:") ? entry.icon : "";
    paint(av, entry, domain, entry.icon === false ? "" : saved || iconOf(domain));

    const who = document.createElement("div");
    who.className = "who";
    const name = document.createElement("div"); name.className = "name"; name.textContent = domain;
    if (!isUser) { const t = document.createElement("span"); t.className = "tag"; t.textContent = "bundled"; name.append(t); }
    const iconLine = document.createElement("div"); iconLine.className = "email icon";
    iconLine.textContent = entry.icon === false ? "icon: none" : saved ? "icon: saved picture" : typeof entry.icon === "string" && entry.icon ? entry.icon : (iconOf(domain) ? "icon: cached favicon" : "icon: favicon lookup");
    iconLine.title = "Click to change the icon URL (empty = favicon lookup, 'none' = never)";
    iconLine.style.cursor = "text";
    iconLine.addEventListener("click", async () => {
      const cur = entry.icon === false ? "none" : (entry.icon || "");
      const v = prompt(`Icon for ${domain}: a picture URL, "none", or empty for the favicon lookup`, cur);
      if (v === null) return;
      const user = { ...(domains[domain] || entry) };
      if (v.trim() === "none") user.icon = false; else if (v.trim()) user.icon = v.trim(); else delete user.icon;
      domains[domain] = user; await saveDomains(); renderDomains();
    });
    who.append(name, iconLine);

    const letters = document.createElement("input");
    letters.type = "text"; letters.maxLength = 3; letters.placeholder = derivedInitials(domain);
    letters.value = entry.initials || "";
    letters.addEventListener("input", async () => {
      domains[domain] = { ...(domains[domain] || entry), initials: letters.value.toUpperCase() };
      paint(av, domains[domain], domain, entry.icon === false ? "" : saved || iconOf(domain));
      await saveDomains();
      if (!isUser) renderDomains();
    });

    const hueIn = document.createElement("input");
    hueIn.type = "range"; hueIn.min = 0; hueIn.max = 359; hueIn.value = Number.isFinite(entry.hue) ? entry.hue : 210;
    hueIn.addEventListener("input", () => { domains[domain] = { ...(domains[domain] || entry), hue: Number(hueIn.value) }; paint(av, domains[domain], domain, entry.icon === false ? "" : saved || iconOf(domain)); });
    hueIn.addEventListener("change", async () => { await saveDomains(); if (!isUser) renderDomains(); });

    const buttons = document.createElement("div");
    buttons.className = "buttons";
    if (isUser && domain in bundled) buttons.append(button("ghost", "Reset", async () => { delete domains[domain]; await saveDomains(); renderDomains(); renderIconGrid(); }));
    else if (isUser) buttons.append(button("danger", "Remove", async () => { delete domains[domain]; await saveDomains(); renderDomains(); renderIconGrid(); }));
    if (icons[domain]) buttons.append(button("ghost", "Forget icon", async () => { delete icons[domain]; await browser.storage.local.set({ icons }); renderSettings(); renderDomains(); }));

    li.append(av, who, letters, hueIn, buttons);
    domList.append(li);
  }
}

function domEntry() {
  const e = { initials: $("domInitials").value.trim().toUpperCase(), hue: Number($("domHue").value) };
  const icon = $("domIcon").value.trim();
  if (icon === "none") e.icon = false; else if (icon) e.icon = icon;
  if (!e.initials) delete e.initials;
  return e;
}
function refreshDomPreview() { paint($("domPreview"), domEntry(), $("domDomain").value); }
for (const id of ["domDomain", "domInitials", "domIcon", "domHue"]) $(id).addEventListener("input", refreshDomPreview);
$("domSave").addEventListener("click", async () => {
  const domain = $("domDomain").value.trim().toLowerCase().replace(/^.*@/, "");
  if (!domain.includes(".")) { say("enter a domain like example.com", 4000); $("domDomain").focus(); return; }
  domains[domain] = domEntry();
  await saveDomains();
  for (const id of ["domDomain", "domInitials", "domIcon"]) $(id).value = "";
  refreshDomPreview(); renderDomains(); say("pinned " + domain);
});

/* ---- export / import ---- */
/* Full backup: everything this add-on keeps (people, pins, settings, mailboxes, hidden folders, the
   conversation reader's settings, …) except the icon cache, which rebuilds itself. Old exports that
   only had avatars / domains / settings still import. */
const BACKUP_SKIP = new Set(["icons"]);
$("export").addEventListener("click", async () => {
  const all = await browser.storage.local.get(null);
  for (const k of BACKUP_SKIP) delete all[k];
  const data = { format: "rekindle-backup", version: 1, exported: new Date().toISOString(),
    avatars: all.avatars || {}, domains: all.domains || {}, settings: all.settings || {}, storage: all };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `rekindle-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  say(`exported ${Object.keys(all).length} parts`);
});

$("import").addEventListener("click", async () => {
  const f = await pickFile($("fileJson"));
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (data.storage && typeof data.storage === "object") {
      // full backup: put every part back as it was
      const parts = Object.fromEntries(Object.entries(data.storage).filter(([k, v]) => !BACKUP_SKIP.has(k) && v !== undefined));
      if (!confirm(`Replace this add-on's data with the backup from ${data.exported?.slice(0, 10) || "the file"}? (${Object.keys(parts).length} parts)`)) return;
      await browser.storage.local.set(parts);
      say("backup restored, reloading…");
      setTimeout(() => location.reload(), 800);
      return;
    }
    let n = 0;
    for (const [k, v] of Object.entries(data.avatars || {})) {
      if (!k.includes("@") || !v || typeof v !== "object") continue;
      avatars[k.toLowerCase()] = { name: v.name || "", initials: v.initials || undefined, hue: Number.isFinite(v.hue) ? v.hue : undefined, image: typeof v.image === "string" && v.image.startsWith("data:image/") ? v.image : undefined };
      n++;
    }
    for (const [k, v] of Object.entries(data.domains || {})) {
      if (!k.includes(".") || !v || typeof v !== "object") continue;
      domains[k.toLowerCase()] = v; n++;
    }
    if (data.settings && typeof data.settings === "object") settings = { ...settings, ...data.settings };
    await browser.storage.local.set({ avatars, domains, settings });
    render(); renderDomains(); renderSettings(); say(`imported ${n} entries`);
  } catch (e) { say("import failed: " + e.message, 6000); }
});

/* ---- live updates from other tabs / the experiment ---- */
browser.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.ignored) { ignored = changes.ignored.newValue || []; renderIgnored(); renderIconGrid(); }
  if (changes.noicons) { noicons = changes.noicons.newValue || noicons; renderExcluded(); renderMailboxes(); }
  if (changes.muted) { muted = changes.muted.newValue || muted; renderMailboxes(); }
  if (changes.spam) { spam = changes.spam.newValue || spam; renderMailboxes(); }
  if (changes.hidden) { hidden = changes.hidden.newValue || hidden; renderMailboxes(); }
  if (changes.icons) { icons = changes.icons.newValue || {}; renderSettings(); renderIconGrid(); renderDomains(); }
});

/* ---- init ---- */
const ready = (async () => {
  // a settings tab restored at startup can load before the add-on is registered: its calls then never get an
  // answer, or an error ("Bad principal"). No answer within 4 s: reload once, the fresh page connects normally.
  const answered = await Promise.race([
    browser.minimalCards.getDisplayPrefs().then(() => true, () => false),
    new Promise(r => setTimeout(() => r(false), 4000)),
  ]);
  if (!answered) {
    const last = Number(sessionStorage.getItem("rekindle-reloaded") || 0);
    if (Date.now() - last > 30000) { sessionStorage.setItem("rekindle-reloaded", String(Date.now())); location.reload(); return new Promise(() => {}); }
  }
  try { bundled = await (await fetch(browser.runtime.getURL("domains.json"))).json(); delete bundled._comment; } catch (e) { bundled = {}; }
  const stored = await browser.storage.local.get(["avatars", "domains", "icons", "settings", "layout", "noicons"]);
  noicons = { servers: [], folders: [], names: {}, ...(stored.noicons || {}) };
  renderExcluded();
  ({ muted = muted, spam = spam, ignored = ignored, hidden = hidden } = await browser.storage.local.get(["muted", "spam", "ignored", "hidden"]));
  renderIgnored(); renderIconGrid();
  try { mailboxes = await browser.minimalCards.listMailboxes(); } catch (e) { mailboxes = []; }
  renderMailboxes();
  layout = stored.layout || {};
  renderLayout();
  avatars = stored.avatars || {}; domains = stored.domains || {}; icons = stored.icons || {};
  settings = { ...settings, ...(stored.settings || {}) };
  renderSettings(); renderIconGrid(); render(); renderDomains();
  const q = new URLSearchParams(location.search);
  const email = (q.get("email") || "").toLowerCase();
  if (email) {
    $("addEmail").value = email;
    $("addName").value = avatars[email]?.name || q.get("name") || "";
    $("addInitials").value = avatars[email]?.initials || "";
    if (Number.isFinite(avatars[email]?.hue)) $("addHue").value = avatars[email].hue;
    $("addSave").textContent = avatars[email] ? "Update" : "Add";
    $("domDomain").value = email.split("@")[1] || "";
    $("addInitials").focus();
  }
  refreshAddPreview(); refreshDomPreview();
})();


/* ---- tabs ---- */
function showTab(name) {
  const known = [...document.querySelectorAll(".tab-panel")].map(p => p.dataset.tab);
  if (!known.includes(name)) name = "general";
  for (const p of document.querySelectorAll(".tab-panel")) p.classList.toggle("active", p.dataset.tab === name);
  for (const b of document.querySelectorAll("#tabs button")) b.setAttribute("aria-selected", String(b.dataset.tab === name));
  if (location.hash !== "#" + name) history.replaceState(null, "", location.pathname + location.search + "#" + name);
}
for (const b of document.querySelectorAll("#tabs button")) b.addEventListener("click", () => showTab(b.dataset.tab));
window.addEventListener("hashchange", () => showTab(location.hash.slice(1)));
// Right-clicking an avatar opens this page with ?email=: go straight to Avatars
showTab(new URLSearchParams(location.search).get("email") ? "avatars" : (location.hash.slice(1) || "general"));

/* ---- Customize: list and colour options (settings.custom) ---- */
const CUSTOM_DEFAULTS = { cards: "gapped", gap: 6, radius: 10, border: true, accent: "", avatarSize: 34, readerGap: 8, mailMargin: 14, htmlSheet: "white", darkStyle: "invert", dateRecent: "words", dateFull: "dmy", clock: "auto" };
const DEFAULT_ACCENT = "#3d9bff";
const customNow = () => ({ ...CUSTOM_DEFAULTS, ...(settings.custom || {}) });
async function saveCustom(patch) {
  settings.custom = { ...customNow(), ...patch };
  await saveSettings();
  renderCustom();
}
function setSeg(seg, value) {
  for (const b of seg.querySelectorAll("button[data-v]")) b.setAttribute("aria-pressed", String(b.dataset.v === String(value)));
}
const RANGES = [["cGap", "gap"], ["cRadius", "radius"], ["cAvatar", "avatarSize"], ["cReaderGap", "readerGap"], ["cMailMargin", "mailMargin"]];
function renderCustom() {
  const c = customNow();
  setSeg($("cardStyle"), c.cards);
  setSeg($("htmlSheet"), c.htmlSheet);
  setSeg($("darkStyle"), c.darkStyle);
  setSeg($("dateRecent"), c.dateRecent);
  setSeg($("dateFull"), c.dateFull);
  setSeg($("clock"), c.clock);
  $("cBorder").checked = c.border !== false;
  for (const [id, key] of RANGES) { $(id).value = c[key]; $(id + "Out").textContent = c[key] + "px"; }
  showAccent(c.accent || DEFAULT_ACCENT);
  renderPreview();
  if (typeof renderResets === "function") renderResets();
}
$("cardStyle").addEventListener("click", e => { const b = e.target.closest("button[data-v]"); if (b) saveCustom({ cards: b.dataset.v }); });
$("htmlSheet").addEventListener("click", e => { const b = e.target.closest("button[data-v]"); if (b) saveCustom({ htmlSheet: b.dataset.v }); });
$("darkStyle").addEventListener("click", e => { const b = e.target.closest("button[data-v]"); if (b) saveCustom({ darkStyle: b.dataset.v }); });
$("dateRecent").addEventListener("click", e => { const b = e.target.closest("button[data-v]"); if (b) saveCustom({ dateRecent: b.dataset.v }); });
$("dateFull").addEventListener("click", e => { const b = e.target.closest("button[data-v]"); if (b) saveCustom({ dateFull: b.dataset.v }); });
$("clock").addEventListener("click", e => { const b = e.target.closest("button[data-v]"); if (b) saveCustom({ clock: b.dataset.v }); });
$("cBorder").addEventListener("change", () => saveCustom({ border: $("cBorder").checked }));
for (const [id, key] of RANGES) {
  $(id).addEventListener("input", () => { $(id + "Out").textContent = $(id).value + "px"; renderPreview(); });
  $(id).addEventListener("change", () => saveCustom({ [key]: Number($(id).value) }));
}
$("cReset").addEventListener("click", async () => { settings.custom = {}; settings.cardSpacing = 12; await saveSettings(); renderSettings(); say("styles reset"); });

/* Accent: 5 presets, your own colour (6th swatch) and an exact hex field; all three stay in sync.
   The page itself uses the accent too. */
const swatches = $("accent"), pick = $("accentPick"), hex = $("accentHex");
function lum(h) { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }
function showAccent(c, from) {
  if (!/^#[0-9a-f]{6}$/i.test(c)) { hex.classList.add("bad"); return false; }
  hex.classList.remove("bad");
  document.documentElement.style.setProperty("--accent", c);
  $("hexDot").style.background = c;
  if (from !== "hex") hex.value = c;
  if (from !== "pick") pick.value = c;
  const preset = [...swatches.querySelectorAll("button[data-c]")].find(b => b.dataset.c.toLowerCase() === c.toLowerCase());
  for (const b of swatches.querySelectorAll("button[data-c]")) b.setAttribute("aria-pressed", String(b === preset));
  const own = swatches.querySelector(".custom-sw");
  own.classList.toggle("on", !preset); own.style.setProperty("--c", preset ? "" : c);
  const ratio = 1.05 / (lum(c) + 0.05);   // white text on the accent (buttons)
  const note = $("contrastNote");
  note.textContent = ratio < 3 ? `low contrast: white text on this colour is hard to read (${ratio.toFixed(1)}:1)` : "hex code, e.g. #0a7aff";
  note.classList.toggle("warn", ratio < 3);
  return true;
}
function chooseAccent(c, from) {
  if (!showAccent(c, from)) return;
  clearTimeout(chooseAccent.t);
  chooseAccent.t = setTimeout(() => saveCustom({ accent: c.toLowerCase() === DEFAULT_ACCENT ? "" : c.toLowerCase() }), from === "pick" || from === "hex" ? 400 : 0);
}
swatches.addEventListener("click", e => { const b = e.target.closest("button[data-c]"); if (b) chooseAccent(b.dataset.c, "preset"); });
pick.addEventListener("input", () => chooseAccent(pick.value, "pick"));
hex.addEventListener("input", () => { let v = hex.value.trim(); if (v && v[0] !== "#") v = "#" + v; chooseAccent(v, "hex"); });

/* ---- Betterbird display prefs (same prefs as its View menu) ---- */
let bbPrefs = {};
const DENSITY = ["compact", "normal", "touch"], LAYOUTS = ["classic", "wide", "vertical", "wide thread", "stacked", "horizontal"];
async function loadDisplayPrefs() {
  try { bbPrefs = await browser.minimalCards.getDisplayPrefs(); } catch (e) { bbPrefs = {}; say("display settings not available yet: restart Betterbird once", 6000); }
  $("convClash").hidden = !bbPrefs.__otherConversations;
  renderDisplay();
}
function renderDisplay() {
  for (const seg of document.querySelectorAll("[data-bb]")) setSeg(seg, bbPrefs[seg.dataset.bb]);
  // data-invert: the switch means the opposite of the pref ("Use system title bar" = drawInTitlebar off)
  for (const box of document.querySelectorAll("[data-bbool]")) box.checked = box.hasAttribute("data-invert") ? !bbPrefs[box.dataset.bbool] : !!bbPrefs[box.dataset.bbool];
  const fs = bbPrefs["mail.uifontsize"] || 0;
  $("fontsize").value = fs || 14;
  $("fontsizeOut").textContent = fs ? fs + "px" : "";
  $("fontNote").textContent = fs ? "your size" : "Betterbird's default (follows the system)";
  const view = bbPrefs["mail.threadpane.listview"] === 1 ? "table" : "cards";
  for (const el of document.querySelectorAll("[data-for]")) el.hidden = el.dataset.for !== view;
  renderPreview();
  if (typeof renderResets === "function") renderResets();
}
async function setDisplay(name, value) {
  if (value === "__default") value = bbPrefs.__defaults?.[name];
  bbPrefs[name] = value; renderDisplay();
  if (value === bbPrefs.__defaults?.[name]) { try { await browser.minimalCards.setDisplayPref(name, "__default"); } catch (e) {} return; }
  try { await browser.minimalCards.setDisplayPref(name, value); } catch (e) { say("could not change it: " + e.message, 5000); }
}
for (const seg of document.querySelectorAll("[data-bb]")) {
  seg.addEventListener("click", e => { const b = e.target.closest("button[data-v]"); if (b) setDisplay(seg.dataset.bb, Number(b.dataset.v)); });
}
for (const box of document.querySelectorAll("[data-bbool]")) box.addEventListener("change", () => setDisplay(box.dataset.bbool, box.hasAttribute("data-invert") ? !box.checked : box.checked));
$("fontsize").addEventListener("input", () => { $("fontsizeOut").textContent = $("fontsize").value + "px"; });
$("fontsize").addEventListener("change", () => setDisplay("mail.uifontsize", Number($("fontsize").value)));
$("fontDefault").addEventListener("click", e => { e.preventDefault(); setDisplay("mail.uifontsize", 0); });

/* Live preview: follows the sliders before they are saved */
function renderPreview() {
  const c = customNow(), root = document.documentElement.style;
  const val = (id, key) => ($(id) ? Number($(id).value) : c[key]);
  root.setProperty("--card-gap", val("cGap", "gap") + "px");
  root.setProperty("--card-radius", val("cRadius", "radius") + "px");
  root.setProperty("--avatar", val("cAvatar", "avatarSize") + "px");
  const density = bbPrefs["mail.uidensity"] ?? 1;
  root.setProperty("--card-pad", (Number($("cardSpacing").value || 12) / 2 + [2, 4, 8][density]) + "px");
  const table = bbPrefs["mail.threadpane.listview"] === 1;
  $("prev").parentElement.hidden = table;
  $("tprev").hidden = !table;
  $("prev").classList.toggle("flat", c.cards === "flat");
  for (const card of document.querySelectorAll("#prev .card")) {
    card.style.borderColor = c.border === false ? "transparent" : "";
    card.classList.toggle("three", bbPrefs["mail.threadpane.cardsview.rowcount"] === 3);
  }
  const tp = $("tprev");
  tp.classList.toggle("multi", !!bbPrefs["mail.pane_config.multiline_all"]);
  tp.classList.toggle("full", !!bbPrefs["mail.threadpane.full_row_color"]);
  tp.style.setProperty("--row-h", [28, 34, 44][density] + "px");
  const fs = bbPrefs["mail.uifontsize"] || 14;
  for (const pane of document.querySelectorAll(".preview .pane")) pane.style.fontSize = fs + "px";
  const rows = bbPrefs["mail.threadpane.cardsview.rowcount"] || 2;
  $("prevnote").textContent = `Preview: ${table ? (tp.classList.contains("multi") ? "multi-line table" : "table") : rows + "-line cards"}, ${DENSITY[density] || "normal"} density, ${LAYOUTS[bbPrefs["mail.pane_config.dynamic"] ?? 2]} layout.`;
  renderReaderPreview();
}

/* Reader sample: the dates as the reader shows them, and the HTML mail as the dark reader shows it */
async function renderReaderPreview() {
  const c = customNow();
  const opts = { recent: c.dateRecent, full: c.dateFull, clock: c.clock };
  const today = new Date(); today.setHours(8, 30, 0, 0);
  const yesterday = new Date(today.getTime() - 86400000); yesterday.setHours(17, 35, 0, 0);
  let d1 = { short: "Yesterday, 17:35", full: "" }, d2 = { short: "Today, 08:30", full: "" };
  try { [d1, d2] = await Promise.all([yesterday, today].map(d => browser.conversations.bbmFormatDate(d.getTime(), opts))); } catch (e) {}
  $("rDate1").textContent = d1.short; $("rDate1").title = d1.full;
  $("rDate2").textContent = d2.short; $("rDate2").title = d2.full;
  $("rMail").className = "r-mail " + c.darkStyle;
  $("rnote").textContent = `Reader: dark mode with ${c.darkStyle === "smart" ? "smart colours" : "invert"}` + (d2.full ? `; hover shows "${d2.full}".` : ".");
}

/* ---- Reset buttons: a small ↺ next to each Customize setting that differs from its default ---- */
const RESETS = [
  // [element the button goes after, is it the default?, reset]
  ...[...document.querySelectorAll("[data-bb]")].map(seg => [seg, () => bbPrefs[seg.dataset.bb] === bbPrefs.__defaults?.[seg.dataset.bb], () => setDisplay(seg.dataset.bb, "__default")]),
  ...[...document.querySelectorAll("[data-bbool]")].map(box => [box.closest(".sw"), () => bbPrefs[box.dataset.bbool] === bbPrefs.__defaults?.[box.dataset.bbool], () => setDisplay(box.dataset.bbool, "__default")]),
  [$("fontDefault"), () => !bbPrefs["mail.uifontsize"], () => setDisplay("mail.uifontsize", 0)],
  [$("cardStyle"), () => customNow().cards === CUSTOM_DEFAULTS.cards, () => saveCustom({ cards: CUSTOM_DEFAULTS.cards })],
  [$("htmlSheet"), () => customNow().htmlSheet === CUSTOM_DEFAULTS.htmlSheet, () => saveCustom({ htmlSheet: CUSTOM_DEFAULTS.htmlSheet })],
  [$("darkStyle"), () => customNow().darkStyle === CUSTOM_DEFAULTS.darkStyle, () => saveCustom({ darkStyle: CUSTOM_DEFAULTS.darkStyle })],
  [$("dateRecent"), () => customNow().dateRecent === CUSTOM_DEFAULTS.dateRecent, () => saveCustom({ dateRecent: CUSTOM_DEFAULTS.dateRecent })],
  [$("dateFull"), () => customNow().dateFull === CUSTOM_DEFAULTS.dateFull, () => saveCustom({ dateFull: CUSTOM_DEFAULTS.dateFull })],
  [$("clock"), () => customNow().clock === CUSTOM_DEFAULTS.clock, () => saveCustom({ clock: CUSTOM_DEFAULTS.clock })],
  [$("cBorder").closest(".sw"), () => customNow().border === CUSTOM_DEFAULTS.border, () => saveCustom({ border: CUSTOM_DEFAULTS.border })],
  ...RANGES.map(([id, key]) => [$(id + "Out"), () => customNow()[key] === CUSTOM_DEFAULTS[key], () => saveCustom({ [key]: CUSTOM_DEFAULTS[key] })]),
  [$("cardSpacingOut"), () => (settings.cardSpacing ?? 12) === 12, async () => { settings.cardSpacing = 12; await saveSettings(); renderSettings(); }],
  [$("accentHex").closest(".hexbox"), () => !customNow().accent, () => saveCustom({ accent: "" })],
];
for (const [anchor, , reset] of RESETS) {
  const b = document.createElement("button");
  b.type = "button"; b.className = "reset"; b.title = "Back to the default"; b.textContent = "↺";
  b.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); reset(); });
  anchor.after(b);
  anchor._mcReset = b;
}
function renderResets() {
  try { for (const [anchor, isDefault] of RESETS) if (anchor._mcReset) anchor._mcReset.hidden = !!isDefault(); }
  catch (e) { /* page still starting up */ }
}
$("fontDefault").hidden = true;   // the ↺ next to it does the same

/* ---- Restart bubble: settings marked "restart", compared with their value when the page opened ---- */
const restartInputs = [...document.querySelectorAll("[data-restart]")];
let restartInitial = null;
function updateBubble() {
  if (!restartInitial) return;
  const changed = restartInputs.filter(i => i.checked !== restartInitial.get(i)).map(i => i.dataset.restart);
  $("bubbleWhat").textContent = changed.length ? `to apply: ${changed.join(", ")}` : "";
  $("bubble").classList.toggle("show", changed.length > 0);
}
$("later").addEventListener("click", () => $("bubble").classList.remove("show"));
$("restartNow").addEventListener("click", restartNow);

/* ---- Tags (Betterbird's own tags, through the messages.tags API) ---- */
let tags = [];
async function loadTags() {
  try { tags = (await browser.messages.tags.list()).sort((a, b) => (a.ordinal || "").localeCompare(b.ordinal || "") || a.key.localeCompare(b.key)); }
  catch (e) { tags = []; say("tags not available: " + e.message, 5000); }
  renderTags();
}
async function saveOrder() {
  // ordinals "a00", "a01", … keep this order everywhere (and the keys 1–9 follow it)
  await Promise.all(tags.map((t, i) => browser.messages.tags.update(t.key, { ordinal: "a" + String(i).padStart(2, "0") })));
}
function renderTags() {
  const tl = $("taglist");
  tl.replaceChildren();
  tags.forEach((t, i) => {
    const li = document.createElement("li");
    li.draggable = true; li.dataset.i = i; li.style.setProperty("--c", t.color || "var(--fg-2)");
    const grip = Object.assign(document.createElement("span"), { className: "grip", title: "Drag to reorder", textContent: "⋮⋮" });
    const pickL = Object.assign(document.createElement("label"), { className: "custom-sw tagpick", title: "Colour" });
    pickL.style.setProperty("--c", t.color || "#888888");
    const color = Object.assign(document.createElement("input"), { type: "color", value: /^#[0-9a-f]{6}$/i.test(t.color || "") ? t.color : "#888888" });
    pickL.append(color, document.createElement("span"));
    const name = Object.assign(document.createElement("input"), { className: "tagname", value: t.tag, maxLength: 40 });
    name.setAttribute("aria-label", "Tag name");
    const key = Object.assign(document.createElement("kbd"), { className: "key", title: "Keyboard shortcut", textContent: i < 9 ? String(i + 1) : "" });
    const del = Object.assign(document.createElement("button"), { className: "del", type: "button", title: "Delete tag", textContent: "✕" });
    color.addEventListener("change", async () => { t.color = color.value; await browser.messages.tags.update(t.key, { color: t.color }); renderTags(); });
    name.addEventListener("change", async () => { const v = name.value.trim(); if (!v) { name.value = t.tag; return; } t.tag = v; await browser.messages.tags.update(t.key, { tag: v }); renderTags(); });
    del.addEventListener("click", async () => {
      if (!confirm(`Delete the tag "${t.tag}"? Mails keep their other tags.`)) return;
      await browser.messages.tags.delete(t.key); tags.splice(i, 1); renderTags(); say("tag deleted");
    });
    li.addEventListener("dragstart", () => li.classList.add("drag"));
    li.addEventListener("dragend", () => li.classList.remove("drag"));
    li.addEventListener("dragover", e => { e.preventDefault(); li.classList.add("over"); });
    li.addEventListener("dragleave", () => li.classList.remove("over"));
    li.addEventListener("drop", async e => {
      e.preventDefault(); li.classList.remove("over");
      const from = Number(tl.querySelector(".drag")?.dataset.i);
      if (!Number.isFinite(from) || from === i) return;
      const [moved] = tags.splice(from, 1); tags.splice(i, 0, moved);
      renderTags(); await saveOrder(); say("order saved");
    });
    li.append(grip, pickL, name, key, del);
    tl.append(li);
  });
  $("prevChips").replaceChildren(...tags.slice(0, 2).map(t => { const c = document.createElement("span"); c.className = "chip"; c.style.setProperty("--c", t.color); c.textContent = t.tag; return c; }));
  const labels = $("prevLabels");
  labels.replaceChildren(Object.assign(document.createElement("div"), { className: "lh", textContent: "Tags" }));
  for (const t of tags) { const lb = document.createElement("div"); lb.className = "lb"; lb.style.setProperty("--c", t.color); lb.append(document.createElement("i"), t.tag); labels.append(lb); }
  $("tagCount").textContent = tags.length || "";
}
async function addTag() {
  const n = $("newName").value.trim(); if (!n) return;
  if (tags.some(t => t.tag.toLowerCase() === n.toLowerCase())) { say("that tag exists already"); return; }
  const base = n.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "tag";
  let key = base, k = 2;
  while (tags.some(t => t.key === key)) key = base + "_" + k++;
  try {
    await browser.messages.tags.create(key, n, $("newColor").value);
    $("newName").value = "";
    await loadTags(); await saveOrder(); say("tag added");
  } catch (e) { say("could not add the tag: " + e.message, 5000); }
}
$("addTag").addEventListener("click", addTag);
$("newName").addEventListener("keydown", e => { if (e.key === "Enter") addTag(); });

/* ---- Contacts & sync: address books ---- */
async function loadBooks() {
  let books = [];
  try { books = await browser.addressBooks.list(false); } catch (e) {}
  const sel = $("contactsBook");
  sel.replaceChildren();
  for (const b of books.filter(b => !b.readOnly && !b.remote)) sel.append(new Option(b.name, b.name));
  const want = settings.contactsBook || "Contacts";
  if (![...sel.options].some(o => o.value === want)) sel.append(new Option(want + " (not found)", want));
  sel.value = want;
  const rc = books.find(b => b.name === "Remote content");
  let n = 0;
  if (rc) { try { n = (await browser.addressBooks.get(rc.id, true)).contacts?.length || 0; } catch (e) {} }
  $("rcNote").textContent = rc ? `book "Remote content", ${n} sender${n === 1 ? "" : "s"}` : "no address book named “Remote content”";
  $("rcChip").textContent = rc ? "Synced" : "Off";
  $("rcChip").style.setProperty("--c", rc ? "#30d158" : "var(--fg-3)");
}

/* ---- page theme: light or dark like Betterbird ---- */
const dark = matchMedia("(prefers-color-scheme: dark)");
const applyTheme = () => { document.documentElement.dataset.theme = dark.matches ? "dark" : "light"; };
dark.addEventListener("change", applyTheme);
applyTheme();

(async () => {
  await ready;
  await loadDisplayPrefs();
  await loadTags();
  await loadBooks();
  renderSettings();
  restartInitial = new Map(restartInputs.map(i => [i, i.checked]));
  $("mbCount").textContent = mailboxes.length || "";
})();
