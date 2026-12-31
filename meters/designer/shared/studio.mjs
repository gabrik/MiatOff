// SPDX-License-Identifier: GPL-3.0-or-later
// Meters runs in the studio page. Home and Components use separate same-origin frames.
const $ = (id) => document.getElementById(id),
  homeFrame = $("home-studio"),
  componentFrame = $("components-studio"),
  tabs = [$("mode-meters"), $("mode-home"), $("mode-components")],
  homeActions = document.querySelector(".home-actions");
let meters, home, components, active, metersCaption;
const params = new URLSearchParams(location.search);
const hosted = params.get("online") === "1" || params.get("storage") === "server";
if (hosted) document.body.dataset.online = "true";
if (hosted) {
  // Home storage and the desktop bridge are not part of the hosted milestone.
  for (const id of ["mode-home", "send-builder", "send-builder-phone"])
    $(id).hidden = true;
  $("collection-caption").textContent = "Saved in this browser · simulated data";
  for (const id of ["layout-download", "layout-share", "layout-import-guide", "layout-help"])
    $(id).hidden = false;
}
function showError(text) {
  $("notice").hidden = false;
  $("status").textContent = text;
}
// Meters wires this too once it has loaded; Home mode may run without Meters.
$("dismiss-notice").addEventListener("click", () => {
  $("notice").hidden = true;
});
function setTabs(mode, busy = false) {
  for (const tab of tabs) {
    tab.setAttribute("aria-pressed", String(tab.dataset.mode === mode));
    tab.disabled = busy;
  }
}
// The Home designer's state, shown by the shared header.
function homeChrome(state) {
  $("home-undo").disabled = !state.undo;
  $("home-redo").disabled = !state.redo;
  $("home-try").textContent = state.trying ? "Back to design" : "Preview";
  $("home-try").setAttribute("aria-pressed", String(state.trying));
  $("home-save-status").textContent = state.saveStatus || "";
}
for (const [id, action] of [
  ["home-undo", "undo"],
  ["home-redo", "redo"],
  ["home-try", "try"],
  ["home-send", "send"],
  ["home-export", "export"],
])
  $(id).onclick = () => home?.act(action);
async function loadFrame(frame, url, global, label) {
  await new Promise((resolve, reject) => {
    // An iframe reports no load errors, so a page that never arrives must time out.
    const done = () => { clearTimeout(timeout); resolve(); };
    const timeout = setTimeout(() => {
      frame.removeEventListener("load", done);
      reject(Error(`${label} did not load`));
    }, 20000);
    frame.addEventListener("load", done, { once: true });
    frame.src = url.href;
  });
  const designer = frame.contentWindow[global];
  if (!designer) throw Error(`${label} did not start`);
  await designer.ready;
  return designer;
}
async function loadHome() {
  const url = new URL("../home/index.html", import.meta.url);
  url.search = location.search;
  const designer = await loadFrame(homeFrame, url, "HomeDesigner", "Mazda Home");
  designer.onChrome(homeChrome);
  return designer;
}
function loadComponents() {
  const url = new URL("../components/index.html", import.meta.url);
  return loadFrame(componentFrame, url, "MiatOffComponentDesigner", "Component Designer");
}
// Both frames fill the window below the header, whose height depends on the window width.
function placeFrames() {
  const top = Math.round(document.querySelector(".studio-header").getBoundingClientRect().bottom);
  document.body.style.setProperty("--studio-frame-top", `${top}px`);
}
new ResizeObserver(placeFrames).observe(document.querySelector(".studio-header"));
function show(mode) {
  document.body.dataset.designerMode = mode;
  homeFrame.hidden = mode !== "home";
  componentFrame.hidden = mode !== "components";
  homeActions.hidden = mode !== "home";
  placeFrames();
}
async function switchMode(mode) {
  if (mode === active) return;
  setTabs(active ?? mode, true);
  const previous = active;
  try {
    if (active === "meters") {
      metersCaption = $("collection-caption").textContent;
      await meters.setDesignerActive(false);
    }
    if (active === "home") await home.setActive(false);
    if (active === "components") components.setActive(false);
    if (mode === "meters") {
      meters ??= await import("../v3/app.mjs");
      show("meters");
      await meters.setDesignerActive(true);
    } else if (mode === "home") {
      home ??= await loadHome();
      show("home");
      await home.setActive(true);
    } else {
      components ??= await loadComponents();
      show("components");
      components.setActive(true);
    }
    active = mode;
    $("collection-caption").textContent = {
      home: "Home screen · PC preview",
      components: "Browser library · simulated data",
      meters: metersCaption ?? (hosted ? "Saved in this browser · simulated data" : "Custom pages"),
    }[mode];
    document.title = document.querySelector(".brand strong").textContent = {
      meters: "MiatOff Meters Designer", home: "MiatOff Home Designer", components: "MiatOff Component Designer",
    }[mode];
    const url = new URL(location.href);
    url.searchParams.set("mode", mode);
    history.replaceState(null, "", url);
  } catch (e) {
    // Put the previous mode back on screen and running, so nothing is left paused behind the wrong tab.
    if (previous) {
      show(previous);
      try {
        if (previous === "meters") await meters.setDesignerActive(true);
        else if (previous === "home") await home.setActive(true);
        else components.setActive(true);
      } catch {}
    }
    showError("Could not switch designer: " + e.message);
    setTabs(previous ?? "meters");
    // Opening straight into a frame failed: fall back to Meters rather than an empty page.
    if (!previous && mode !== "meters") return switchMode("meters");
    return;
  }
  setTabs(active);
}
for (const tab of tabs) tab.onclick = () => switchMode(tab.dataset.mode);
// With the focus on the shared header (not in the Home frame), undo and redo still reach the Home menu.
addEventListener("keydown", (e) => {
  if (active !== "home" || !home || !(e.ctrlKey || e.metaKey)) return;
  if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  const k = e.key.toLowerCase();
  if (k === "z" || k === "y") {
    e.preventDefault();
    home.act(k === "y" || e.shiftKey ? "redo" : "undo");
  }
});
const requested = params.get("mode");
await switchMode(requested === "components" || (!hosted && requested === "home") ? requested : "meters");
