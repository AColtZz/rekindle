// The real work happens in the experiment API; this side owns the storage.
// browser.storage.local keys:
//   avatars  { "<email>": { name, initials, hue, image } }      image = data URL, 512x512 WebP
//   domains  { "<domain>": { initials, hue, icon } }            user pins; merged over domains.json
//   icons    { "<domain>": { data, t } }                        fetched service icons (data "" = miss)
//   settings { favicons: bool, iconService: "duckduckgo"|"google" }
//   muted    { servers: [serverKey], folders: [folderURI] }     no new-mail alert / sound for these
//   pinned   { "<folderURI>": [ { id, subject, author, date } ] } messages pinned above the list
//   layout   { chat, calendar, tasks, spaces, statusbar, localfolders }  true = hidden
//   noicons  { servers: [serverKey], folders: [folderURI], names: { key: label } }  no icon lookups there

//   spam     { folders: [folderURI] }   extra folders treated as Junk (no lookups, no jump after delete)

//   ignored  [domain]                   never looked up, show initials
//   hidden   { servers: [serverKey], folders: [folderURI] }  not shown in the folder pane

const KEYS = ["avatars", "domains", "icons", "settings", "muted", "pinned", "layout", "noicons", "spam", "ignored", "hidden"];

async function push() {
  const data = await browser.storage.local.get(KEYS);
  for (const k of KEYS) data[k] ||= {};
  await browser.minimalCards.setData(data);
}

let pushTimer;
browser.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !KEYS.some(k => k in changes)) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(push, 100);
});

// Right-click on an avatar opens the editor with that sender pre-filled.
// The app-menu entry fires it with an empty address: just open the page.
async function openSettings(email, name) {
  const url = browser.runtime.getURL("options.html") +
    (email ? "?email=" + encodeURIComponent(email) + "&name=" + encodeURIComponent(name) : "");
  try {
    const [tab] = await browser.tabs.query({ url: browser.runtime.getURL("options.html") + "*" });
    if (tab) { await browser.tabs.update(tab.id, { url, active: true }); return; }
  } catch (e) {}
  await browser.tabs.create({ url });
}
browser.minimalCards.onEditRequested.addListener(openSettings);
// Toolbar button (Customize toolbar: "Rekindle"): opens the settings page
browser.browserAction.onClicked.addListener(() => openSettings());

// Mute / pin state is edited from the mail window and saved here.
browser.minimalCards.onSave.addListener(async (key, value) => {
  if (key === "icons") { iconsCache = value; clearTimeout(iconTimer); iconTimer = null; }
  if (KEYS.includes(key)) await browser.storage.local.set({ [key]: value });
});

// Service icons: the experiment asks for a domain, this side fetches it (host permissions
// are in the manifest; chrome windows of the mail UI are not allowed to load remote content)
// and stores the result, a data URL or "" for a miss. Writes are batched so parallel
// lookups never overwrite each other.
const ICON_MAX = 300 * 1024;
let iconsCache = null, iconTimer, inFlight = new Set();

async function iconsLoaded() {
  if (!iconsCache) ({ icons: iconsCache = {} } = await browser.storage.local.get("icons"));
  return iconsCache;
}

function storeIcon(domain, data, url, from) {
  iconsCache[domain] = { data, t: Date.now(), url, from };
  clearTimeout(iconTimer);
  iconTimer = setTimeout(() => { iconTimer = null; browser.storage.local.set({ icons: iconsCache }); }, 250);
}

async function toDataURL(blob) {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result);
    fr.onerror = () => rej(fr.error);
    fr.readAsDataURL(blob);
  });
}

async function fetchImage(url) {
  try {
    const res = await fetch(url, { redirect: "follow", credentials: "omit" });
    const type = res.headers.get("content-type") || "";
    const blob = res.ok ? await res.blob() : null;
    if (blob && type.startsWith("image/") && blob.size >= 100 && blob.size <= ICON_MAX) return await toDataURL(blob);
  } catch (e) {
    console.warn("[rekindle] icon fetch failed", url, e);
  }
  return "";
}

// Google answers unknown domains with a grey globe instead of an error; fetch that
// placeholder once and treat anything identical to it as a miss.
const placeholders = new Map();
async function isPlaceholder(url, data) {
  const m = url.match(/^https:\/\/www\.google\.com\/s2\/favicons\?.*sz=(\d+)/);
  if (!m) return false;
  const key = "google" + m[1];
  if (!placeholders.has(key)) placeholders.set(key, await fetchImage(`https://www.google.com/s2/favicons?domain=nonexistent-${Date.now()}.invalid&sz=${m[1]}`));
  return !!placeholders.get(key) && placeholders.get(key) === data;
}

// The icon services are an optional permission, granted when favicons are switched on in the settings
const ICON_ORIGINS = ["https://icons.duckduckgo.com/*", "https://www.google.com/*", "https://*.gstatic.com/*"];

browser.minimalCards.onIconNeeded.addListener(async (domain, url, fallbacks = []) => {
  if (inFlight.has(domain)) return;
  // not allowed (yet): no lookup and no miss recorded, so it is tried again once permission is given
  if (!(await browser.permissions.contains({ origins: ICON_ORIGINS }).catch(() => false))) return;
  inFlight.add(domain);
  await iconsLoaded();
  let data = "", from = "";
  for (const candidate of [url, ...fallbacks]) {
    data = await fetchImage(candidate);
    if (data && await isPlaceholder(candidate, data)) data = "";
    if (data) { from = candidate; break; }
  }
  inFlight.delete(domain);
  storeIcon(domain, data, url, from);
});

browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.icons && !iconTimer) iconsCache = changes.icons.newValue || {};
});

async function init() {
  const stored = await browser.storage.local.get(KEYS);
  const defaults = await browser.minimalCards.getDefaults();
  const patch = {};
  // First run: settings from prefs (so an installer can switch favicons on), data from the seed file
  if (!stored.settings) patch.settings = { favicons: !!defaults.favicons, iconService: defaults.iconService || "duckduckgo" };
  if (!stored.layout) patch.layout = defaults.layout || {};
  if (!stored.noicons) patch.noicons = defaults.noicons || { servers: [], folders: [], names: {} };
  if (!stored.hidden) patch.hidden = defaults.hidden || { servers: [], folders: [] };
  if (defaults.seed && !stored.avatars && !stored.domains) {
    if (defaults.seed.avatars) patch.avatars = defaults.seed.avatars;
    if (defaults.seed.domains) patch.domains = defaults.seed.domains;
    if (defaults.seed.icons && !stored.icons) patch.icons = defaults.seed.icons;
    if (defaults.seed.settings && !stored.settings) patch.settings = { ...patch.settings, ...defaults.seed.settings };
  }
  // Demo profile only (the seed file is set by scripts/demo.sh): seeded settings fill keys that are still missing
  if (defaults.seed?.settings && stored.settings) {
    const missing = Object.entries(defaults.seed.settings).filter(([k]) => !(k in stored.settings));
    if (missing.length) patch.settings = { ...stored.settings, ...Object.fromEntries(missing) };
  }
  if (Object.keys(patch).length) await browser.storage.local.set(patch);
  if (defaults.enabled === false) return;   // switched off with scripts/toggle.sh: stay idle
  await browser.minimalCards.start();
  await push();
}
init();
