// SPDX-License-Identifier: GPL-3.0-or-later
import { defaultFlash, flashPhase, flashRates } from "./component-flash.mjs";
import {
  glyph,
  storageKey,
  artboardMin,
  artboardMax,
  positionMax,
  radiusMin,
  radiusMax,
  strokeMin,
  strokeMax,
  textMin,
  textMax,
  styleMax,
  thresholdLimit,
  thresholdMax,
  tickShapes,
  needleShapes,
  arcDisplays,
  linearDisplays,
  sweepDisplays,
  needleDisplays,
  markerDisplays,
  markerShapes,
  capChoices,
  clone,
  limit,
  layer,
  blank,
  tickStyleLimit,
  componentReading,
  hex,
  inRange,
  libraryEntries,
  readLibrary,
} from "./component-model.mjs";
import {
  element,
  point,
  markerInsetLimit,
  tickEdge,
  isSvgImage,
  hasShapeOutline,
  rotationAttr,
  arcPath,
  createLayerRenderer,
} from "./component-renderer.mjs";
import {
  componentLibraryKind,
  componentLibraryVersion,
} from "./library-format.mjs";
import {
  readings,
  readingChoices,
  isReading,
  readingFormat,
} from "./prototype-readings.mjs";
import { maxLibraryBytes, readPng } from "./prototype-png.mjs";
import { readSvg, svgPathInfo } from "./prototype-svg.mjs";

const $ = (id) => document.getElementById(id);
const activeTools = [
  "select",
  "area",
  "ellipse",
  "arc",
  "rect",
  "ticks",
  "text",
  "line",
  "sweep",
];
const linearLayer = (w) => w.type === "line" || w.type === "sweep";
const sweepLayer = (w) => w.type === "arc" || w.type === "sweep";
const wrap = (angle) => ((angle % 360) + 360) % 360;
const around = (angle, reference) =>
  reference + wrap(angle - reference + 180) - 180;
const num = (v) => Math.round(v * 100) / 100;
const simDefaults = Object.fromEntries(
  Object.entries(readings).map(([key, def]) => [key, def.sample]),
);
const sample = {
  ...blank(),
  name: "Touring RPM dial",
  layers: [
    layer("ellipse", {
      name: "Dial face",
      rx: 174,
      ry: 174,
      stroke: 2,
      color: "#415260",
    }),
    layer("arc", {
      name: "Track",
      rx: 145,
      ry: 145,
      stroke: 13,
      color: "#354955",
    }),
    layer("arc", {
      name: "Red zone",
      rx: 155,
      ry: 155,
      start: 355,
      end: 396,
      color: "#ec827b",
      stroke: 4,
    }),
    layer("arc", {
      name: "Live sweep",
      rx: 145,
      ry: 145,
      stroke: 13,
      accent: true,
      reading: "rpm",
    }),
    layer("ticks", {
      name: "Scale ticks",
      rx: 157,
      ry: 157,
      count: 8,
      stroke: 2,
      color: "#c8d9e3",
    }),
    layer("text", {
      name: "RPM readout",
      y: 207,
      size: 54,
      rx: 106,
      ry: 35,
      color: "#eef4f8",
      reading: "rpm",
    }),
    layer("text", {
      name: "Unit label",
      y: 251,
      size: 12,
      rx: 29,
      ry: 11,
      color: "#a2b7c6",
    }),
  ],
};
let doc = clone(sample),
  tool = "select",
  gesture = null,
  preview = false,
  lockRatio = false,
  selectedPart = null;
let view = null,
  pinching = false,
  pinch = null,
  pan = null,
  spaceDown = false,
  guidesOn = true;
const touches = new Map(),
  svgInspectorCache = new WeakMap();
const selected = new Set([doc.layers[3].id]);
let overrides = null,
  simulation = "rpm",
  samples = { ...simDefaults },
  animation = null,
  library = [],
  lastRemoved = null,
  past = [],
  future = [];
const svg = $("canvas");
const selection = () => doc.layers.filter((w) => selected.has(w.id));
const picked = () => (selected.size === 1 ? selection()[0] : null);
const activeMarker = () => {
  const w = picked();
  return selectedPart === "marker" &&
    w &&
    sweepLayer(w) &&
    markerDisplays.has(w.arcDisplay)
    ? w
    : null;
};
const activeTick = () => {
  const w = picked();
  return selectedPart && selectedPart !== "marker" && w?.type === "ticks"
    ? w
    : null;
};
const partSelected = () => !!(activeMarker() || activeTick());
function selectPart(w, part) {
  selectLayer(w);
  selectedPart = part;
  tool = "select";
  render();
}
function selectLayer(w, toggle = false) {
  selectedPart = null;
  if (!toggle) selected.clear();
  if (!w) return;
  if (toggle && selected.has(w.id)) selected.delete(w.id);
  else selected.add(w.id);
  if (selected.size === 1) followReading(picked().reading);
}
function rotatedOffset(x, y, angle) {
  const a = (angle * Math.PI) / 180,
    c = Math.cos(a),
    s = Math.sin(a);
  return { x: x * c - y * s, y: x * s + y * c };
}
function localPoint(p, w) {
  const { x, y } = rotatedOffset(p.x - w.x, p.y - w.y, -w.rotation);
  return { x: w.x + x, y: w.y + y };
}
function rotatedBounds(w, x, y, width, height) {
  if (!w.rotation)
    return { left: x, top: y, right: x + width, bottom: y + height };
  const corners = [
    [x, y],
    [x + width, y],
    [x, y + height],
    [x + width, y + height],
  ].map(([a, b]) => rotatedOffset(a - w.x, b - w.y, w.rotation));
  return {
    left: w.x + Math.min(...corners.map((p) => p.x)),
    top: w.y + Math.min(...corners.map((p) => p.y)),
    right: w.x + Math.max(...corners.map((p) => p.x)),
    bottom: w.y + Math.max(...corners.map((p) => p.y)),
  };
}
const curved = (w) =>
  w.type === "arc" || (w.type === "ticks" && w.tickLayout === "arc");
function interiorHit(p) {
  return [...doc.layers].reverse().find((w) => {
    if (!visible(w)) return false;
    if (sweepLayer(w) || w.type === "ticks" || w.type === "line") return false;
    const local = localPoint(p, w),
      x = (local.x - w.x) / w.rx,
      y = (local.y - w.y) / w.ry;
    return w.type === "ellipse"
      ? x * x + y * y <= 1
      : Math.abs(x) <= 1 && Math.abs(y) <= 1;
  });
}
function fromCorners(a, b) {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  };
}
function boxSelect(box, extend) {
  selectedPart = null;
  if (!extend) selected.clear();
  for (const node of svg.querySelectorAll(".layer-hit[data-layer]")) {
    const b = node.getBBox();
    if (b.width <= 0 || b.height <= 0) continue;
    const w = doc.layers.find((item) => item.id === node.dataset.layer);
    const rect = rotatedBounds(w, b.x, b.y, b.width, b.height);
    if (
      rect.left >= box.x &&
      rect.top >= box.y &&
      rect.right <= box.x + box.width &&
      rect.bottom <= box.y + box.height
    )
      selected.add(w.id);
  }
}
function mergeBounds(boxes) {
  return {
    left: Math.min(...boxes.map((b) => b.left)),
    top: Math.min(...boxes.map((b) => b.top)),
    right: Math.max(...boxes.map((b) => b.right)),
    bottom: Math.max(...boxes.map((b) => b.bottom)),
  };
}
const layerBounds = (w) => {
  const halfHeight = linearLayer(w)
    ? Math.max(1, w.stroke / 2 + w.borderWidth)
    : w.ry;
  const cap = linearLayer(w) && w.cap !== "butt" ? halfHeight : 0;
  return rotatedBounds(
    w,
    w.x - w.rx - cap,
    w.y - halfHeight,
    (w.rx + cap) * 2,
    halfHeight * 2,
  );
};
const bounds = (layers) => mergeBounds(layers.map(layerBounds));
function alignmentBounds(w) {
  if (w.type !== "text") return layerBounds(w);
  const text = svg.querySelector(`[data-layer="${CSS.escape(w.id)}"] > text`);
  if (!text) return layerBounds(w);
  const b = text.getBBox();
  return rotatedBounds(
    w,
    w.x + b.x * w.stretchX,
    w.y + b.y,
    b.width * w.stretchX,
    b.height,
  );
}
function anchors(box) {
  return {
    x: [box.left, (box.left + box.right) / 2, box.right],
    y: [box.top, (box.top + box.bottom) / 2, box.bottom],
  };
}
function alignmentPlan(layers) {
  const { width, height } = doc.artboard,
    targets = anchors({ left: 0, top: 0, right: width, bottom: height });
  for (const w of doc.layers)
    if (visible(w) && !selected.has(w.id)) {
      const target = anchors(alignmentBounds(w));
      targets.x.push(...target.x);
      targets.y.push(...target.y);
    }
  return { moving: anchors(mergeBounds(layers.map(alignmentBounds))), targets };
}
function alignAxis(moving, targets, delta, tolerance) {
  let guide = null,
    best = tolerance,
    adjust = 0;
  for (const target of targets)
    for (const start of moving) {
      const diff = target - start - delta;
      if (Math.abs(diff) < best) {
        best = Math.abs(diff);
        guide = target;
        adjust = diff;
      }
    }
  return { delta: delta + adjust, guide };
}
const signedAngle = (a) => num(wrap(a + 180) - 180);
function rotateSelection(originals, center, angle) {
  for (const source of originals) {
    const target = doc.layers.find((w) => w.id === source.id),
      p = rotatedOffset(source.x - center.x, source.y - center.y, angle);
    target.x = num(limit(center.x + p.x, -positionMax, positionMax));
    target.y = num(limit(center.y + p.y, -positionMax, positionMax));
    target.rotation = signedAngle(source.rotation + angle);
  }
}
function scaleSelection(originals, box, sx, sy, proportional = false) {
  let minX = 0,
    minY = 0,
    maxX = Infinity,
    maxY = Infinity;
  for (const w of originals) {
    const ry = linearLayer(w) ? w.rx : w.ry;
    minX = Math.max(minX, radiusMin / w.rx);
    minY = Math.max(minY, radiusMin / ry);
    maxX = Math.min(
      maxX,
      radiusMax / w.rx,
      (positionMax - box.left) / (w.x - box.left),
    );
    maxY = Math.min(
      maxY,
      radiusMax / ry,
      (positionMax - box.top) / (w.y - box.top),
    );
    if (w.type === "text" || w.type === "ticks") {
      minX = Math.max(minX, textMin / (w.size * w.stretchX));
      minY = Math.max(minY, textMin / w.size);
      maxX = Math.min(maxX, textMax / (w.size * w.stretchX));
      maxY = Math.min(maxY, textMax / w.size);
    }
  }
  if (proportional)
    sx = sy = limit(sx, Math.max(minX, minY), Math.min(maxX, maxY));
  else {
    sx = limit(sx, minX, maxX);
    sy = limit(sy, minY, maxY);
  }
  const scaled = new Map(originals.map((w) => [w.id, w]));
  for (const target of doc.layers) {
    const w = scaled.get(target.id);
    if (!w) continue;
    target.x = num(box.left + (w.x - box.left) * sx);
    target.y = num(box.top + (w.y - box.top) * sy);
    if (linearLayer(w)) {
      const vector = rotatedOffset(w.rx, 0, w.rotation),
        x = vector.x * sx,
        y = vector.y * sy;
      target.rx = num(limit(Math.hypot(x, y), radiusMin, radiusMax));
      target.ry = radiusMin;
      target.rotation = signedAngle((Math.atan2(y, x) * 180) / Math.PI);
      target.segmentGap = num(
        limit((w.segmentGap * target.rx) / w.rx, 0, styleMax),
      );
    } else {
      target.rx = num(w.rx * sx);
      target.ry = num(w.ry * sy);
    }
    const scale = Math.sqrt(sx * sy);
    target.stroke = num(limit(w.stroke * scale, strokeMin, strokeMax));
    scaleAppearance(target, w, sx, sy);
    if (w.type === "text" || w.type === "ticks") {
      target.size = num(limit(w.size * sy, textMin, textMax));
      target.stretchX = limit(
        (w.size * w.stretchX * sx) / target.size,
        textMin / target.size,
        textMax / target.size,
      );
    }
  }
}
function scaleAppearance(target, w, sx, sy) {
  const scale = Math.sqrt(sx * sy);
  for (const key of [
    "borderWidth",
    "corner",
    "tickCorner",
    "needleCorner",
    "needleTail",
    "markerCorner",
  ])
    target[key] = num(limit(w[key] * scale, 0, styleMax));
  if (w.markerBorderWidth != null)
    target.markerBorderWidth = num(
      limit(w.markerBorderWidth * scale, 0, styleMax),
    );
  target.markerOffset = num(limit(w.markerOffset * scale, -styleMax, styleMax));
  target.tickStyles = Object.fromEntries(
    Object.entries(w.tickStyles).map(([key, s]) => [
      key,
      {
        ...s,
        ...(s.borderWidth == null
          ? {}
          : { borderWidth: num(limit(s.borderWidth * scale, 0, styleMax)) }),
        ...(s.labelGap == null
          ? {}
          : { labelGap: num(limit(s.labelGap * scale, 0, styleMax)) }),
        ...(s.labelSize == null
          ? {}
          : { labelSize: num(limit(s.labelSize * sy, textMin, textMax)) }),
        ...(s.tickOffset == null
          ? {}
          : {
              tickOffset: num(limit(s.tickOffset * scale, -styleMax, styleMax)),
            }),
        ...(s.labelOffset == null
          ? {}
          : {
              labelOffset: num(
                limit(s.labelOffset * scale, -styleMax, styleMax),
              ),
            }),
        ...(s.width == null
          ? {}
          : { width: num(limit(s.width * sx, strokeMin, styleMax)) }),
        ...(s.height == null
          ? {}
          : { height: num(limit(s.height * sy, strokeMin, styleMax)) }),
      },
    ]),
  );
  for (const [key, axis] of [
    ["tickWidth", sx],
    ["tickHeight", sy],
    ["minorWidth", sx],
    ["minorHeight", sy],
    ["tickLabelGap", sy],
    ["needleWidth", scale],
    ["needleLength", scale],
    ["markerWidth", scale],
    ["markerHeight", scale],
    ["markerStroke", scale],
    ["zoneWidth", scale],
  ])
    if (w[key] != null)
      target[key] = num(
        limit(w[key] * axis, key === "tickLabelGap" ? 0 : strokeMin, styleMax),
      );
}
const effective = () => (preview ? overrides : doc.props);
const resolveReading = (key) =>
  key === componentReading ? effective().defaultReading : key;
