// SPDX-License-Identifier: GPL-3.0-or-later
import { readFile } from "node:fs/promises";
import { test, expect } from "@playwright/test";
import { DESIGNER_URL } from "./config.mjs";

const editor = (page) => page.frameLocator("#components-studio");

async function nameComponent(frame, name) {
  const field = frame.getByLabel("Component name", { exact: true });
  await field.fill(name);
  await field.press("Tab");
}

test("Components preserves canvas edits while switching Studio modes", async ({
  page,
}) => {
  await page.goto(
    DESIGNER_URL + "?test=1&db=components-" + crypto.randomUUID(),
  );
  await page.waitForFunction(() => !!window.__studio);
  const before = await page.evaluate(() =>
    JSON.stringify(__studio.store.project),
  );
  const frame = editor(page),
    tab = page.locator("#mode-components");
  await expect(page.locator("#components-studio")).not.toHaveAttribute(
    "src",
    /./,
  );
  await tab.click();
  await expect(tab).toHaveAttribute("aria-pressed", "true");
  await expect(
    frame.getByRole("button", { name: "Save component" }),
  ).toBeVisible();
  await expect(frame.getByText(/use the desktop Designer to send/)).toBeVisible();
  await expect(page.locator("#send-builder")).toBeHidden();
  await nameComponent(frame, "Unfinished coolant gauge");
  await frame.getByRole("button", { name: "Run sweep" }).click();
  await page.locator("#mode-meters").click();
  await expect(page.locator("#components-studio")).toBeHidden();
  await expect(page.locator("#send-builder")).toBeVisible();
  expect(
    await page.evaluate(() => JSON.stringify(__studio.store.project)),
  ).toBe(before);
  await tab.click();
  await expect(frame.getByLabel("Component name", { exact: true })).toHaveValue(
    "Unfinished coolant gauge",
  );
  await expect(frame.getByRole("button", { name: "Run sweep" })).toBeVisible();
  await frame.getByRole("button", { name: "Save component" }).click();
  await page.reload();
  await expect(tab).toHaveAttribute("aria-pressed", "true");
  await frame
    .getByRole("button", { name: "Unfinished coolant gauge", exact: true })
    .click();
  await expect(frame.getByLabel("Component name", { exact: true })).toHaveValue(
    "Unfinished coolant gauge",
  );
});

