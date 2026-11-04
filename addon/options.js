/* Avatar editor. Storage: browser.storage.local.avatars = { email: { name, initials, hue, image } } */

const SIZE = 512;                 // stored picture is SIZE x SIZE
const MAX_STORED = 512 * 1024;    // bytes, after resize/encode
const MAX_UPLOAD = 10 * 1024 * 1024;

const $ = id => document.getElementById(id);
const list = $("list"), status = $("status");
let avatars = {};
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

function paint(el, entry, fallbackText) {
  if (entry.image) {
    el.dataset.img = "1";
    el.style.backgroundImage = `url("${entry.image}")`;
    el.textContent = "";
  } else {
    delete el.dataset.img;
    el.style.backgroundImage = "";
    el.textContent = (entry.initials || "").trim() || derivedInitials(fallbackText);
  }
  el.style.setProperty("--hue", String(Number.isFinite(entry.hue) ? entry.hue : 210));
}

async function save() {
  await browser.storage.local.set({ avatars });
}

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

/* ---- list ---- */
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
    const pic = document.createElement("button");
    pic.className = "ghost"; pic.type = "button"; pic.textContent = entry.image ? "Replace picture" : "Picture…";
    pic.addEventListener("click", async () => {
      const f = await pickFile($("file"));
      if (!f) return;
      try { entry.image = await encodePicture(f); await save(); render(); say("picture saved"); }
      catch (e) { say("could not use that picture: " + e.message, 6000); }
    });
    buttons.append(pic);
    if (entry.image) {
      const clear = document.createElement("button");
      clear.className = "ghost"; clear.type = "button"; clear.textContent = "Use letters";
      clear.addEventListener("click", async () => { delete entry.image; await save(); render(); });
      buttons.append(clear);
    }
    const del = document.createElement("button");
    del.className = "danger"; del.type = "button"; del.textContent = "Remove";
    del.addEventListener("click", async () => { delete avatars[email]; await save(); render(); });
    buttons.append(del);

    li.append(av, who, letters, hueIn, buttons);
    list.append(li);
  }
}

/* ---- add form ---- */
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
  refreshAddPreview();
  render();
  say("saved " + email);
});

/* ---- export / import ---- */
$("export").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify({ avatars }, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "betterbird-minimal-avatars.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

$("import").addEventListener("click", async () => {
  const f = await pickFile($("fileJson"));
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    const incoming = data.avatars || data;
    let n = 0;
    for (const [k, v] of Object.entries(incoming)) {
      if (!k.includes("@") || !v || typeof v !== "object") continue;
      avatars[k.toLowerCase()] = { name: v.name || "", initials: v.initials || undefined, hue: Number.isFinite(v.hue) ? v.hue : undefined, image: typeof v.image === "string" && v.image.startsWith("data:image/") ? v.image : undefined };
      n++;
    }
    await save(); render(); say(`imported ${n} avatars`);
  } catch (e) { say("import failed: " + e.message, 6000); }
});

/* ---- init ---- */
(async () => {
  ({ avatars = {} } = await browser.storage.local.get("avatars"));
  render();
  const q = new URLSearchParams(location.search);
  const email = (q.get("email") || "").toLowerCase();
  if (email) {
    $("addEmail").value = email;
    $("addName").value = avatars[email]?.name || q.get("name") || "";
    $("addInitials").value = avatars[email]?.initials || "";
    if (Number.isFinite(avatars[email]?.hue)) $("addHue").value = avatars[email].hue;
    $("addSave").textContent = avatars[email] ? "Update" : "Add";
    $("addInitials").focus();
  }
  refreshAddPreview();
})();