const layerReading = (w) => resolveReading(w.reading);
const bindable = (w) =>
  sweepLayer(w) || w.type === "text" || w.type === "ticks";
const sharedReadingChoice = () => [
  componentReading,
  `Component default${isReading(effective().defaultReading) ? ` (${readings[effective().defaultReading].name})` : ""}`,
];
const visible = (w) =>
  !w.hidden &&
  !(
    w.type === "text" &&
    isReading(layerReading(w)) &&
    !effective().showReadout
  );
const range = (key) =>
  key === "rpm"
    ? { ...readings.rpm, max: effective().rpmLimit }
    : readings[key];
const valueOf = (key) => {
  const { min, max } = range(key);
  return limit(samples[key], min, max);
};
function followReading(key) {
  key = resolveReading(key);
  if (!isReading(key) || key === simulation) return;
  stop();
  simulation = key;
  $("sim-reading").value = key;
}
const message = (text) => {
  $("status").textContent = text;
};
const {
  drawLayer,
  sweepRange,
  tickKey,
  tickRange,
  tickStyle,
  marksFor,
  colorSource,
} = createLayerRenderer({
  effective,
  range,
  valueOf,
  layerReading,
  resolveReading,
  readingValue: (key) => samples[key],
  phase: () => (animation !== null ? flashPhase(performance.now()) : null),
  visible,
  activeMarker,
  isPreview: () => preview,
  activeTick,
  selectedPart: () => selectedPart,
});
function canvasUnit() {
  const matrix = svg.getScreenCTM();
  return 1 / (matrix ? Math.hypot(matrix.a, matrix.b) || 1 : 1);
}
function handles(layers) {
  if (!layers.length || preview || tool !== "select" || partSelected()) return;
  const box = bounds(layers),
    w = layers.length === 1 ? layers[0] : null;
  const g = element("g", w ? { transform: rotationAttr(w) } : {}, svg),
    px = canvasUnit();
  const rotateHandle = (x, y, mode, id) => {
    element(
      "line",
      {
        x1: x,
        y1: y,
        x2: x,
        y2: y - 17 * px,
        stroke: "#75dfc3",
        "stroke-width": px,
        "pointer-events": "none",
      },
      g,
    );
    element(
      "circle",
      {
        cx: x,
        cy: y - 17 * px,
        r: 4.5 * px,
        fill: "#132a29",
        stroke: "#a0f4de",
        "stroke-width": px,
        class: "handle",
        "data-handle": mode,
        ...(id ? { "data-layer": id } : {}),
      },
      g,
    );
  };
  const outline = {
    fill: "none",
    stroke: "#62c5b2",
    "stroke-dasharray": `${4 * px} ${4 * px}`,
    "stroke-width": px,
    "pointer-events": "none",
  };
  if (!w) {
    const { left, top, right, bottom } = box,
      size = 6 * px;
    element(
      "rect",
      {
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
        ...outline,
      },
      g,
    );
    rotateHandle((left + right) / 2, top, "group-rotate");
    for (const [key, x, y] of [
      ["group-size", right, bottom],
      ["group-x", right, (top + bottom) / 2],
      ["group-y", (left + right) / 2, bottom],
    ]) {
      element(
        "rect",
        {
          x: x - size,
          y: y - size,
          width: size * 2,
          height: size * 2,
          fill: "#75dfc3",
          stroke: "#102b2a",
          "stroke-width": px,
          class: "handle",
          "data-handle": key,
        },
        g,
      );
    }
    return;
  }
  if (linearLayer(w)) {
    element(
      "line",
      { x1: w.x - w.rx, y1: w.y, x2: w.x + w.rx, y2: w.y, ...outline },
      g,
    );
    for (const [key, dx] of [
      ["line-start", -w.rx],
      ["line-end", w.rx],
    ])
      element(
        "circle",
        {
          cx: w.x + dx,
          cy: w.y,
          r: 5 * px,
          fill: "#102b2a",
          stroke: "#a0f4de",
          "stroke-width": px,
          class: "handle",
          "data-handle": key,
          "data-layer": w.id,
        },
        g,
      );
    return;
  }
  const x = w.x - w.rx,
    y = w.y - w.ry;
  element("rect", { x, y, width: 2 * w.rx, height: 2 * w.ry, ...outline }, g);
  element(
    "rect",
    {
      x: w.x + w.rx - 4 * px,
      y: w.y + w.ry - 4 * px,
      width: 8 * px,
      height: 8 * px,
      fill: "#102b2a",
      stroke: "#a0f4de",
      "stroke-width": px,
      class: "handle",
      "data-handle": "size",
      "data-layer": w.id,
    },
    g,
  );
  rotateHandle(w.x, y, "rotate", w.id);
  if (curved(w)) {
    element(
      "path",
      {
        d: arcPath(w, w.start, w.end),
        fill: "none",
        stroke: "#61b4ac",
        "stroke-dasharray": "2 5",
        "pointer-events": "none",
      },
      g,
    );
    for (const [key, label] of [
      ["start", "START"],
      ["end", isReading(layerReading(w)) ? "MAX" : "END"],
    ]) {
      const [cx, cy] = point(w, w[key]);
      element(
        "circle",
        {
          cx,
          cy,
          r: 6 * px,
          fill: "#0f2928",
          stroke: "#9af6db",
          "stroke-width": 2 * px,
          class: "handle",
          "data-handle": key,
          "data-layer": w.id,
        },
        g,
      );
      element(
        "text",
        {
          x: cx + 9 * px,
          y: cy - 8 * px,
          fill: "#b9f6e8",
          "font-family": "monospace",
          "font-size": 9 * px,
          "pointer-events": "none",
        },
        g,
        label,
      );
    }
  }
}
function fitView() {
  const { width, height } = doc.artboard,
    layers = doc.layers.filter(visible);
  const b =
    !preview && layers.length
      ? bounds(layers)
      : { left: 0, top: 0, right: width, bottom: height };
  const left = Math.min(0, b.left),
    top = Math.min(0, b.top),
    right = Math.max(width, b.right),
    bottom = Math.max(height, b.bottom);
  const pad = Math.max(right - left, bottom - top) * 0.0375;
  const aspect = Math.max(1, svg.clientWidth) / Math.max(1, svg.clientHeight);
  const viewWidth = Math.max(
      right - left + 2 * pad,
      (bottom - top + 2 * pad) * aspect,
    ),
    viewHeight = viewWidth / aspect;
  return {
    x: (left + right - viewWidth) / 2,
    y: (top + bottom - viewHeight) / 2,
    width: viewWidth,
    height: viewHeight,
    zoom: 1,
  };
}
function applyView(next) {
  svg.setAttribute(
    "viewBox",
    `${next.x} ${next.y} ${next.width} ${next.height}`,
  );
  $("zoom-level").value = `${Math.round(next.zoom * 100)}%`;
}
function paint() {
  svg.replaceChildren();
  const { width, height } = doc.artboard;
  if (!gesture) applyView(view ?? fitView());
  element(
    "rect",
    { x: 0, y: 0, width, height, rx: 5, fill: "#101a23", stroke: "#3a4c59" },
    svg,
  );
  const defs = element("defs", {}, svg),
    cp = element("clipPath", { id: "artboard" }, defs);
  element("rect", { x: 0, y: 0, width, height }, cp);
  const g = element("g", preview ? { "clip-path": "url(#artboard)" } : {}, svg);
  for (const w of doc.layers) drawLayer(w, g);
  if (gesture?.guides) {
    const v = svg.viewBox.baseVal,
      style = {
        stroke: "#ff83d1",
        "vector-effect": "non-scaling-stroke",
        "stroke-width": 1,
        "pointer-events": "none",
      };
    const { x, y } = gesture.guides;
    if (x != null)
      element(
        "line",
        {
          ...style,
          x1: x,
          x2: x,
          y1: v.y,
          y2: v.y + v.height,
          "data-alignment-guide": "x",
        },
        svg,
      );
    if (y != null)
      element(
        "line",
        {
          ...style,
          x1: v.x,
          x2: v.x + v.width,
          y1: y,
          y2: y,
          "data-alignment-guide": "y",
        },
        svg,
      );
  }
  handles(selection().filter(visible));
  if (gesture?.mode === "area" && gesture.box) {
    const unit = canvasUnit();
    element(
      "rect",
      {
        ...gesture.box,
        fill: "#75dfc322",
        stroke: "#75dfc3",
        "stroke-width": unit,
        "pointer-events": "none",
        "data-selection-box": "",
      },
      svg,
    );
  }
  const { min, max, decimals } = range(simulation),
    scrub = $("sim-value");
  scrub.min = min;
  scrub.max = max;
  scrub.step = 10 ** -decimals;
  scrub.value = valueOf(simulation);
  $("sim-output").value = readingFormat(simulation, valueOf(simulation), true);
  $("sim-min").textContent = readingFormat(simulation, min);
  $("sim-max").textContent = readingFormat(simulation, max);
}
function uiText(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}
function button(text, action) {
  const b = uiText("button", text);
  b.onclick = action;
  return b;
}
function field(name, type, value, commit, opts = {}) {
  const label = document.createElement("label");
  label.className = "field";
  label.append(uiText("span", name));
  const input = document.createElement(type === "select" ? "select" : "input");
  input.setAttribute("aria-label", name);
  if (type === "select")
    opts.choices.forEach(([v, t]) => input.add(new Option(t, v)));
  else input.type = type;
  if (type === "number") {
    input.min = opts.min;
    input.max = opts.max;
    input.step = opts.step ?? 1;
  }
  if (type === "text") input.maxLength = opts.max ?? 60;
  if (opts.placeholder) input.placeholder = opts.placeholder;
  if (type === "checkbox") input.checked = value;
  else input.value = value;
  input.onchange = () => {
    if (type === "number" && !Number.isFinite(input.valueAsNumber)) {
      if (opts.allowBlank && !input.validity.badInput && input.value === "")
        commit(null);
      else input.value = value;
      return;
    }
    commit(
      type === "number"
        ? num(limit(input.valueAsNumber, opts.min, opts.max))
        : type === "checkbox"
          ? input.checked
          : input.value,
    );
  };
  label.append(input);
  return label;
}
function editTextColors(w, host) {
  const section = document.createElement("div");
  section.className = "zone-editor";
  const source = colorSource(w),
    active = isReading(source);
  section.append(
    uiText("h3", "Text color thresholds"),
    field(
      "Color reading",
      "select",
      w.colorReading,
      (value) => {
        change(() => {
          w.colorReading = value;
          followReading(colorSource(w));
        });
      },
      {
        choices: [
          ["same", "Same as text"],
          sharedReadingChoice(),
          ...readingChoices,
        ],
      },
    ),
  );
  const hint = uiText(
    "p",
    active
      ? "The highest threshold at or below the reading sets the color. Below all thresholds, use the layer color."
      : "Choose a color reading or bind the text to a reading.",
  );
  hint.className = "muted";
  section.append(hint);
  if (active) {
    const unit = readings[source].unit,
      step = 10 ** -readings[source].decimals;
    for (const [index, rule] of w.textThresholds.entries()) {
      const i = index + 1,
        row = document.createElement("div");
      row.className = "fields zone";
      row.append(
        field(
          `Threshold ${i}${unit ? ` (${unit})` : ""}`,
          "number",
          rule.value,
          (value) => {
            if (
              w.textThresholds.some(
                (other) => other !== rule && other.value === value,
              )
            ) {
              message("Choose a different value for each threshold.");
              inspector();
              return;
            }
            change(() => {
              rule.value = value;
            });
          },
          { min: -thresholdMax, max: thresholdMax, step },
        ),
        field(`Threshold ${i} color`, "color", rule.color, (value) =>
          change(() => {
            rule.color = value;
          }),
        ),
        button(`Remove threshold ${i}`, () =>
          change(() => {
            w.textThresholds.splice(index, 1);
          }),
        ),
      );
      section.append(row);
    }
    const add = button("Add color threshold", () =>
      change(() => {
        const { min, max } = range(source),
          used = new Set(w.textThresholds.map((rule) => rule.value));
        const candidates = Array.from({ length: thresholdLimit + 1 }, (_, i) =>
          num(
            Math.round(
              (min + ((max - min) * (i + 1)) / (thresholdLimit + 1)) / step,
            ) * step,
          ),
        );
        let value =
          candidates.find((n, i) => i >= 4 && !used.has(n)) ??
          candidates.find((n) => !used.has(n));
        if (value === undefined) {
          value = max;
          while (used.has(value)) value = num(value + step);
        }
        w.textThresholds.push({ value, color: "#e56f61" });
      }),
    );
    add.disabled = w.textThresholds.length >= thresholdLimit;
    section.append(add);
  }
  host.append(section);
}
function editZones(w, host) {
  const section = document.createElement("div");
  section.className = "zone-editor";
  section.append(uiText("h3", "Fixed color bands"));
  const input = sweepRange(w),
    span = input.max - input.min;
  const source = layerReading(w);
  const hint = uiText(
    "p",
    `Bands stay visible at every reading. Values use ${isReading(source) ? readings[source].name : "a 0–100 scale"}.`,
  );
  hint.className = "muted";
  section.append(hint);
  for (const [i, zone] of w.zones.entries()) {
    const row = document.createElement("div");
    row.className = "fields zone";
    const set = (key, value) => {
      if (
        (key === "start" && value >= zone.end) ||
        (key === "end" && value <= zone.start)
      ) {
        message("A band must end above its start value.");
        inspector();
        return;
      }
      change(() => {
        zone[key] = value;
      });
    };
    row.append(
      uiText("strong", `Band ${i + 1}`),
      field(
        `Band ${i + 1} start`,
        "number",
        zone.start,
        (v) => set("start", v),
        { min: -positionMax, max: positionMax, step: 0.01 },
      ),
      field(`Band ${i + 1} end`, "number", zone.end, (v) => set("end", v), {
        min: -positionMax,
        max: positionMax,
        step: 0.01,
      }),
      field(`Band ${i + 1} color`, "color", zone.color, (v) => set("color", v)),
      button(`Remove band ${i + 1}`, () =>
        change(() => {
          w.zones.splice(i, 1);
        }),
      ),
    );
    section.append(row);
  }
  const add = button("Add color band", () =>
    change(() => {
      const first = !w.zones.length;
      w.zones.push({
        start: num(first ? input.min : input.max - span * 0.15),
        end: num(first ? input.min + span * 0.15 : input.max),
        color: first ? "#5488d8" : "#e56f61",
      });
    }),
  );
  add.disabled = w.zones.length >= 8;
  section.append(add);
  if (w.zones.length)
    section.append(
      field(
        "Band width",
        "number",
        w.zoneWidth ?? w.stroke,
        (v) =>
          change(() => {
            w.zoneWidth = v;
          }),
        { min: strokeMin, max: styleMax, step: 0.25 },
      ),
      field(
        "Band opacity (%)",
        "number",
        w.bandOpacity,
        (v) =>
          change(() => {
            w.bandOpacity = v;
          }),
        { min: 0, max: 100, step: 0.25 },
      ),
    );
  host.append(section);
}
function markerFields(w, fields) {
  const set = (key, value) =>
    change(() => {
      w[key] = value;
    });
  const amount = (name, key, value, min, max) =>
    field(name, "number", value, (v) => set(key, v), { min, max, step: 0.25 });
  const layerColor = w.accent ? effective().accent : w.color;
  fields.append(
    field(
      "Marker shape",
      "select",
      w.markerShape,
      (v) =>
        change(() => {
          w.markerShape = v;
          if (v === "hairpin" && !w.markerCorner)
            w.markerCorner = w.markerWidth / 2;
        }),
      { choices: markerShapes },
    ),
    amount("Marker width", "markerWidth", w.markerWidth, strokeMin, styleMax),
    amount(
      "Marker height",
      "markerHeight",
      w.markerHeight,
      strokeMin,
      styleMax,
    ),
    amount(
      "Marker offset (px)",
      "markerOffset",
      Math.min(w.markerOffset, markerInsetLimit(w)),
      -styleMax,
      markerInsetLimit(w),
    ),
  );
  const hint = uiText(
    "p",
    w.type === "sweep"
      ? "Positive offset moves the marker below the sweep. Negative moves it above."
      : "Positive offset moves the marker inward. Negative offset moves it outward.",
  );
  hint.className = "muted";
  fields.append(hint);
  if (w.markerShape !== "dot" && w.markerShape !== "split")
    fields.append(
      amount(
        w.markerShape === "hairpin" ? "Bend radius" : "Marker corner radius",
        "markerCorner",
        w.markerCorner,
        0,
        styleMax,
      ),
    );
  if (w.markerShape === "hairpin" || w.markerShape === "split")
    fields.append(
      amount(
        "Marker stroke",
        "markerStroke",
        w.markerStroke,
        strokeMin,
        styleMax,
      ),
      field("Marker caps", "select", w.markerCap, (v) => set("markerCap", v), {
        choices: capChoices,
      }),
    );
  if (w.markerShape === "trapezoid")
    fields.append(
      amount(
        "Marker tip width (%)",
        "markerTipWidth",
        w.markerTipWidth,
        5,
        100,
      ),
    );
  if (w.markerShape === "hairpin")
    fields.append(
      amount("Bend width (%)", "hairpinBendWidth", w.hairpinBendWidth, 5, 100),
      field("Open outward", "checkbox", w.markerOutward, (v) =>
        set("markerOutward", v),
      ),
    );
  fields.append(
    field(
      w.type === "sweep" ? "Use sweep color" : "Use arc color",
      "checkbox",
      w.markerColor == null,
      (v) => set("markerColor", v ? null : layerColor),
    ),
    field("Marker color", "color", w.markerColor ?? layerColor, (v) =>
      set("markerColor", v),
    ),
    field(
      w.type === "sweep" ? "Use sweep border" : "Use arc border",
      "checkbox",
      w.markerBorderWidth == null && w.markerBorderColor == null,
      (v) =>
        change(() => {
          w.markerBorderWidth = v ? null : w.borderWidth;
          w.markerBorderColor = v ? null : w.borderColor;
        }),
    ),
    amount(
      "Marker border width",
      "markerBorderWidth",
      w.markerBorderWidth ?? w.borderWidth,
      0,
      styleMax,
    ),
    field(
      "Marker border color",
      "color",
      w.markerBorderColor ?? w.borderColor,
      (v) => set("markerBorderColor", v),
    ),
    amount("Marker opacity (%)", "markerOpacity", w.markerOpacity, 0, 100),
  );
}
function setTickStyle(w, key, prop, v) {
  if (
    v !== null &&
    !w.tickStyles[key] &&
    Object.keys(w.tickStyles).length >= tickStyleLimit
  ) {
    message(
      `This scale can store ${tickStyleLimit} tick styles. Reset a style first.`,
    );
    inspector();
    return;
  }
  change(() => {
    const next = { ...w.tickStyles[key] };
    if (v === null) delete next[prop];
    else next[prop] = v;
    if (Object.keys(next).length) w.tickStyles[key] = next;
    else delete w.tickStyles[key];
  });
}
function tickLabelSizeField(w, key, inherited) {
  return field(
    "Tick label size (px)",
    "number",
    w.tickStyles[key]?.labelSize ?? "",
    (value) => setTickStyle(w, key, "labelSize", value),
    {
      min: textMin,
      max: textMax,
      step: 0.25,
      allowBlank: true,
      placeholder: `${num(inherited.labelSize)}`,
    },
  );
}
function tickAppearance(w, host, key) {
  const [kind, , value] = key.split(":"),
    color = w.accent ? effective().accent : w.color;
  const endpoint = kind === "first" || kind === "last";
  const marks = value === undefined ? [] : marksFor(w, tickRange(w));
  const index = marks.findIndex((mark) => tickKey(w, mark) === key);
  const edge = index === -1 ? null : tickEdge(index, marks.length);
  const style = tickStyle(w, key, color, edge),
    inherited = tickStyle(w, key, color, edge, true);
  const set = (prop, v) => setTickStyle(w, key, prop, v);
  host.append(
    field("Tick color", "color", style.color, (v) => set("color", v)),
    field("Tick border color", "color", style.borderColor, (v) =>
      set("borderColor", v),
    ),
    field(
      "Tick border width",
      "number",
      style.borderWidth,
      (v) => set("borderWidth", v),
      { min: 0, max: styleMax, step: 0.25 },
    ),
    field(
      "Tick opacity (%)",
      "number",
      style.opacity,
      (v) => set("opacity", v),
      { min: 0, max: 100, step: 0.25 },
    ),
  );
  if (endpoint || value !== undefined)
    for (const [prop, label] of [
      ["width", "Tick width"],
      ["height", "Tick height"],
    ]) {
      host.append(
        field(
          label,
          "number",
          w.tickStyles[key]?.[prop] ?? "",
          (v) => set(prop, v),
          {
            min: strokeMin,
            max: styleMax,
            step: 0.25,
            allowBlank: true,
            placeholder: `${num(inherited[prop])}`,
          },
        ),
      );
    }
  const hint = uiText(
    "p",
    w.tickLayout === "arc"
      ? "Offsets start at the scale arc. Positive moves inward. Negative moves outward."
      : "Offsets start at the scale line. Positive moves down. Negative moves up.",
  );
  hint.className = "muted";
  host.append(hint);
  const offset = (prop, label) =>
    field(
      label,
      "number",
      w.tickStyles[key]?.[prop] ?? "",
      (v) => set(prop, v),
      {
        min: -styleMax,
        max: styleMax,
        step: 0.25,
        allowBlank: true,
        placeholder: inherited[prop] == null ? "Auto" : `${inherited[prop]}`,
      },
    );
  host.append(offset("tickOffset", "Tick offset (px)"));
  if (w.showTickLabels && kind !== "minor") {
    host.append(offset("labelOffset", "Label offset (px)"));
    if (key !== "all") host.append(tickLabelSizeField(w, key, inherited));
  }
  const reset = button(
    key === "all"
      ? "Use layer style"
      : endpoint || value !== undefined
        ? "Use tick group style"
        : "Use all ticks style",
    () =>
      change(() => {
        delete w.tickStyles[key];
      }),
  );
  if (w.tickStyles[key]) host.append(reset);
}
function tickFields(w, host, key) {
  const [kind, , value] = key.split(":"),
    name = kind === "major" ? "Major" : "Minor";
  const title =
    kind === "first"
      ? "First tick"
      : kind === "last"
        ? "Last tick"
        : value === undefined
          ? `${name} ticks`
          : `${name} tick: ${value}`;
  host.append(uiText("h2", title));
  const fields = document.createElement("div");
  fields.className = "fields";
  host.append(fields);
  fields.append(
    button("Select parent scale", () => {
      selectLayer(w);
      render();
    }),
  );
  tickAppearance(w, fields, key);
}
function editSvgPaths(w, host) {
  let state = svgInspectorCache.get(w);
  if (!state || state.source !== w.data) {
    state = { source: w.data, paths: svgPathInfo(w.data), index: 0 };
    svgInspectorCache.set(w, state);
  }
  const { paths, index } = state;
  const section = document.createElement("div");
  section.className = "zone-editor";
  section.append(uiText("h3", "SVG path colors"));
  if (!paths.length) {
    section.append(uiText("p", "This SVG has no drawing paths."));
    host.append(section);
    return;
  }
  const hint = uiText(
    "p",
    "Pick a path, then set its fill or stroke color. Clear an override to restore the original paint.",
  );
  hint.className = "muted";
  section.append(hint);
  section.append(
    field(
      "SVG path",
      "select",
      String(index),
      (value) => {
        state.index = Number(value);
        inspector();
      },
      {
        choices: paths.map(({ id }, i) => [
          String(i),
          `Path ${i + 1}${id ? ` (${id.slice(0, 40)})` : ""}`,
        ]),
      },
    ),
  );
  const set = (property, value) =>
    change(() => {
      const paint = { ...w.svgPaint },
        overrides = { ...paint[index] };
      if (value == null) delete overrides[property];
      else overrides[property] = value;
      if (Object.keys(overrides).length) paint[index] = overrides;
      else delete paint[index];
      w.svgPaint = paint;
    });
  for (const property of ["fill", "stroke"]) {
    const override = w.svgPaint[index]?.[property],
      original = paths[index][property];
    const compact = /^#[a-f0-9]{3}$/i.test(original)
      ? "#" +
        original
          .slice(1)
          .split("")
          .map((char) => char.repeat(2))
          .join("")
      : original;
    const color = override ?? (hex(compact) ? compact : "#000000");
    section.append(
      field(
        `Override path ${property}`,
        "checkbox",
        override != null,
        (enabled) => set(property, enabled ? color : null),
      ),
      field(`Path ${property} color`, "color", color, (value) =>
        set(property, value),
      ),
    );
  }
  host.append(section);
}
const scaleLimitsKey = (w) =>
  w.type === "ticks" ? "tickLimits" : sweepLayer(w) ? "sweepLimits" : null;