test("the Components title and mode switch have separate space at every breakpoint", async ({
  page,
}) => {
  await page.goto(DESIGNER_URL + "?test=1&mode=components");
  await expect(page.locator("#mode-components")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  for (const width of [320, 390, 500, 768, 1366]) {
    await page.setViewportSize({ width, height: 840 });
    const layout = await page.evaluate(() => {
      const title = document.querySelector(".brand strong");
      const text = document.createRange();
      text.selectNodeContents(title);
      const textBox = text.getBoundingClientRect();
      const tabs = document
        .querySelector(".mode-switch")
        .getBoundingClientRect();
      const brand = title.closest(".brand").getBoundingClientRect();
      return {
        textFits: textBox.right <= brand.right,
        gap: Math.max(tabs.left - textBox.right, tabs.top - brand.bottom),
        headerWidth: document.querySelector(".studio-header").scrollWidth,
        stacked: tabs.top >= brand.bottom,
      };
    });
    expect(layout.textFits).toBe(true);
    expect(layout.gap).toBeGreaterThanOrEqual(8);
    expect(layout.headerWidth).toBeLessThanOrEqual(width);
    expect(layout.stacked).toBe(width < 500);
  }
});

test("Components exports and imports library files without uploading", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const url = new URL(DESIGNER_URL);
  url.searchParams.set("mode", "components");
  const writes = [];
  page.on("request", (request) => {
    if (["POST", "PUT", "DELETE", "PATCH"].includes(request.method()))
      writes.push(request.url());
  });
  await page.goto(url.href);
  const frame = editor(page);
  await expect(
    frame.getByRole("button", { name: "Save component" }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await nameComponent(frame, "Portable instrument");
  await frame.getByRole("button", { name: "Save component" }).click();
  const downloaded = page.waitForEvent("download");
  await frame.getByRole("button", { name: "Export", exact: true }).click();
  const buffer = await readFile(await (await downloaded).path());
  const library = JSON.parse(buffer);
  expect(library.kind).toBe("MiatOffComponentPrototypeLibrary");
  await frame.locator("#library-file").setInputFiles({
    name: "components.json",
    mimeType: "application/json",
    buffer,
  });
  await expect(
    frame.getByRole("button", { name: "Portable instrument", exact: true }),
  ).toHaveCount(2);
  expect(writes).toEqual([]);
});

test("artboard fields fit four digits and retain keyboard editing on narrow screens", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(DESIGNER_URL + "?test=1&mode=components");
  const frame = editor(page);
  const width = frame.getByRole("spinbutton", { name: "Width", exact: true });
  const height = frame.getByRole("spinbutton", { name: "Height", exact: true });
  for (const field of [width, height]) {
    await field.fill("4096");
    await field.press("Tab");
    await expect(field).toHaveValue("4096");
    await expect(field).toHaveCSS("appearance", "textfield");
    expect(
      await field.evaluate((input) => {
        const style = getComputedStyle(input);
        const c = document.createElement("canvas").getContext("2d");
        c.font = `${style.fontSize} ${style.fontFamily}`;
        return (
          input.clientWidth -
          parseFloat(style.paddingLeft) -
          parseFloat(style.paddingRight) -
          c.measureText(input.value).width
        );
      }),
    ).toBeGreaterThan(0);
  }
  await height.press("ArrowDown");
  await height.press("Tab");
  await expect(height).toHaveValue("4095");
  await expect(frame.locator("#canvas > rect").first()).toHaveAttribute(
    "height",
    "4095",
  );
  expect(
    await frame.locator(".canvasbar").evaluate((bar) => bar.scrollWidth),
  ).toBeLessThanOrEqual(360);
});

test("sweeps and ticks can share a custom speed scale without capping the readout", async ({
  page,
}) => {
  await page.goto(DESIGNER_URL + "?test=1&mode=components");
  const frame = editor(page),
    labels = frame.locator("#canvas [data-tick-label]");
  async function bindSpeed(name) {
    await frame
      .locator("#layers .layer-name")
      .filter({ hasText: name })
      .click();
    await frame.getByLabel("Reading", { exact: true }).selectOption("speed");
  }
  async function setNumber(name, value) {
    const input = frame.getByLabel(name, { exact: true });
    await input.fill(String(value));
    await input.press("Tab");
  }
  await bindSpeed("Live sweep");
  await frame.getByLabel("Custom sweep range").check();
  await setNumber("Sweep minimum", 40);
  await setNumber("Sweep maximum", 240);
  await bindSpeed("Scale ticks");
  await expect(labels.last()).toHaveText("260");
  await frame.getByLabel("Custom tick range").check();
  await setNumber("Tick minimum", 40);
  await setNumber("Tick maximum", 240);
  await expect(labels.first()).toHaveText("40");
  await expect(labels.last()).toHaveText("240");
  await setNumber("Tick label size (px)", 22);
  await expect(labels.last()).toHaveAttribute("font-size", "22");
  await bindSpeed("RPM readout");
  const setSpeed = (value) =>
    frame.locator("#sim-value").evaluate((input, speed) => {
      input.value = speed;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }, value);
  const live = frame.locator("#canvas [data-sweep-opacity] path").last();
  await setSpeed(200);
  const partial = await live.getAttribute("d");
  await setSpeed(240);
  const full = await live.getAttribute("d");
  expect(partial).not.toBe(full);
  await setSpeed(260);
  await expect(live).toHaveAttribute("d", full);
  await expect(
    frame.locator("#canvas .layer-hit > text").filter({ hasText: /^260$/ }),
  ).toBeVisible();
  await frame.getByRole("button", { name: "Save component" }).click();
  await page.reload();
  await frame
    .getByRole("button", { name: "Touring RPM dial", exact: true })
    .click();
  await expect(labels.first()).toHaveText("40");
  await expect(labels.last()).toHaveText("240");
  await expect(labels.last()).toHaveAttribute("font-size", "22");
  await frame
    .locator("#layers .layer-name")
    .filter({ hasText: "Live sweep" })
    .click();
  await expect(frame.getByLabel("Sweep maximum")).toHaveValue("240");
});

test("tick labels have independent text sizes and save individual overrides", async ({
  page,
}) => {
  await page.goto(DESIGNER_URL + "?test=1&mode=components");
  const frame = editor(page);
  await frame
    .locator("#layers .layer-name")
    .filter({ hasText: "Scale ticks" })
    .click();
  const size = frame.getByLabel("Tick label size (px)", { exact: true });
  const labels = frame.locator("#canvas [data-tick-label]"),
    tick = frame.locator("#canvas [data-tick] line").first();
  const length = await tick.getAttribute("y2"),
    position = await labels.first().getAttribute("transform");
  async function setSize(value) {
    await size.fill(value);
    await size.press("Tab");
  }
  await setSize("23");
  await expect(labels.first()).toHaveAttribute("font-size", "23");
  await expect(labels.last()).toHaveAttribute("font-size", "23");
  await expect(labels.first()).toHaveAttribute("transform", position);
  await expect(tick).toHaveAttribute("y2", length);
  await labels.first().click();
  await expect(size).toHaveAttribute("placeholder", "23");
  await setSize("32");
  await expect(labels.first()).toHaveAttribute("font-size", "32");
  await expect(labels.last()).toHaveAttribute("font-size", "23");
  await setSize("");
  await expect(labels.first()).toHaveAttribute("font-size", "23");
  await setSize("27");
  await frame.getByRole("button", { name: "Save component" }).click();
  await page.reload();
  await frame
    .getByRole("button", { name: "Touring RPM dial", exact: true })
    .click();
  await expect(labels.first()).toHaveAttribute("font-size", "27");
  await expect(labels.last()).toHaveAttribute("font-size", "23");
});

test("imported components stay in Meters and render on the page; old builders cannot accept them", async ({
  page,
}) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.text().startsWith("Component preview failed"))
      errors.push(msg.text());
  });
  await page.goto(
    DESIGNER_URL +
      "?test=1&mode=components&db=library-route-" +
      crypto.randomUUID(),
  );
  const frame = editor(page);
  await nameComponent(frame, "Gauge for library route");
  await frame.getByRole("button", { name: "Save component" }).click();
  const downloaded = page.waitForEvent("download");
  await frame.getByRole("button", { name: "Export", exact: true }).click();
  const sample = await readFile(await (await downloaded).path());
  const fixture = process.env.MIATOFF_COMPONENT_LIBRARY_FIXTURE;
  const source = JSON.parse(fixture ? await readFile(fixture) : sample);
  const name = source.components[0].name;
  const file = (document) => ({
    name: "miatoff-prototype-library.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(document)),
  });
  await page.locator("#mode-meters").click();
  await page.waitForFunction(() => !!window.__studio);
  const imported = page.locator("#component-library-file");
  const project = () =>
    page.evaluate(() => JSON.stringify(__studio.store.project));
  const before = await project();
  await imported.setInputFiles(file(source));
  const catalog = page.locator("#widget-gallery [data-custom-component]");
  await expect(page.locator("#mode-meters")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator("#instrument-category")).toHaveValue(
    "Custom components",
  );
  await expect(catalog).toHaveCount(1 + source.components.length);
  expect(await project()).toBe(before);
  await imported.setInputFiles(file({ ...source, version: 99 }));
  await expect(page.locator("#status")).toContainText(
    "This component library version is not supported",
  );
  await expect(catalog).toHaveCount(1 + source.components.length);
  await page.evaluate(() =>
    __studio.command("Clear test page", () => {
      const p = __studio.store.project.themes
        .flatMap((t) => t.pages)
        .find((p) => p.id === __studio.store.view.pageId);
      p.widgets = [];
      p.groups = [];
      p.overlaps = [];
    }),
  );
  const thumb = catalog.getByRole("button", { name, exact: true }).last();
  await page.locator("#instruments-tab").click();
  const blank = await page
    .locator("#canvas")
    .evaluate((canvas) => canvas.toDataURL());
  await thumb.dragTo(page.locator("#canvas"));
  await expect(page.locator("#layers")).toContainText(name);
  await expect
    .poll(() =>
      page.locator("#canvas").evaluate((canvas) => canvas.toDataURL()),
    )
    .not.toBe(blank);
  const renderImage = (value) =>
    page.evaluate(
      async ({ source, value }) => {
        const { render } = await import("./v3/renderer.mjs");
        const { prepareComponentImages } = await import(
          "./v3/component-preview.mjs"
        );
        const project = __studio.store.project;
        const p = project.themes
          .flatMap((t) => t.pages)
          .find((p) => p.id === __studio.store.view.pageId);
        const binding = source.components[0].props.defaultReading;
        const state = {
          ...__studio.sim.state,
          [binding === "none" ? "rpm" : binding]: value,
        };
        const canvas = document.createElement("canvas");
        canvas.width = 800;
        canvas.height = 480;
        const ctx = canvas.getContext("2d");
        const theme = project.themes.find((t) => t.pages.includes(p));
        const images = await prepareComponentImages(p, state);
        render(ctx, theme, p, project.assets, state, {
          componentImages: images,
        });
        return { imageCount: images.size, data: canvas.toDataURL() };
      },
      { source, value },
    );
  const lower = await renderImage(45),
    higher = await renderImage(120);
  expect(lower.imageCount).toBe(1);
  expect(higher.data).not.toBe(lower.data);
  await page.locator("#undo").click();
  await expect(page.locator("#layers")).not.toContainText(name);
  await thumb.click();
  await page
    .getByRole("button", { name: "Add instrument", exact: true })
    .click();
  await expect(page.locator("#layers")).toContainText(name);
  const placed = await project();
  expect(
    JSON.parse(placed)
      .themes.flatMap((t) => t.pages)
      .flatMap((p) => p.widgets)
      .some((w) => w.type === "component-preview" && w.label === name),
  ).toBe(true);
  await page.evaluate(() => __studio.flush());
  const requests = [];
  await page.route("**/api/builder/session", (route) => route.fulfill({
    json: { service: "MiatOffDesigner", protocol: 2, testLibrary: true, token: "old-builder" },
  }));
  page.on("request", (r) => {
    if (r.url().includes("/api/builder/") && r.method() === "POST") requests.push(r.url());
  });
  await page.locator("#send-builder").click();
  await expect(page.locator("#builder-feedback")).toContainText(
    "Update the MiatOff desktop builder",
  );
  expect(requests).toEqual([]);
  const shareError = await page.evaluate(async () => {
    const { createLayoutLink, layoutDocument } = await import(
      "./v3/layout-share.mjs"
    );
    try {
      await createLayoutLink(layoutDocument(__studio.store.project));
    } catch (error) {
      return error.message;
    }
  });
  expect(shareError).toContain("Download a layout file instead");
  await page.reload();
  await expect(page.locator("#layers")).toContainText(name);
  await expect(
    page.locator("#widget-gallery [data-custom-component]"),
  ).toHaveCount(1 + source.components.length);
  expect(errors).toEqual([]);
});

