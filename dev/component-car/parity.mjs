// SPDX-License-Identifier: GPL-3.0-or-later
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const [artifact, testModules, origin = "http://127.0.0.1:8907"] =
  process.argv.slice(2);
if (!artifact || !testModules)
  throw Error(
    "Pass the generated renderer and the Meters test node_modules directory",
  );
const require = createRequire(import.meta.url);
const { chromium } = require(resolve(testModules, "playwright"));
const { parse } = require(resolve(testModules, "acorn"));
const code = await readFile(artifact, "utf8");
parse(code, { ecmaVersion: 5 });
assert.doesNotMatch(
  code,
  /\bglobalThis\b|\bObject\.(?:hasOwn|assign|entries)\b|\bArray\.from\b|\bNumber\.isFinite\b|\.(?:includes|startsWith|append)\s*\(|\bnew\s+(?:Map|Set|WeakMap|Promise)\b/,
);
const browser = await chromium.launch(
  process.env.CHROME_CHANNEL ? { channel: process.env.CHROME_CHANNEL } : {},
);
try {
  const page = await browser.newPage();
  await page.goto(new URL("/designer/components/index.html", origin).href);
  await page.addScriptTag({ content: code });
  const comparisons = await page.evaluate(async () => {
    const { blank, layer } = await import("./component-model.mjs");
    const { drawComponent } = await import("./component-renderer.mjs");
    const { defaultFlash } = await import("./component-flash.mjs");
    const trial = window.MeterComponentGeometry;
    const cases = [
      {
        name: "240 km/h cluster",
        layers: [
          layer("arc", {
            reading: "speed",
            sweepLimits: { min: 0, max: 240 },
            arcDisplay: "both",
            zones: [{ start: 200, end: 240, color: "#ff9933" }],
          }),
          layer("ticks", {
            reading: "speed",
            tickLimits: { min: 0, max: 240 },
            count: 12,
            minorTicks: 1,
            tickStyles: { all: { labelSize: 18, labelOffset: 24 } },
          }),
          layer("text", { reading: "speed", size: 48 }),
        ],
        readings: [
          { speed: 0 },
          { speed: 216 },
          { speed: 240 },
          { speed: 260 },
        ],
      },
      {
        name: "shift light and readout",
        layers: [
          layer("sweep", {
            reading: "rpm",
            segments: 12,
            arcDisplay: "sweep-marker",
            markerShape: "hairpin",
            zones: [{ start: 5000, end: 6500, color: "#edab20" }],
            flash: { ...defaultFlash, target: "lit" },
          }),
          layer("text", { reading: "rpm", y: 250 }),
        ],
        readings: [{ rpm: 6200 }, { rpm: 6500 }, { rpm: 7400 }],
      },
      {
        name: "temperature reading and static artwork",
        layers: [
          layer("image", {
            y: 100,
            data:
              "data:image/svg+xml;charset=utf-8," +
              encodeURIComponent(
                '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><path fill="#dd5734" d="M0 0 H90 V90 Z"/></svg>',
              ),
          }),
          layer("text", {
            reading: "coolant",
            y: 275,
            showUnit: true,
            size: 34,
            textThresholds: [{ value: 100, color: "#ff9900" }],
          }),
        ],
        readings: [{ coolant: null }, { coolant: 60 }, { coolant: 110 }],
      },
    ];
    async function pixels(svg) {
      const image = new Image();
      image.src =
        "data:image/svg+xml;charset=utf-8," +
        encodeURIComponent(new XMLSerializer().serializeToString(svg));
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 256;
      const c = canvas.getContext("2d", { willReadFrequently: true });
      c.drawImage(image, 0, 0);
      return c.getImageData(0, 0, 256, 256).data;
    }
    const results = [];
    for (const fixture of cases) {
      const design = { ...blank(), name: fixture.name, layers: fixture.layers };
      for (const readings of fixture.readings) {
        for (const phase of [null, 0, 1]) {
          const reference = await pixels(
            drawComponent(design, readings, 256, 256, phase),
          );
          const candidate = await pixels(
            trial.draw(design, readings, 256, 256, phase),
          );
          let changed = 0;
          for (let i = 0; i < reference.length; i += 4)
            if (
              candidate[i] !== reference[i] ||
              candidate[i + 1] !== reference[i + 1] ||
              candidate[i + 2] !== reference[i + 2] ||
              candidate[i + 3] !== reference[i + 3]
            )
              changed++;
          results.push({ design: fixture.name, readings, phase, changed });
        }
      }
    }
    return results;
  });
  assert.deepEqual(
    comparisons.filter(({ changed }) => changed),
    [],
  );
  console.log(
    `ES5 renderer trial: ${comparisons.length} Chromium comparisons, no differing pixels.`,
  );
} finally {
  await browser.close();
}