const layerScaleRange = (w) =>
  w.type === "ticks" ? tickRange(w) : sweepRange(w);
function scaleFields(w, host, set) {
  const key = scaleLimitsKey(w);
  if (!key) return;
  const ticks = w.type === "ticks",
    name = ticks ? "Tick" : "Sweep";
  const { min, max } = layerScaleRange(w);
  host.append(
    field(
      `Custom ${name.toLowerCase()} range`,
      "checkbox",
      w[key] != null,
      (enabled) => set(key, enabled ? { min, max } : null),
    ),
  );
  if (w[key])
    host.append(
      field(
        `${name} minimum`,
        "number",
        min,
        (v) => set(key, { min: v, max }),
        { min: -thresholdMax, max: num(max - 0.01), step: 0.01 },
      ),
      field(
        `${name} maximum`,
        "number",
        max,
        (v) => set(key, { min, max: v }),
        { min: num(min + 0.01), max: thresholdMax, step: 0.01 },
      ),
    );
  if (ticks) {
    host.append(
      field("Show scale labels", "checkbox", w.showTickLabels, (v) =>
        set("showTickLabels", v),
      ),
    );
    if (w.showTickLabels)
      host.append(
        tickLabelSizeField(w, "all", tickStyle(w, "all", w.color, null, true)),
      );
  }
}