test("online Studio opens Components without loading Meters or the builder", async ({
  page,
}) => {
  await page.goto(DESIGNER_URL + "?test=1&online=1&mode=components");
  await expect(page.locator("#mode-components")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator("#mode-home")).toBeHidden();
  await expect(
    editor(page).getByRole("button", { name: "Save component" }),
  ).toBeVisible();
  expect(await page.evaluate(() => !!window.__studio)).toBe(false);
});

test("Add image accepts SVG layer labels and legacy Illustrator export settings", async ({
  page,
}) => {
  await page.goto(DESIGNER_URL + "?test=1&mode=components");
  const frame = editor(page);
  const file = (event = "") => ({
    name: "labelled-icon.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" data-name="Layer 1" style="enable-background:new 0 0 128 128; fill: #abc123;" viewBox="0 0 128 160" x="0px" y="0px"><title>Example icon</title><path data-name="Icon" ${event} d="M16 32H112V128H16Z"/></svg>`,
    ),
  });
  const choosing = page.waitForEvent("filechooser");
  await frame.locator("#upload-image").click();
  await (await choosing).setFiles(file());
  const img = frame.locator("#canvas image");
  await expect(img).toBeVisible();
  const svg = decodeURIComponent(
    (await img.getAttribute("href")).split(",")[1],
  );
  expect(svg).toContain('d="M16 32H112V128H16Z"');
  expect(svg).toContain('style="fill:#abc123"');
  expect(svg).not.toMatch(/data-name|enable-background/);
  await frame
    .locator("#image-file")
    .setInputFiles(file('onclick="return false"'));
  await expect(frame.locator("#status")).toContainText(
    "Unsupported SVG attribute: onclick",
  );
  await expect(img).toHaveCount(1);
});

test("Add image flattens simple SVG class fills and retains inline overrides", async ({
  page,
}) => {
  await page.goto(DESIGNER_URL + "?test=1&mode=components");
  const frame = editor(page);
  const upload = frame.locator("#image-file");
  const file = (rules) => ({
    name: "class-painted-icon.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><style type="text/css">${rules}</style><path class="st0" d="M10 10 H50 V50 Z"/><path class="st0 trim" style="stroke:#332211" d="M60 60 H90 V90 Z"/></svg>`,
    ),
  });
  await upload.setInputFiles(
    file(".st0{fill:#010002;stroke:#ffffff} .trim{fill:#223344}"),
  );
  const img = frame.locator("#canvas image");
  await expect(img).toBeVisible();
  const paints = await img.evaluate((image) => {
    const src = image.getAttribute("href");
    const doc = new DOMParser().parseFromString(
      decodeURIComponent(src.split(",")[1]),
      "image/svg+xml",
    );
    return {
      includesRules: !!doc.querySelector("style, [class]"),
      paths: [...doc.querySelectorAll("path")].map((path) => [
        path.style.fill,
        path.style.stroke,
      ]),
    };
  });
  expect(paints).toEqual({
    includesRules: false,
    paths: [
      ["rgb(1, 0, 2)", "rgb(255, 255, 255)"],
      ["rgb(34, 51, 68)", "rgb(51, 34, 17)"],
    ],
  });
  await upload.setInputFiles(
    file(".st0{fill:url(https://example.invalid/paint.svg#fill)}"),
  );
  await expect(frame.locator("#status")).toContainText(
    "Unsupported value for SVG style: fill",
  );
  await expect(img).toHaveCount(1);
});

