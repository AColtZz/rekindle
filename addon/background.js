// The real work happens in the experiment API; this side owns the storage.
// Avatar overrides live in browser.storage.local under "avatars":
//   { "<email, lower-case>": { name, initials, hue, image } }   (image = data URL, 512x512)

async function pushAvatars() {
  const { avatars = {} } = await browser.storage.local.get("avatars");
  await browser.minimalCards.setAvatars(avatars);
}

browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.avatars) pushAvatars();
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

browser.minimalCards.start().then(pushAvatars);