function flashFields(w, host) {
  const details = document.createElement("details"),
    fields = document.createElement("div"),
    sweep = sweepLayer(w),
    hasFill = sweep && sweepDisplays.has(w.arcDisplay);
  details.open = sweep || !!w.flash;
  fields.className = "fields";
  details.append(uiText("summary", "Flash"), fields);
  host.append(details);
  fields.append(
    field("Enable flash", "checkbox", !!w.flash, (enabled) => {
      change(() => {
        if (!enabled) {
          w.flash = null;
          return;
        }
        w.flash = { ...defaultFlash };
        if (!sweep) return;
        if (hasFill) w.flash.target = "lit";
        const reading = layerReading(w);
        if (!isReading(reading)) return;
        w.flash.reading = "layer";
        if (reading !== "rpm") {
          const { min, max } = range(reading);
          w.flash.threshold = num(min + (max - min) * 0.8);
        }
      });
    }),
  );
  if (!w.flash) return;
  const rule = w.flash;
  const set = (key, value) =>
    change(() => {
      rule[key] = value;
    });
  const choices = (options) => ({ choices: options });
  if (sweep)
    fields.append(
      field(
        "Flash target",
        "select",
        rule.target ?? "layer",
        (v) => set("target", v),
        choices([
          ["lit", "Lit sweep only"],
          ["layer", "Entire layer"],
        ]),
      ),
    );
  if (sweep && !hasFill && rule.target === "lit")
    fields.append(
      uiText(
        "p",
        "Select a display with sweep fill or flash the entire layer.",
      ),
    );
  fields.append(
    field(
      "Flash reading",
      "select",
      rule.reading,
      (v) => set("reading", v),
      choices([
        ["layer", "Layer reading"],
        sharedReadingChoice(),
        ...readingChoices.slice(1),
      ]),
    ),
    field(
      "Flash condition",
      "select",
      rule.direction,
      (v) => set("direction", v),
      choices([
        ["above", "At or above"],
        ["below", "At or below"],
      ]),
    ),
    field(
      "Flash threshold",
      "number",
      rule.threshold,
      (v) => set("threshold", v),
      { min: -thresholdMax, max: thresholdMax, step: 0.01 },
    ),
    field(
      "Flash mode",
      "select",
      rule.mode,
      (v) => set("mode", v),
      choices([
        ["color", "Normal and alert color"],
        ["off", "On and off"],
      ]),
    ),
    field(
      "Flashes per second",
      "select",
      String(rule.rate),
      (v) => set("rate", Number(v)),
      choices(flashRates.map((rate) => [String(rate), String(rate)])),
    ),
  );
  if (rule.mode === "color")
    fields.append(
      field("Flash color", "color", rule.color, (v) => set("color", v)),
    );
  fields.append(
    uiText(
      "p",
      "Use Run sweep to see the flash. Paused and reduced-motion previews stay steady.",
    ),
  );
}