test("a linear sweep can flash without changing its track or color bands", async ({
  page,
}) => {
  await page.goto(DESIGNER_URL + "?test=1&mode=components");
  const layers = await editor(page)
    .locator("#canvas")
    .evaluate(async () => {
      const { blank, layer, deserialize } = await import(
        "./component-model.mjs"
      );
      const { drawComponent } = await import("./component-renderer.mjs");
      const component = deserialize({
        ...blank(),
        layers: [
          layer("sweep", {
            segments: 8,
            trackColor: "#202020",
            color: "#44aa88",
            zones: [{ start: 5000, end: 8000, color: "#ffaa00" }],
            flash: {
              target: "lit",
              reading: "layer",
              threshold: 6500,
              direction: "above",
              mode: "color",
              rate: 3,
              color: "#aa3344",
            },
          }),
        ],
      });
      const paint = (phase) => {
        const svg = drawComponent(component, { rpm: 7000 }, 400, 400, phase);
        return ["lit", "track", "zone"].map((key) =>
          svg
            .querySelector(
              key === "zone" ? "[data-zone]" : `[data-sweep-${key}]`,
            )
            .getAttribute("fill"),
        );
      };
      return [paint(0), paint(1)];
    });
  expect(layers).toEqual([
    ["#aa3344", "#202020", "#ffaa00"],
    ["#44aa88", "#202020", "#ffaa00"],
  ]);
});

