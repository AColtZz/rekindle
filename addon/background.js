// The real work happens in the experiment API; this side owns the storage.
// browser.storage.local keys:
//   avatars  { "<email>": { name, initials, hue, image } }      image = data URL, 512x512 WebP
//   domains  { "<domain>": { initials, hue, icon } }            user pins; merged over domains.json
//   icons    { "<domain>": { data, t } }                        fetched service icons (data "" = miss)
//   settings { favicons: bool, iconService: "duckduckgo"|"google" }

const KEYS = ["avatars", "domains", "icons", "settings"];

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
browser.minimalCards.onEditRequested.addListener(async (email, name) => {
  const url = browser.runtime.getURL("options.html") +
    "?email=" + encodeURIComponent(email) + "&name=" + encodeURIComponent(name);
  try {
    const [tab] = await browser.tabs.query({ url: browser.runtime.getURL("options.html") + "*" });
    if (tab) { await browser.tabs.update(tab.id, { url, active: true }); return; }
  } catch (e) {}
  await browser.tabs.create({ url });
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

function storeIcon(domain, data, url) {
  iconsCache[domain] = { data, t: Date.now(), url };
  clearTimeout(iconTimer);
  iconTimer = setTimeout(() => browser.storage.local.set({ icons: iconsCache }), 250);
}

async function toDataURL(blob) {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result);
    fr.onerror = () => rej(fr.error);
    fr.readAsDataURL(blob);
  });
}

browser.minimalCards.onIconNeeded.addListener(async (domain, url) => {
  if (inFlight.has(domain)) return;
  inFlight.add(domain);
  await iconsLoaded();
  let data = "";
  try {
    const res = await fetch(url, { redirect: "follow", credentials: "omit" });
    const type = res.headers.get("content-type") || "";
    const blob = res.ok ? await res.blob() : null;
    if (blob && type.startsWith("image/") && blob.size >= 100 && blob.size <= ICON_MAX) data = await toDataURL(blob);
  } catch (e) {
    console.warn("[minimal-cards] icon fetch failed", domain, e);
  }
  inFlight.delete(domain);
  storeIcon(domain, data, url);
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
  if (defaults.seed && !stored.avatars && !stored.domains) {
    if (defaults.seed.avatars) patch.avatars = defaults.seed.avatars;
    if (defaults.seed.domains) patch.domains = defaults.seed.domains;
    if (defaults.seed.icons && !stored.icons) patch.icons = defaults.seed.icons;
    if (defaults.seed.settings && !stored.settings) patch.settings = { ...patch.settings, ...defaults.seed.settings };
  }
  if (Object.keys(patch).length) await browser.storage.local.set(patch);
  await browser.minimalCards.start();
  await push();
}
init();