function inspector() {
  const ins = $("inspector"),
    binding = $("binding"),
    p = $("properties"),
    w = picked();
  ins.replaceChildren();
  binding.replaceChildren();
  p.replaceChildren();
  binding.hidden = true;
  if (!preview && activeMarker()) {
    const fields = document.createElement("div");
    fields.className = "fields";
    ins.append(uiText("h2", "Selected marker"), fields);
    fields.append(
      button(
        w.type === "sweep" ? "Select parent sweep" : "Select parent arc",
        () => {
          selectLayer(w);
          render();
        },
      ),
    );
    markerFields(w, fields);
  } else if (!preview && activeTick()) {
    tickFields(w, ins, selectedPart);
  } else if (!preview && selected.size > 1) {
    const layers = selection(),
      box = bounds(layers),
      width = box.right - box.left,
      height = box.bottom - box.top;
    const controls = document.createElement("div");
    controls.className = "fields";
    const hidden = layers.filter((w) => w.hidden).length;
    const hint = uiText(
      "p",
      hidden
        ? `${hidden} hidden. The fields below resize all selected layers. Canvas handles resize visible layers only.`
        : "Drag the right or bottom handle to resize along one axis. Hold Shift to keep the ratio.",
    );
    hint.className = "muted";
    controls.append(
      field("Lock aspect ratio", "checkbox", lockRatio, (v) => {
        lockRatio = v;
      }),
      field(
        "Selection width",
        "number",
        num(width),
        (v) =>
          change(() => scaleSelection(layers, box, v / width, 1, lockRatio)),
        { min: 2, max: positionMax, step: 0.01 },
      ),
      field(
        "Selection height",
        "number",
        num(height),
        (v) =>
          change(() =>
            scaleSelection(
              layers,
              box,
              lockRatio ? v / height : 1,
              v / height,
              lockRatio,
            ),
          ),
        { min: 2, max: positionMax, step: 0.01 },
      ),
      field(
        "Rotate selection by (°)",
        "number",
        0,
        (v) =>
          change(() =>
            rotateSelection(
              clone(layers),
              { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 },
              v,
            ),
          ),
        { min: -180, max: 180, step: 0.25 },
      ),
    );
    ins.append(
      uiText("h2", `${layers.length} layers selected`),
      hint,
      controls,
    );
  } else if (preview || !w) {
    ins.append(
      uiText("h2", preview ? "Instance preview" : "Nothing selected"),
      uiText(
        "p",
        preview
          ? "Change these controls to test a copy without editing the original."
          : "Choose a drawing tool, or select a layer on the canvas.",
      ),
    );
  } else {
    ins.append(uiText("h2", "Selected layer"));
    const fields = document.createElement("div");
    fields.className = "fields";
    ins.append(fields);
    const set = (key, value) =>
      change(() => {
        w[key] = value;
      });
    const amount = (name, key, min, max, step = 1) =>
      field(name, "number", w[key], (v) => set(key, v), { min, max, step });
    scaleFields(w, fields, set);
    flashFields(w, fields);
    fields.append(
      field("Layer name", "text", w.name, (v) => set("name", v || "Layer")),
      field("Show layer", "checkbox", !w.hidden, (v) => set("hidden", !v)),
      amount("Opacity (%)", "opacity", 0, 100, 0.25),
      amount("Border width", "borderWidth", 0, styleMax, 0.25),
      field("Border color", "color", w.borderColor, (v) =>
        set("borderColor", v),
      ),
      amount("Rotation (°)", "rotation", -180, 180, 0.25),
    );
    if (w.type === "ticks")
      fields.append(
        field(
          "Tick layout",
          "select",
          w.tickLayout,
          (v) => {
            if (v === w.tickLayout) return;
            change(() => {
              const other =
                w.tickStoredRy ??
                (v === "line" ? Math.max(12, w.size * 0.85) : w.rx);
              w.tickStoredRy = w.ry;
              w.ry = num(limit(other, radiusMin, radiusMax));
              w.tickLayout = v;
            });
          },
          {
            choices: [
              ["line", "Row"],
              ["arc", "Arc"],
            ],
          },
        ),
      );
    const groups = [
      [
        amount("X", "x", -positionMax, positionMax, 0.5),
        amount("Y", "y", -positionMax, positionMax, 0.5),
      ],
    ];
    if (curved(w)) {
      fields.append(
        field(
          "Radius",
          "number",
          w.rx === w.ry ? w.rx : "",
          (v) =>
            change(() => {
              w.rx = w.ry = v;
            }),
          { min: radiusMin, max: radiusMax, step: 0.01 },
        ),
      );
      groups.push([
        amount("Radius X", "rx", radiusMin, radiusMax, 0.01),
        amount("Radius Y", "ry", radiusMin, radiusMax, 0.01),
      ]);
    } else if (linearLayer(w)) {
      fields.append(
        field("Length (px)", "number", num(w.rx * 2), (v) => set("rx", v / 2), {
          min: radiusMin * 2,
          max: radiusMax * 2,
          step: 0.01,
        }),
      );
    } else if (w.type === "ticks") {
      groups.push([
        field("Row length", "number", num(w.rx * 2), (v) => set("rx", v / 2), {
          min: radiusMin * 2,
          max: radiusMax * 2,
          step: 0.01,
        }),
        field("Row height", "number", num(w.ry * 2), (v) => set("ry", v / 2), {
          min: radiusMin * 2,
          max: radiusMax * 2,
          step: 0.01,
        }),
      ]);
    } else if (w.type === "image") {
      groups.push(
        ["Width", "Height"].map((name, i) => {
          const key = i ? "ry" : "rx";
          return field(
            `Image ${name.toLowerCase()}`,
            "number",
            num(w[key] * 2),
            (v) => set(key, v / 2),
            { min: radiusMin * 2, max: radiusMax * 2, step: 0.01 },
          );
        }),
      );
    } else if (w.type !== "text")
      groups.push([
        amount("Half width", "rx", radiusMin, radiusMax, 0.5),
        amount("Half height", "ry", radiusMin, radiusMax, 0.5),
      ]);
    for (const pair of groups) {
      const group = document.createElement("div");
      group.className = "pair";
      group.append(...pair);
      fields.append(group);
    }
    if (curved(w)) {
      fields.append(
        field(
          "Start angle",
          "number",
          w.start,
          (v) =>
            change(() => {
              w.start = v;
              w.end = limit(w.end, v + 1, v + 360);
            }),
          { min: -360, max: 360, step: 0.25 },
        ),
        amount("Max end angle", "end", w.start + 1, w.start + 360, 0.25),
      );
    }
    if (w.type === "text")
      fields.append(
        amount("Text size", "size", textMin, textMax, 0.25),
        field("Text", "text", w.text, (v) => set("text", v)),
      );
    if (w.type === "rect" || w.type === "ellipse") {
      const color = w.accent ? effective().accent : w.color,
        outline = hasShapeOutline(w);
      const setFill = (enabled, pickedColor = w.fillColor) =>
        change(() => {
          w.shapeOutline = hasShapeOutline(w);
          w.fill = enabled;
          w.fillColor = pickedColor;
        });
      fields.append(
        field("Fill shape", "checkbox", w.fill, (v) => setFill(v)),
        field("Fill color", "color", w.fillColor ?? color, (v) =>
          setFill(true, v),
        ),
      );
      if (w.fillColor != null)
        fields.append(
          button("Use layer color for fill", () => set("fillColor", null)),
        );
      fields.append(
        field("Show outline", "checkbox", outline, (v) =>
          set("shapeOutline", v),
        ),
        field("Outline color", "color", w.outlineColor ?? color, (v) =>
          change(() => {
            w.shapeOutline = true;
            w.outlineColor = v;
          }),
        ),
      );
      if (w.outlineColor != null)
        fields.append(
          button("Use layer color for outline", () =>
            set("outlineColor", null),
          ),
        );
      if (outline)
        fields.append(
          amount("Stroke width", "stroke", strokeMin, strokeMax, 0.25),
        );
    }
    if (w.type === "rect" || w.type === "image")
      fields.append(amount("Corner radius", "corner", 0, styleMax, 0.25));
    if (isSvgImage(w)) editSvgPaths(w, fields);
    if (w.type === "ticks") {
      fields.append(
        amount("Scale divisions", "count", 2, 24),
        field("Tick shape", "select", w.tickShape, (v) => set("tickShape", v), {
          choices: tickShapes,
        }),
        field(
          "Tick width",
          "number",
          w.tickWidth ?? w.stroke,
          (v) => set("tickWidth", v),
          { min: strokeMin, max: styleMax, step: 0.25 },
        ),
        field(
          "Tick height",
          "number",
          w.tickHeight ?? num((w.size * 10) / 22),
          (v) => set("tickHeight", v),
          { min: strokeMin, max: styleMax, step: 0.25 },
        ),
      );
      if (["bar", "point", "trapezoid"].includes(w.tickShape))
        fields.append(
          amount("Tick corner radius", "tickCorner", 0, styleMax, 0.25),
        );
      if (w.tickShape === "trapezoid")
        fields.append(
          amount("Tick tip width (%)", "tickTipWidth", 5, 100, 0.25),
        );
      if (w.tickShape === "line")
        fields.append(
          field("Tick caps", "select", w.cap, (v) => set("cap", v), {
            choices: capChoices,
          }),
        );
      fields.append(
        field(
          "Custom major values",
          "text",
          w.tickMarks.join(", "),
          (text) => {
            const parts = text
              .trim()
              .split(/[\s,]+/)
              .filter(Boolean)
              .map(Number);
            if (
              parts.length > 24 ||
              parts.some((v) => !inRange(v, -positionMax, positionMax))
            ) {
              message(
                "Enter up to 24 numeric tick values, separated by commas.",
              );
              inspector();
              return;
            }
            set(
              "tickMarks",
              [...new Set(parts)].sort((a, b) => a - b),
            );
          },
          { max: 300, placeholder: "Auto, or e.g. 50, 100, 130" },
        ),
        amount("Minor ticks per gap", "minorTicks", 0, 6),
      );
      if (w.minorTicks > 0)
        fields.append(
          field(
            "Minor tick width",
            "number",
            w.minorWidth ?? num((w.tickWidth ?? w.stroke) * 0.6),
            (v) => set("minorWidth", v),
            { min: strokeMin, max: styleMax, step: 0.25 },
          ),
          field(
            "Minor tick height",
            "number",
            w.minorHeight ?? num((w.tickHeight ?? (w.size * 10) / 22) * 0.55),
            (v) => set("minorHeight", v),
            { min: strokeMin, max: styleMax, step: 0.25 },
          ),
        );
      fields.append(uiText("strong", "All ticks"));
      tickAppearance(w, fields, "all");
      fields.append(button("Select major ticks", () => selectPart(w, "major")));
      if (w.minorTicks > 0)
        fields.append(
          button("Select minor ticks", () => selectPart(w, "minor")),
        );
      const count = marksFor(w, tickRange(w)).length;
      if (count > 0)
        fields.append(
          button("Select first tick", () => selectPart(w, "first")),
        );
      if (count > 1)
        fields.append(button("Select last tick", () => selectPart(w, "last")));
    }
    if (w.type === "line")
      fields.append(
        amount("Stroke width", "stroke", strokeMin, strokeMax, 0.25),
        field("Line caps", "select", w.cap, (v) => set("cap", v), {
          choices: capChoices,
        }),
      );
    if (sweepLayer(w)) {
      const linear = w.type === "sweep";
      fields.append(
        field(
          linear ? "Sweep display" : "Arc display",
          "select",
          w.arcDisplay,
          (v) => set("arcDisplay", v),
          { choices: linear ? linearDisplays : arcDisplays },
        ),
      );
      const opacityHint = uiText(
        "p",
        "Layer opacity affects everything. Sweep, band, track, and marker opacity apply only to those parts.",
      );
      opacityHint.className = "muted";
      fields.append(opacityHint);
      if (sweepDisplays.has(w.arcDisplay))
        fields.append(
          amount("Sweep opacity (%)", "sweepOpacity", 0, 100, 0.25),
        );
      if (linear) {
        fields.append(
          amount("Segments", "segments", 1, 64),
          field("Show unlit track", "checkbox", w.showTrack, (v) =>
            set("showTrack", v),
          ),
        );
        if (w.showTrack)
          fields.append(
            field("Track color", "color", w.trackColor, (v) =>
              set("trackColor", v),
            ),
            amount("Track opacity (%)", "trackOpacity", 0, 100, 0.25),
          );
        if (w.segments > 1)
          fields.append(
            amount("Segment gap (px)", "segmentGap", 0, styleMax, 0.25),
          );
      }
      if (linear || sweepDisplays.has(w.arcDisplay))
        fields.append(
          amount("Stroke width", "stroke", strokeMin, strokeMax, 0.25),
        );
      if (
        linear ||
        sweepDisplays.has(w.arcDisplay) ||
        (needleDisplays.has(w.arcDisplay) && w.needleShape === "line")
      )
        fields.append(
          field("Line caps", "select", w.cap, (v) => set("cap", v), {
            choices: capChoices,
          }),
        );
      if (needleDisplays.has(w.arcDisplay)) {
        fields.append(
          field(
            "Needle shape",
            "select",
            w.needleShape,
            (v) => set("needleShape", v),
            { choices: needleShapes },
          ),
          field(
            "Needle length",
            "number",
            w.needleLength ?? num(Math.max(1, Math.min(w.rx, w.ry) * 0.82)),
            (v) => set("needleLength", v),
            { min: strokeMin, max: styleMax, step: 0.25 },
          ),
          amount("Needle width", "needleWidth", strokeMin, styleMax, 0.25),
          amount("Needle tail", "needleTail", 0, styleMax, 0.25),
        );
        if (w.needleShape !== "line")
          fields.append(
            amount("Needle corner radius", "needleCorner", 0, styleMax, 0.25),
          );
      }
      if (markerDisplays.has(w.arcDisplay)) {
        fields.append(button("Select marker", () => selectPart(w, "marker")));
        markerFields(w, fields);
      }
      editZones(w, fields);
    }
    if (w.type !== "image")
      fields.append(
        field("Layer color", "color", w.color, (v) =>
          change(() => {
            w.color = v;
            w.accent = false;
          }),
        ),
        field("Use accent property", "checkbox", w.accent, (v) =>
          set("accent", v),
        ),
      );
    if (bindable(w)) {
      binding.hidden = false;
      const title = {
          arc: "End angle binding",
          sweep: "Sweep binding",
          text: "Text binding",
          ticks: "Scale binding",
        }[w.type],
        source = layerReading(w);
      const limits = scaleLimitsKey(w);
      const selectedRange = isReading(source)
        ? limits
          ? layerScaleRange(w)
          : range(source)
        : null;
      const span = selectedRange
        ? `${readingFormat(source, selectedRange.min, true)} to ${readingFormat(source, selectedRange.max, true)}`
        : null;
      const hint = uiText(
        "p",
        w.type === "text"
          ? "Show the current reading as text."
          : span
            ? `Use the ${span} range.`
            : "Choose a reading to use its default range.",
      );
      hint.className = "muted";
      binding.append(
        uiText("h2", title),
        hint,
        field(
          "Reading",
          "select",
          w.reading,
          (v) => {
            followReading(v);
            change(() => {
              if (limits && resolveReading(v) !== layerReading(w))
                w[limits] = null;
              w.reading = v;
            });
          },
          { choices: [sharedReadingChoice(), ...readingChoices] },
        ),
      );
      if (w.type === "text" && selectedRange?.unit)
        binding.append(
          field("Show unit", "checkbox", w.showUnit, (v) => set("showUnit", v)),
        );
      if (w.type === "text") editTextColors(w, binding);
    }
  }
  const heading = uiText(
    "h2",
    preview ? "Instance overrides" : "Component properties",
  );
  const hint = uiText(
    "p",
    preview
      ? "Overrides apply only to this preview."
      : "Layers set to Component default use this reading. Other bindings stay unchanged.",
  );
  hint.className = "muted";
  const controls = document.createElement("div");
  controls.className = "fields";
  const model = effective();
  const setProp = (k, v) =>
    preview
      ? ((overrides[k] = v), render())
      : change(() => {
          doc.props[k] = v;
        });
  controls.append(
    field(
      "Default reading",
      "select",
      model.defaultReading,
      (v) => {
        const retargeted = doc.layers.some(
          (w) =>
            w.reading === componentReading ||
            w.colorReading === componentReading,
        );
        selectedPart = null;
        followReading(v);
        setProp("defaultReading", v);
        if (retargeted)
          message(
            "Review custom tick values, sweep ranges, color thresholds, bands, and fixed unit text after changing the reading.",
          );
      },
      { choices: readingChoices },
    ),
  );
  if (!preview) {
    const source = model.defaultReading;
    const matching = doc.layers.filter(
      (w) =>
        bindable(w) &&
        (w.reading === source ||
          (w.type === "text" && w.colorReading === source)),
    );
    if (isReading(source) && matching.length)
      controls.append(
        button("Link matching layers to default", () => {
          change(() => {
            for (const w of matching) {
              if (w.reading === source) w.reading = componentReading;
              if (w.type === "text" && w.colorReading === source)
                w.colorReading = componentReading;
            }
          });
          message(
            `Linked ${matching.length} ${matching.length === 1 ? "layer" : "layers"} to the default reading.`,
          );
        }),
      );
    const duplicate = button("Duplicate component", duplicateComponent);
    duplicate.disabled = !doc.layers.length;
    controls.append(duplicate);
  }
  controls.append(
    field("Accent color", "color", model.accent, (v) => setProp("accent", v)),
  );
  if (
    model.defaultReading === "rpm" ||
    doc.layers.some(
      (w) =>
        layerReading(w) === "rpm" ||
        (w.type === "text" && colorSource(w) === "rpm"),
    )
  )
    controls.append(
      field(
        "RPM limit",
        "number",
        model.rpmLimit,
        (v) => setProp("rpmLimit", Math.round(v)),
        { min: 1000, max: 20000 },
      ),
    );
  controls.append(
    field("Show readout", "checkbox", model.showReadout, (v) =>
      setProp("showReadout", v),
    ),
  );
  if (preview)
    controls.append(
      button("Reset overrides", () => {
        overrides = clone(doc.props);
        followReading(doc.props.defaultReading);
        render();
      }),
    );
  p.append(heading, hint, controls);
}
function layerList() {
  const list = $("layers");
  list.replaceChildren();
  for (const w of [...doc.layers].reverse()) {
    const row = document.createElement("div");
    row.className = "layer-row";
    row.classList.toggle("layer-hidden", w.hidden);
    const b = button(`${glyph[w.type]} ${w.name}`, (e) => {
      selectLayer(w, e.shiftKey || e.ctrlKey || e.metaKey);
      tool = "select";
      render();
    });
    b.className = "layer-name";
    b.setAttribute("aria-pressed", String(selected.has(w.id)));
    b.disabled = preview;
    const eye = button("", (e) => {
      change(() => {
        w.hidden = !w.hidden;
      });
      if (e.detail === 0) $(eye.id)?.focus();
    });
    eye.id = `visible-${w.id}`;
    eye.className = "visibility";
    eye.disabled = preview;
    const label = `${w.hidden ? "Show" : "Hide"} layer: ${w.name}`;
    eye.title = label;
    eye.setAttribute("aria-label", label);
    const icon = element(
      "svg",
      {
        viewBox: "0 0 24 24",
        width: 16,
        height: 16,
        "aria-hidden": "true",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": 1.7,
        "stroke-linecap": "round",
      },
      eye,
    );
    element(
      "path",
      { d: "M2 12s3.7-6 10-6 10 6 10 6-3.7 6-10 6S2 12 2 12Z" },
      icon,
    );
    element("circle", { cx: 12, cy: 12, r: 2.5 }, icon);
    if (w.hidden) element("path", { d: "M3 3l18 18" }, icon);
    row.append(b, eye);
    list.append(row);
  }
  if (!list.childElementCount) {
    const hint = uiText("p", "No layers yet");
    hint.className = "muted";
    list.append(hint);
  }
  const i = doc.layers.indexOf(picked());
  const part = partSelected();
  $("delete").disabled = !selected.size || preview || part;
  $("duplicate").disabled =
    !selected.size || doc.layers.length + selected.size > 40 || preview || part;
  $("raise").disabled = i < 0 || i === doc.layers.length - 1 || preview || part;
  $("lower").disabled = i <= 0 || preview || part;
  $("select-all").disabled = !doc.layers.some((w) => !w.hidden) || preview;
}
function libraryList() {
  const host = $("library");
  host.replaceChildren();
  for (const entry of library) {
    const row = document.createElement("div");
    row.className = "library-row";
    const b = button(entry.name, () => {
      stop();
      change(() => {
        doc = clone(entry);
        selected.clear();
        selectedPart = null;
        preview = false;
        overrides = null;
        view = null;
        tool = "select";
        followReading(doc.props.defaultReading);
      });
      message(`Opened ${entry.name}.`);
    });
    b.className = "library-name";
    b.setAttribute("aria-current", String(doc.id === entry.id));
    const remove = button("", (e) => {
      const index = library.findIndex((item) => item.id === entry.id);
      if (index < 0) return;
      const [removed] = library.splice(index, 1);
      lastRemoved = { entry: removed, index };
      const saved = storeLibrary();
      libraryList();
      message(
        saved
          ? `Removed ${removed.name} from My library. Undo removal to restore it.`
          : `Removed ${removed.name} for this tab only. Browser storage is unavailable.`,
      );
      if (e.detail === 0) $("undo-remove").focus();
    });
    remove.className = "library-remove";
    remove.title = `Remove ${entry.name} from My library`;
    remove.setAttribute("aria-label", `Remove saved component: ${entry.name}`);
    const icon = element(
      "svg",
      {
        viewBox: "0 0 24 24",
        width: 15,
        height: 15,
        "aria-hidden": "true",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": 1.8,
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      },
      remove,
    );
    element(
      "path",
      { d: "M4 7h16m-12 0V4h8v3m2 0-1 13H7L6 7m4 4v5m4-5v5" },
      icon,
    );
    row.append(b, remove);
    host.append(row);
  }
  if (!host.childElementCount) {
    const hint = uiText("p", "No saved components");
    hint.className = "muted";
    host.append(hint);
  }
  $("export").disabled = !library.length;
  $("undo-remove").hidden = !lastRemoved;
}
const toolText = {
  select:
    "Click a layer or drag from empty space to select a box. Shift-click adds or removes layers.",
  area: "Drag a box around layers to select them. Hold Shift to add to the current selection.",
  ellipse: "Drag to draw an ellipse. Hold Shift for a circle.",
  arc: "Drag to draw an arc. Hold Shift for a circular arc.",
  rect: "Drag to draw a rectangle. Hold Shift for a square.",
  ticks:
    "Drag to set the scale size. The inspector sets the angles and number of divisions.",
  text: "Click the canvas to place text. Edit or bind it in the inspector.",
  line: "Drag from the start to the end. Hold Shift to snap the angle.",
  sweep:
    "Drag from the minimum end to the maximum end. Hold Shift to snap the angle.",
};
function setTool(next) {
  tool = next;
  for (const b of document.querySelectorAll("[data-tool]")) {
    b.setAttribute("aria-pressed", String(b.dataset.tool === tool));
    b.disabled = preview;
  }
  svg.classList.toggle("drawing", tool !== "select" && !preview);
  $("tool-hint").textContent =
    (preview ? "Scrub a reading to test this copy." : toolText[tool]) +
    " Pinch or Ctrl-scroll to zoom. Scroll when zoomed in, or hold Space and drag to pan.";
  paint();
}
function render() {
  $("component-name").value = doc.name;
  $("component-name").disabled = preview;
  $("preview").textContent = preview ? "Back to editor" : "Preview instance";
  $("preview").setAttribute("aria-pressed", String(preview));
  $("canvas-label").textContent = preview
    ? "Instance preview"
    : "Component canvas";
  $("guides").disabled = preview;
  $("guides").setAttribute("aria-pressed", String(guidesOn));
  for (const key of ["width", "height"]) {
    const field = $(`artboard-${key}`);
    field.value = doc.artboard[key];
    field.disabled = preview;
  }
  $("undo").disabled = !past.length || preview;
  $("redo").disabled = !future.length || preview;
  $("save").disabled = preview || !doc.layers.length;
  $("upload-image").disabled = preview || doc.layers.length >= 40;
  setTool(tool);
  layerList();
  inspector();
  libraryList();
}
function snapshot() {
  return { doc: clone(doc), selected: [...selected], selectedPart };
}
function restore(entry) {
  doc = entry.doc;
  selectedPart = entry.selectedPart;
  selected.clear();
  for (const id of entry.selected) selected.add(id);
  pruneSelection();
  render();
}
function checkpoint(previous) {
  past.push(previous);
  if (past.length > 40) past.shift();
  future = [];
}
function change(fn) {
  const before = snapshot();
  fn();
  if (JSON.stringify(before.doc) !== JSON.stringify(doc)) checkpoint(before);
  render();
}
$("guides").onclick = () => {
  guidesOn = !guidesOn;
  $("guides").setAttribute("aria-pressed", String(guidesOn));
};
function translateSelection(originals, dx, dy) {
  if (!originals.length) return;
  const minX = Math.min(...originals.map((item) => item.x)),
    maxX = Math.max(...originals.map((item) => item.x));
  const minY = Math.min(...originals.map((item) => item.y)),
    maxY = Math.max(...originals.map((item) => item.y));
  const tx = limit(dx, -positionMax - minX, positionMax - maxX),
    ty = limit(dy, -positionMax - minY, positionMax - maxY);
  for (const source of originals) {
    const target = doc.layers.find((item) => item.id === source.id);
    target.x = num(source.x + tx);
    target.y = num(source.y + ty);
  }
}
function canvasPoint(x, y) {
  return new DOMPoint(x, y).matrixTransform(svg.getScreenCTM().inverse());
}
function position(e) {
  const p = canvasPoint(e.clientX, e.clientY);
  return {
    x: num(limit(p.x, -positionMax, positionMax)),
    y: num(limit(p.y, -positionMax, positionMax)),
  };
}
function panCanvas(dx, dy) {
  const current = view ?? fitView(),
    a = canvasPoint(0, 0),
    b = canvasPoint(dx, dy);
  view = { ...current, x: current.x + b.x - a.x, y: current.y + b.y - a.y };
  applyView(view);
}
function zoomCanvas(factor, before, after = before) {
  if (gesture || pan || !Number.isFinite(factor) || factor <= 0) return;
  const current = view ?? fitView(),
    zoom = limit(current.zoom * factor, 0.5, 8),
    scale = current.zoom / zoom;
  const p = canvasPoint(before.x, before.y),
    q = canvasPoint(after.x, after.y);
  view = {
    x: p.x - (q.x - current.x) * scale,
    y: p.y - (q.y - current.y) * scale,
    width: current.width * scale,
    height: current.height * scale,
    zoom,
  };
  paint();
}
function zoomAtCenter(factor) {
  const box = svg.getBoundingClientRect();
  zoomCanvas(factor, {
    x: box.left + box.width / 2,
    y: box.top + box.height / 2,
  });
}
$("zoom-in").onclick = () => zoomAtCenter(1.25);
$("zoom-out").onclick = () => zoomAtCenter(1 / 1.25);
$("zoom-fit").onclick = () => {
  view = null;
  paint();
};
const stage = svg.closest(".stage");
new ResizeObserver(() => {
  if (gesture || pan || pinching) return;
  if (view) {
    const fit = fitView(),
      width = fit.width / view.zoom,
      height = fit.height / view.zoom;
    view = {
      ...view,
      x: view.x + (view.width - width) / 2,
      y: view.y + (view.height - height) / 2,
      width,
      height,
    };
  }
  paint();
}).observe(svg);
stage.addEventListener(
  "wheel",
  (e) => {
    const zoom = e.ctrlKey || e.metaKey;
    if (!zoom && (gesture || pan || !(view?.zoom > 1))) return;
    e.preventDefault();
    const unit =
        e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? svg.clientHeight : 1,
      dx = e.deltaX * unit,
      dy = e.deltaY * unit;
    if (zoom)
      zoomCanvas(Math.exp(limit(-dy * 0.003, -1, 1)), {
        x: e.clientX,
        y: e.clientY,
      });
    else if (!pinching)
      panCanvas(e.shiftKey && !dx ? dy : dx, e.shiftKey && !dx ? 0 : dy);
  },
  { passive: false },
);
let safariScale = 1;
stage.addEventListener(
  "gesturestart",
  (e) => {
    e.preventDefault();
    safariScale = 1;
  },
  { passive: false },
);
stage.addEventListener(
  "gesturechange",
  (e) => {
    e.preventDefault();
    if (pinching || !e.scale) return;
    if (Number.isFinite(e.clientX) && Number.isFinite(e.clientY))
      zoomCanvas(e.scale / safariScale, { x: e.clientX, y: e.clientY });
    else zoomAtCenter(e.scale / safariScale);
    safariScale = e.scale;
  },
  { passive: false },
);
stage.addEventListener("gestureend", (e) => e.preventDefault(), {
  passive: false,
});
function touchView() {
  if (touches.size < 2) return null;
  const [a, b] = touches.values();
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
  };
}
function cancelGesture() {
  if (gesture) {
    const { previous } = gesture;
    gesture = null;
    restore(previous);
  }
}
function forgetTouch(e) {
  if (e.pointerType !== "touch") return false;
  const wasPinching = pinching;
  touches.delete(e.pointerId);
  pinch = touchView();
  if (!touches.size) pinching = false;
  return wasPinching;
}
function lineEnd(w, sign) {
  const offset = rotatedOffset(w.rx * sign, 0, w.rotation);
  return { x: w.x + offset.x, y: w.y + offset.y };
}
function setLine(w, fixed, dragged, snap, reverse = false) {
  const dx = dragged.x - fixed.x,
    dy = dragged.y - fixed.y,
    distance = Math.hypot(dx, dy);
  let angle =
    distance > 0
      ? (Math.atan2(dy, dx) * 180) / Math.PI
      : w.rotation + (reverse ? 180 : 0);
  if (snap) angle = Math.round(angle / 15) * 15;
  const half = limit(distance / 2, radiusMin, radiusMax),
    offset = rotatedOffset(half, 0, angle);
  w.x = num(limit(fixed.x + offset.x, -positionMax, positionMax));
  w.y = num(limit(fixed.y + offset.y, -positionMax, positionMax));
  w.rx = num(half);
  w.ry = radiusMin;
  w.rotation = signedAngle(angle + (reverse ? 180 : 0));
}
function finishPan(e) {
  if (pan?.id !== e.pointerId) return false;
  pan = null;
  svg.classList.remove("panning");
  return true;
}
svg.addEventListener("auxclick", (e) => {
  if (e.button === 1) e.preventDefault();
});
svg.addEventListener("lostpointercapture", finishPan);
svg.onpointerdown = (e) => {
  if (
    e.pointerType === "mouse" &&
    !gesture &&
    !pan &&
    (e.button === 1 || (e.button === 0 && spaceDown))
  ) {
    e.preventDefault();
    pan = { id: e.pointerId, x: e.clientX, y: e.clientY };
    svg.setPointerCapture(e.pointerId);
    svg.classList.add("panning");
    return;
  }
  if (pan) return;
  if (e.pointerType === "touch") {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    svg.setPointerCapture(e.pointerId);
    if (touches.size >= 2) {
      pinching = true;
      cancelGesture();
      pinch = touchView();
    }
    if (pinching) return;
  }
  if (e.button !== 0 || preview || gesture) return;
  const p = position(e),
    handle = e.target.closest("[data-handle]")?.dataset.handle;
  if (tool === "select" || tool === "area") {
    const id = e.target.closest("[data-layer]")?.dataset.layer,
      hit = doc.layers.find((w) => w.id === id);
    const extend = e.shiftKey || e.ctrlKey || e.metaKey;
    if (tool === "area" || (!handle && !hit)) {
      gesture = {
        id: e.pointerId,
        mode: "area",
        p,
        clientX: e.clientX,
        clientY: e.clientY,
        extend,
        hit: hit ?? interiorHit(p),
        previous: snapshot(),
      };
    } else {
      if (!handle) {
        if (extend) {
          selectLayer(hit, true);
          render();
          return;
        }
        const tick = e.target.closest("[data-tick-key]"),
          label = e.target.closest("[data-tick-label-key]");
        if (tick || label) {
          selectPart(hit, tick?.dataset.tickKey ?? label.dataset.tickLabelKey);
          return;
        }
        if (e.target.closest("[data-marker]")) {
          selectPart(hit, "marker");
          return;
        }
        if (partSelected() || !selected.has(hit.id)) selectLayer(hit);
      }
      const layers = selection().filter(visible);
      if (!layers.length) {
        render();
        return;
      }
      gesture = {
        id: e.pointerId,
        mode: handle ?? "move",
        p,
        originals: clone(layers),
        box: bounds(layers),
        previous: snapshot(),
        alignment: !handle && guidesOn ? alignmentPlan(layers) : null,
      };
    }
  } else {
    if (doc.layers.length >= 40) {
      message("This prototype allows up to 40 layers.");
      return;
    }
    const previous = snapshot(),
      w = layer(tool, {
        ...p,
        ...(tool === "text" ? { rx: 40, ry: 15 } : { rx: 4, ry: 4 }),
        ...(tool === "arc" || tool === "sweep" ? { accent: true } : {}),
        ...(tool === "line" ? { stroke: 3, cap: "round" } : {}),
      });
    if (bindable(w) && w.type !== "text" && isReading(doc.props.defaultReading))
      w.reading = componentReading;
    if (linearLayer(w)) setLine(w, p, { x: p.x + 40, y: p.y }, false);
    doc.layers.push(w);
    selectLayer(w);
    gesture = {
      id: e.pointerId,
      mode: linearLayer(w) ? "draw-line" : tool === "text" ? "place" : "draw",
      p,
      originals: [clone(w)],
      previous,
    };
  }
  svg.setPointerCapture(e.pointerId);
  paint();
};
svg.onpointermove = (e) => {
  if (pan?.id === e.pointerId) {
    panCanvas(pan.x - e.clientX, pan.y - e.clientY);
    pan.x = e.clientX;
    pan.y = e.clientY;
    return;
  }
  if (touches.has(e.pointerId)) {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinching) {
      const next = touchView();
      if (next && pinch)
        zoomCanvas(next.distance / pinch.distance, pinch, next);
      pinch = next;
      return;
    }
  }
  if (e.pointerId !== gesture?.id) return;
  const { mode, p, originals, box } = gesture,
    next = position(e);
  if (mode === "area") {
    if (
      !box &&
      Math.hypot(e.clientX - gesture.clientX, e.clientY - gesture.clientY) < 4
    )
      return;
    gesture.box = fromCorners(p, next);
    paint();
    return;
  }
  const o = originals[0],
    w = picked(),
    dx = next.x - p.x,
    dy = next.y - p.y;
  if (mode === "draw-line") {
    setLine(w, p, next, e.shiftKey);
  } else if (mode === "line-start" || mode === "line-end") {
    const sign = mode === "line-start" ? -1 : 1,
      original = lineEnd(o, sign);
    setLine(
      w,
      lineEnd(o, -sign),
      { x: original.x + dx, y: original.y + dy },
      e.shiftKey,
      sign < 0,
    );
  } else if (mode === "draw") {
    const side = e.shiftKey ? Math.min(Math.abs(dx), Math.abs(dy)) : null;
    w.rx = num(limit((side ?? Math.abs(dx)) / 2, radiusMin, radiusMax));
    w.ry = num(limit((side ?? Math.abs(dy)) / 2, radiusMin, radiusMax));
    w.x = num(limit(p.x + (dx < 0 ? -1 : 1) * w.rx, -positionMax, positionMax));
    w.y = num(limit(p.y + (dy < 0 ? -1 : 1) * w.ry, -positionMax, positionMax));
  } else if (mode === "move") {
    const plan = gesture.alignment;
    if (plan && !e.altKey) {
      const tolerance = 6 * canvasUnit(),
        x = alignAxis(plan.moving.x, plan.targets.x, dx, tolerance),
        y = alignAxis(plan.moving.y, plan.targets.y, dy, tolerance);
      gesture.guides = { x: x.guide, y: y.guide };
      translateSelection(originals, x.delta, y.delta);
    } else {
      gesture.guides = null;
      translateSelection(originals, dx, dy);
    }
  } else if (mode === "rotate" || mode === "group-rotate") {
    const center =
      mode === "rotate"
        ? o
        : { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
    const angle = (q) =>
      (Math.atan2(q.y - center.y, q.x - center.x) * 180) / Math.PI;
    const delta = signedAngle(angle(next) - angle(p));
    rotateSelection(
      originals,
      center,
      e.shiftKey ? Math.round(delta / 15) * 15 : delta,
    );
  } else if (mode.startsWith("group-")) {
    const width = box.right - box.left,
      height = box.bottom - box.top;
    if (e.shiftKey || lockRatio) {
      const factor =
        1 +
        (mode === "group-x"
          ? dx / width
          : mode === "group-y"
            ? dy / height
            : (dx * width + dy * height) / (width * width + height * height));
      scaleSelection(originals, box, factor, factor, true);
    } else
      scaleSelection(
        originals,
        box,
        mode === "group-y" ? 1 : 1 + dx / width,
        mode === "group-x" ? 1 : 1 + dy / height,
      );
  } else if (mode === "size") {
    const delta = rotatedOffset(dx, dy, -o.rotation),
      uniform = e.shiftKey || w.type === "text";
    if (uniform) {
      const factor = limit(
        1 +
          (delta.x * o.rx + delta.y * o.ry) / (2 * (o.rx * o.rx + o.ry * o.ry)),
        Math.max(radiusMin / o.rx, radiusMin / o.ry, textMin / o.size),
        Math.min(radiusMax / o.rx, radiusMax / o.ry, textMax / o.size),
      );
      w.rx = num(o.rx * factor);
      w.ry = num(o.ry * factor);
      w.stroke = num(limit(o.stroke * factor, strokeMin, strokeMax));
      w.size = num(o.size * factor);
      scaleAppearance(w, o, factor, factor);
    } else {
      w.rx = num(limit(o.rx + delta.x / 2, radiusMin, radiusMax));
      w.ry = num(limit(o.ry + delta.y / 2, radiusMin, radiusMax));
    }
    const offset = rotatedOffset(w.rx - o.rx, w.ry - o.ry, o.rotation);
    w.x = num(limit(o.x + offset.x, -positionMax, positionMax));
    w.y = num(limit(o.y + offset.y, -positionMax, positionMax));
  } else if (mode === "start" || mode === "end") {
    const local = localPoint(next, w);
    const angle = num(
      (Math.atan2((local.y - w.y) / w.ry, (local.x - w.x) / w.rx) * 180) /
        Math.PI,
    );
    w[mode] = num(
      mode === "start"
        ? limit(
            around(angle, w.start),
            Math.max(-360, w.end - 360),
            Math.min(360, w.end - 1),
          )
        : limit(around(angle, w.end), w.start + 1, w.start + 360),
    );
  }
  paint();
};
svg.onpointerup = (e) => {
  if (finishPan(e) || forgetTouch(e) || e.pointerId !== gesture?.id) return;
  const { mode, previous, box, extend, hit, p } = gesture;
  gesture = null;
  if (mode === "area") {
    if (box) boxSelect(fromCorners(p, position(e)), extend || e.shiftKey);
    else selectLayer(hit, extend);
    tool = "select";
    render();
    return;
  }
  if (mode === "draw" || mode === "draw-line" || mode === "place")
    tool = "select";
  if (JSON.stringify(previous.doc) !== JSON.stringify(doc))
    checkpoint(previous);
  render();
};
function pruneSelection() {
  const ids = new Set(doc.layers.map((w) => w.id));
  for (const id of selected) if (!ids.has(id)) selected.delete(id);
}
svg.onpointercancel = (e) => {
  if (!finishPan(e) && !forgetTouch(e) && gesture?.id === e.pointerId)
    cancelGesture();
};
function stop() {
  if (animation !== null) {
    cancelAnimationFrame(animation);
    animation = null;
  }
  $("play").textContent = "Run sweep";
}
$("play").onclick = () => {
  if (animation !== null) {
    stop();
    paint();
    return;
  }
  $("play").textContent = "Stop sweep";
  const start = performance.now();
  function frame(now) {
    const phase = ((now - start) / 2400) % 2,
      { min, max, decimals } = range(simulation);
    samples[simulation] = Number(
      (min + (max - min) * (phase <= 1 ? phase : 2 - phase)).toFixed(decimals),
    );
    paint();
    animation = requestAnimationFrame(frame);
  }
  animation = requestAnimationFrame(frame);
};
$("sim-reading").replaceChildren(
  ...readingChoices.slice(1).map(([key, name]) => new Option(name, key)),
);
$("sim-reading").onchange = () => {
  followReading($("sim-reading").value);
  paint();
};
$("sim-value").oninput = () => {
  stop();
  samples[simulation] = $("sim-value").valueAsNumber;
  paint();
};
$("component-name").onchange = () => {
  const name = $("component-name").value.trim();
  change(() => {
    doc.name = name || "Untitled component";
  });
};
$("upload-image").onclick = () => $("image-file").click();
$("image-file").onchange = async () => {
  const file = $("image-file").files[0];
  $("image-file").value = "";
  if (!file || preview || doc.layers.length >= 40) return;
  const target = doc,
    svgFile = /\.svg$/i.test(file.name) || file.type === "image/svg+xml",
    format = svgFile ? "SVG" : "PNG";
  try {
    const image = await (svgFile ? readSvg(file) : readPng(file));
    if (target !== doc || preview || doc.layers.length >= 40) {
      message(`${format} not added because the editor changed. Try again.`);
      return;
    }
    const { width, height } = doc.artboard,
      scale = Math.min(
        svgFile ? Infinity : 1,
        (width * 0.75) / image.width,
        (height * 0.75) / image.height,
      );
    const w = layer("image", {
      name:
        file.name.replace(/\.(png|svg)$/i, "").slice(0, 60) ||
        `${format} image`,
      data: image.data,
      x: width / 2,
      y: height / 2,
      rx: num(Math.max(radiusMin, (image.width * scale) / 2)),
      ry: num(Math.max(radiusMin, (image.height * scale) / 2)),
    });
    change(() => {
      doc.layers.push(w);
      selectLayer(w);
      tool = "select";
    });
    message(`Added ${w.name} as an image layer (${format}).`);
  } catch (err) {
    message(`${format} not added: ${err.message}.`);
  }
};
for (const key of ["width", "height"]) {
  const field = $(`artboard-${key}`);
  field.onchange = () => {
    const v = field.valueAsNumber;
    if (!Number.isFinite(v)) {
      field.value = doc.artboard[key];
      return;
    }
    change(() => {
      doc.artboard[key] = Math.round(limit(v, artboardMin, artboardMax));
    });
  };
}
$("new").onclick = () => {
  stop();
  change(() => {
    doc = blank();
    tool = "select";
    selected.clear();
    selectedPart = null;
    preview = false;
    overrides = null;
    view = null;
  });
  message("Start with an ellipse, arc, or another drawing tool.");
};
$("undo").onclick = () => {
  if (past.length && !preview) {
    future.push(snapshot());
    restore(past.pop());
  }
};
$("redo").onclick = () => {
  if (future.length && !preview) {
    past.push(snapshot());
    restore(future.pop());
  }
};
$("preview").onclick = () => {
  preview = !preview;
  overrides = preview ? clone(doc.props) : null;
  view = null;
  tool = "select";
  followReading(effective().defaultReading);
  render();
};
for (const b of document.querySelectorAll("[data-tool]"))
  b.onclick = () => {
    if (activeTools.includes(b.dataset.tool)) setTool(b.dataset.tool);
  };