test("layer flash follows its threshold, survives export, and respects reduced motion", async ({
  page,
}) => {
  await page.goto(DESIGNER_URL + "?test=1&mode=components");
  const frame = editor(page);
  await frame
    .locator("#layers .layer-name")
    .filter({ hasText: "Live sweep" })
    .click();
  await frame.getByLabel("Enable flash", { exact: true }).check();
  await expect(frame.getByLabel("Flash target")).toHaveValue("lit");
  await expect(frame.getByLabel("Flash reading")).toHaveValue("layer");
  const threshold = frame.getByLabel("Flash threshold");
  await threshold.fill("6900");
  await threshold.press("Tab");
  await frame.getByLabel("Flash color", { exact: true }).evaluate((el) => {
    el.value = "#fd6622";
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const alarm = frame.locator("#canvas [data-sweep-opacity][data-flash-paint]");
  const rpm = frame.locator("#sim-value");
  const setRpm = (value) =>
    rpm.evaluate((el, value) => {
      el.value = value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }, value);
  await setRpm(6899);
  await expect(alarm).toHaveCount(0);
  await setRpm(6900);
  await expect(alarm).toHaveAttribute("data-flash-paint", "#fd6622");
  await frame.locator("#sim-reading").selectOption("coolant");
  await frame.getByRole("button", { name: "Run sweep" }).click();
  const phases = await frame.locator("#canvas").evaluate(async (canvas) => {
    const seen = new Set();
    const end = performance.now() + 700;
    while (performance.now() < end) {
      seen.add(
        canvas.querySelector("[data-flash-paint]")?.dataset.flashPaint ??
          "normal",
      );
      await new Promise(requestAnimationFrame);
    }
    return [...seen];
  });
  expect(phases.sort()).toEqual(["#fd6622", "normal"]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(alarm).toHaveAttribute("data-flash-paint", "#fd6622");
  await frame.getByRole("button", { name: "Stop sweep" }).click();
  await frame.getByRole("button", { name: "Save component" }).click();
  const downloaded = page.waitForEvent("download");
  await frame.getByRole("button", { name: "Export", exact: true }).click();
  const buffer = await readFile(await (await downloaded).path());
  const file = JSON.parse(buffer);
  expect(
    file.components[0].layers.find((layer) => layer.name === "Live sweep")
      .flash,
  ).toEqual({
    reading: "layer",
    direction: "above",
    threshold: 6900,
    rate: 3,
    mode: "color",
    color: "#fd6622",
    target: "lit",
  });
  await frame.locator("#library-file").setInputFiles({
    name: "flash-library.json",
    mimeType: "application/json",
    buffer,
  });
  await expect(frame.locator("#library .library-name")).toHaveCount(2);
  file.components[0].layers.find(
    (layer) => layer.name === "Live sweep",
  ).flash.rate = 4;
  await frame.locator("#library-file").setInputFiles({
    name: "invalid-flash.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(frame.locator("#library-import-feedback")).toContainText(
    "Invalid layer",
  );
  await expect(frame.locator("#library .library-name")).toHaveCount(2);

  // Place a static shape with the same flash rule. Its center pixel can only
  // change color because of the flash, not motion in the simulated readings.
  const light = JSON.parse(buffer).components[0];
  const sweep = light.layers.find((layer) => layer.name === "Live sweep");
  light.name = "Shift light test";
  light.layers = [
    {
      ...sweep,
      type: "rect",
      x: 200,
      y: 200,
      rx: 160,
      ry: 160,
      fill: true,
      fillColor: "#33aa88",
      color: "#33aa88",
      reading: "none",
      flash: { ...sweep.flash, reading: "rpm", target: "layer" },
      accent: false,
    },
  ];
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.locator("#mode-meters").click();
  await page.waitForFunction(() => !!window.__studio);
  await page.evaluate(() =>
    __studio.command("Clear test page", () => {
      const p = __studio.store.project.themes
        .flatMap((t) => t.pages)
        .find((p) => p.id === __studio.store.view.pageId);
      p.widgets = [];
      p.groups = [];
      p.overlaps = [];
    }),
  );
  await page.locator("#component-library-file").setInputFiles({
    name: "shift.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ ...file, components: [light] })),
  });
  await page.locator("#instruments-tab").click();
  await page
    .locator("#widget-gallery")
    .getByRole("button", { name: light.name, exact: true })
    .click();
  await page
    .getByRole("button", { name: "Add instrument", exact: true })
    .click();
  await page.evaluate(() => {
    __studio.sim.setManual("rpm", 7000);
    __studio.render();
  });
  await page.locator("#play").click();
  const colors = await page
    .locator("#canvas")
    .evaluate(async (canvas, label) => {
      const w = __studio.store.project.themes
        .flatMap((t) => t.pages)
        .flatMap((p) => p.widgets)
        .find((w) => w.label === label);
      const ctx = canvas.getContext("2d"),
        result = new Set();
      const end = performance.now() + 1200;
      while (
        performance.now() < end &&
        !(result.has("51,170,136") && result.has("253,102,34"))
      ) {
        result.add(
          [...ctx.getImageData(w.x + w.w / 2, w.y + w.h / 2, 1, 1).data]
            .slice(0, 3)
            .join(),
        );
        await new Promise(requestAnimationFrame);
      }
      return [...result];
    }, light.name);
  expect(colors).toEqual(expect.arrayContaining(["51,170,136", "253,102,34"]));
});
