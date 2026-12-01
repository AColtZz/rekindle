// Mockup chrome: page links, light/dark switch and live sliders for the CSS variables.
// Each page lists its sliders in <body data-sliders="card-gap:0:20:6,card-pad:0:20:10,...">.
const PAGES = [["card.html", "Card"], ["list.html", "List"], ["reader-view.html", "Reader"], ["settings-page.html", "Settings page"]];
const bar = document.createElement("div");
bar.className = "mock-bar";
const here = location.pathname.split("/").pop();
bar.innerHTML = `<strong>Mockups</strong><nav>${PAGES.map(([f, t]) =>
  `<a href="${f}"${f === here ? ' aria-current="page"' : ""}>${t}</a>`).join("")}</nav><span class="spacer"></span>`;
const labels = { "card-gap": "Gap", "card-pad": "Padding", "card-radius": "Radius", "avatar": "Avatar", "reader-gap": "Reader gap" };
for (const spec of (document.body.dataset.sliders || "").split(",").filter(Boolean)) {
  const [name, min, max, val] = spec.split(":");
  const l = document.createElement("label");
  l.innerHTML = `${labels[name] || name} <input type="range" min="${min}" max="${max}" value="${val}"><output>${val}px</output>`;
  const input = l.querySelector("input"), out = l.querySelector("output");
  input.addEventListener("input", () => {
    document.documentElement.style.setProperty("--" + name, input.value + "px");
    out.textContent = input.value + "px";
  });
  document.documentElement.style.setProperty("--" + name, val + "px");
  bar.append(l);
}
const seg = document.createElement("span");
seg.className = "seg";
seg.innerHTML = `<button data-t="dark">Dark</button><button data-t="light">Light</button>`;
const setTheme = t => {
  document.documentElement.dataset.theme = t;
  for (const b of seg.children) b.setAttribute("aria-pressed", String(b.dataset.t === t));
  try { localStorage.setItem("mock-theme", t); } catch (e) {}
};
seg.addEventListener("click", e => e.target.dataset.t && setTheme(e.target.dataset.t));
let saved = "dark";
try { saved = localStorage.getItem("mock-theme") || "dark"; } catch (e) {}
setTheme(saved);
bar.append(seg);
document.body.prepend(bar);