function reorder(offset) {
  change(() => {
    const i = doc.layers.indexOf(picked()),
      j = i + offset;
    if (i >= 0 && j >= 0 && j < doc.layers.length)
      [doc.layers[i], doc.layers[j]] = [doc.layers[j], doc.layers[i]];
  });
}
$("raise").onclick = () => reorder(1);
$("lower").onclick = () => reorder(-1);
$("select-all").onclick = () => {
  selectedPart = null;
  selected.clear();
  for (const w of doc.layers) if (!w.hidden) selected.add(w.id);
  tool = "select";
  render();
};
$("delete").onclick = () =>
  change(() => {
    doc.layers = doc.layers.filter((w) => !selected.has(w.id));
    selected.clear();
  });
$("duplicate").onclick = () => {
  if (partSelected()) return;
  const layers = selection();
  if (doc.layers.length + layers.length > 40) return;
  change(() => {
    selected.clear();
    for (const w of layers) {
      const copy = layer(w.type, {
        ...clone(w),
        id: crypto.randomUUID(),
        name: (w.name + " copy").slice(0, 60),
      });
      doc.layers.push(copy);
      selected.add(copy.id);
    }
  });
};
const toolKeys = {
  v: "select",
  m: "area",
  e: "ellipse",
  a: "arc",
  r: "rect",
  k: "ticks",
  t: "text",
  l: "line",
  s: "sweep",
};
const nudgeKeys = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};
const shortcutDialog = $("shortcuts");
$("shortcut-help").onclick = () => {
  if (!shortcutDialog.open) shortcutDialog.showModal();
};
$("close-shortcuts").onclick = () => shortcutDialog.close();
for (const [key, name] of Object.entries(toolKeys)) {
  const b = document.querySelector(`[data-tool="${name}"]`);
  b.setAttribute("aria-keyshortcuts", key.toUpperCase());
  b.title = `${b.textContent.trim()} (${key.toUpperCase()})`;
}
function releaseSpace() {
  spaceDown = false;
  svg.classList.remove("pan-ready");
}
window.addEventListener("keyup", (e) => {
  if (e.code === "Space") releaseSpace();
});
window.addEventListener("blur", releaseSpace);
window.addEventListener("keydown", (e) => {
  if (
    e.defaultPrevented ||
    e.isComposing ||
    shortcutDialog.open ||
    gesture ||
    e.altKey ||
    e.target.matches(".left,.right") ||
    e.target.closest("input,select,textarea,[contenteditable]")
  )
    return;
  const key = e.key.toLowerCase(),
    command = e.ctrlKey || e.metaKey;
  if (e.code === "Space" && !command && !e.target.closest("button,a")) {
    e.preventDefault();
    spaceDown = true;
    svg.classList.add("pan-ready");
    return;
  }
  if (!command && key === "?") {
    e.preventDefault();
    if (!e.repeat) $("shortcut-help").click();
    return;
  }
  if (preview) {
    if (e.key === "Escape") $("preview").click();
    return;
  }
  if (command) {
    const buttons = {
      a: "select-all",
      d: "duplicate",
      s: "save",
      z: e.shiftKey ? "redo" : "undo",
      y: "redo",
    };
    if (!Object.hasOwn(buttons, key) || (e.shiftKey && key !== "z")) return;
    e.preventDefault();
    if (!e.repeat) $(buttons[key]).click();
    return;
  }
  if (e.key === "Escape") {
    e.preventDefault();
    if (partSelected()) selectedPart = null;
    else selected.clear();
    tool = "select";
    render();
  } else if (e.key === "Delete" || e.key === "Backspace") {
    if (selected.size) {
      e.preventDefault();
      if (!e.repeat) $("delete").click();
    }
  } else if (key === "h" && !e.shiftKey && selected.size && !partSelected()) {
    e.preventDefault();
    if (e.repeat) return;
    const layers = selection(),
      hide = layers.some((w) => !w.hidden);
    change(() => {
      for (const w of layers) w.hidden = hide;
    });
  } else if (
    Object.hasOwn(nudgeKeys, e.key) &&
    selected.size &&
    !partSelected()
  ) {
    const [dx, dy] = nudgeKeys[e.key],
      step = e.shiftKey ? 10 : 1;
    e.preventDefault();
    change(() => translateSelection(selection(), dx * step, dy * step));
  } else if (Object.hasOwn(toolKeys, key) && !e.shiftKey && !e.repeat) {
    e.preventDefault();
    setTool(toolKeys[key]);
  }
});
function storeLibrary() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(library));
    return true;
  } catch {
    return false;
  }
}
try {
  library = readLibrary();
} catch {
  message("The previous test library could not be restored.");
}
$("undo-remove").onclick = () => {
  if (!lastRemoved) return;
  if (library.length >= 30) {
    message(
      "Undo removal needs a free slot. The library already contains 30 components.",
    );
    return;
  }
  const { entry, index } = lastRemoved;
  lastRemoved = null;
  library.splice(Math.min(index, library.length), 0, entry);
  const saved = storeLibrary();
  libraryList();
  message(
    saved
      ? `Restored ${entry.name} to My library.`
      : `Restored ${entry.name} for this tab only. Browser storage is unavailable.`,
  );
};
function saveComponent() {
  const i = library.findIndex((entry) => entry.id === doc.id);
  if (i >= 0) library[i] = clone(doc);
  else if (library.length < 30) library.push(clone(doc));
  else {
    message("The test library is limited to 30 components.");
    return;
  }
  if (lastRemoved?.entry.id === doc.id) lastRemoved = null;
  message(
    storeLibrary()
      ? `Saved ${doc.name} in this browser.`
      : "Saved for this tab only. Export a file to keep it.",
  );
  libraryList();
}
$("save").onclick = saveComponent;
function duplicateComponent() {
  if (preview || !doc.layers.length) return;
  if (library.length >= 30) {
    message("Duplicate component needs a free slot in My library.");
    return;
  }
  change(() => {
    const copy = clone(doc),
      used = new Set(library.map((entry) => entry.name));
    copy.id = crypto.randomUUID();
    let counter = 1;
    do {
      const suffix = counter === 1 ? " copy" : ` copy ${counter}`;
      copy.name = doc.name.slice(0, 60 - suffix.length) + suffix;
      counter++;
    } while (used.has(copy.name));
    for (const w of copy.layers) {
      const previousId = w.id;
      w.id = crypto.randomUUID();
      if (selected.delete(previousId)) selected.add(w.id);
    }
    doc = copy;
  });
  saveComponent();
}
$("export").onclick = () => {
  const blob = new Blob(
    [
      JSON.stringify({
        kind: componentLibraryKind,
        version: componentLibraryVersion,
        components: library,
      }),
    ],
    { type: "application/json" },
  );
  if (blob.size > maxLibraryBytes) {
    message(
      "This library exceeds 8 MiB. Remove or reduce images before exporting.",
    );
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "miatoff-prototype-library.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
};
function reportLibraryImport(text, failed = false) {
  const feedback = $("library-import-feedback");
  feedback.textContent = text;
  feedback.dataset.failed = String(failed);
  feedback.hidden = false;
  message(text);
}
function importLibrary(raw) {
  try {
    library.push(...libraryEntries(raw, library.length));
    const saved = storeLibrary();
    libraryList();
    reportLibraryImport(
      saved
        ? "Added the imported components to My library. Select one to open it."
        : "Added the imported components for this tab only. Browser storage is unavailable.",
    );
  } catch (err) {
    reportLibraryImport(`Import failed: ${err.message}.`, true);
  }
}
$("import").onclick = () => $("library-file").click();
$("library-file").onchange = async () => {
  const file = $("library-file").files[0];
  $("library-file").value = "";
  if (!file) return;
  try {
    if (file.size > maxLibraryBytes) throw Error("File exceeds 8 MiB");
    importLibrary(JSON.parse(await file.text()));
  } catch (err) {
    reportLibraryImport(`Import failed: ${err.message}.`, true);
  }
};
render();
window.addEventListener("storage", (event) => {
  if (event.key !== storageKey) return;
  try {
    library = readLibrary();
    libraryList();
  } catch {
    message("The component library could not be refreshed.");
  }
});
// The studio keeps the frame mounted so switching modes does not discard edits.
window.MiatOffComponentDesigner = Object.freeze({
  setActive(active) {
    if (!active) stop();
  },
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stop();
});
