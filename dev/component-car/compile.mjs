// SPDX-License-Identifier: GPL-3.0-or-later
// Diagnostic only. This artifact is not installed or accepted by the builder.
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import * as model from "../../meters/designer/components/component-model.mjs";

const [compilerRoot, out] = process.argv.slice(2);
if (!compilerRoot || !out)
  throw Error(
    "Pass the TypeScript package directory and a temporary output file",
  );
const ts = createRequire(import.meta.url)(resolve(compilerRoot));
if (ts.version !== "5.9.3")
  throw Error("Use TypeScript 5.9.3 for this comparison");
const sourceDir = new URL("../../meters/designer/components/", import.meta.url);
const engineModules = [
  "prototype-readings.mjs",
  "component-flash.mjs",
  "component-renderer.mjs",
];
async function readModule(name) {
  const source = await readFile(new URL(name, sourceDir), "utf8");
  return source
    .replace(/^import\b[\s\S]+?;\n/gm, "")
    .replace(/^export\s*\{[\s\S]*?\};\n/gm, "")
    .replace(/^export\s+(?=const|function)/gm, "");
}
const constants = ["componentReading", "radiusMin", "strokeMin", "styleMax"]
  .map((key) => `const ${key} = ${JSON.stringify(model[key])};`)
  .join("\n");
const sets = ["sweepDisplays", "markerDisplays", "needleDisplays"]
  .map(
    (key) =>
      `const ${key} = { has: (value) => ${JSON.stringify([...model[key]])}.indexOf(value) !== -1 };`,
  )
  .join("\n");
const helpers = `
const limit = (v, min, max) => Math.min(max, Math.max(min, v));
const svgPrefix = "data:image/svg+xml;charset=utf-8,";
function finite(value) { return typeof value === 'number' && isFinite(value); }
function own(object, key) { return Object.prototype.hasOwnProperty.call(object, key); }
function entries(object) { return Object.keys(object).map(function (key) { return [key, object[key]]; }); }
function assign(target, source) {
  if (source) Object.keys(source).forEach(function (key) { target[key] = source[key]; });
  return target;
}
function sequence(opts, callback) {
  var out = [];
  for (var i = 0; i < opts.length; i++) out.push(callback(null, i));
  return out;
}
function hypot(x, y) { return Math.sqrt(x * x + y * y); }
function readingNumber(value, decimals) {
  var parts = value.toFixed(decimals).split('.');
  parts[0] = parts[0].replace(/\\B(?=(\\d{3})+(?!\\d))/g, ',');
  return parts.join('.');
}
// Photo assets must be validated and SVG recoloring resolved before they reach this runtime.
// Failing here is intentional until the builder has a tested transport format for images.
function recolorSvg() { throw Error('The renderer trial does not accept SVG paint overrides'); }
`;
let geometry = (await Promise.all(engineModules.map(readModule))).join("\n");
geometry = geometry
  .replace(/Number\.isFinite\(/g, "finite(")
  .replace(/Object\.hasOwn\(/g, "own(")
  .replace(/Object\.entries\(/g, "entries(")
  .replace(/Object\.assign\(/g, "assign(")
  .replace(/Array\.from\(/g, "sequence(")
  .replace(/Math\.hypot\(/g, "hypot(")
  .replace("globalThis.matchMedia", "W.matchMedia")
  .replace(
    /value\.toLocaleString\("en-US",\s*\{[^}]+\}\)/,
    "readingNumber(value, decimals)",
  )
  .replace("w.data.startsWith(svgPrefix)", "w.data.indexOf(svgPrefix) === 0")
  .replace("new WeakMap()", "{ get: function () {}, set: function () {} }")
  .replace("parent.append(e)", "parent.appendChild(e)")
  .replace(
    "g.dataset.flashPaint = color",
    'g.setAttribute("data-flash-paint", color)',
  )
  .replace(
    '["arc", "sweep"].includes(w.type)',
    '["arc", "sweep"].indexOf(w.type) !== -1',
  )
  .replace(
    "marks.entries()",
    "marks.map(function (mark, i) { return [i, mark]; })",
  )
  // Use the older SVG image attribute as well as SVG 2 href.
  .replace(
    "e.setAttribute(key, String(value));",
    '{\n    e.setAttribute(key, String(value));\n    if (key === "href") e.setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", String(value));\n  }',
  );
const compiled = ts.transpileModule(
  `(function (W) {\n${helpers}\n${constants}\n${sets}\n${geometry}\nW.ComponentGeometryTrial = { draw: drawComponent };\n}(window));`,
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES5,
      module: ts.ModuleKind.CommonJS,
      removeComments: true,
    },
    reportDiagnostics: true,
  },
);
if (compiled.diagnostics?.length)
  throw Error(
    ts.formatDiagnosticsWithColorAndContext(compiled.diagnostics, {
      getCurrentDirectory: () => process.cwd(),
      getCanonicalFileName: (x) => x,
      getNewLine: () => "\n",
    }),
  );
const code = compiled.outputText.replace(
  "__assign = Object.assign || function",
  "__assign = function",
);
await writeFile(out, `(function () {\n${code}\n}());\n`);
