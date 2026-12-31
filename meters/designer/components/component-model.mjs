// SPDX-License-Identifier: GPL-3.0-or-later
import { flashRates } from "./component-flash.mjs";
import { isReading } from "./prototype-readings.mjs";
import { validatePngDataURL, maxLibraryBytes } from "./prototype-png.mjs";
import { readSvgDataURL, svgPathInfo, svgPrefix } from "./prototype-svg.mjs";
import {
  componentLibraryKind,
  componentLibraryVersion,
} from "./library-format.mjs";
const glyph = {
  ellipse: "◯",
  arc: "◔",
  rect: "▢",
  ticks: "≡",
  text: "T",
  image: "▧",
  line: "╱",
  sweep: "▰",
};
const storageKey = "miatoff-component-prototype-library-v1";
const artboardMin = 32,
  artboardMax = 4096,
  positionMax = 16384,
  radiusMin = 1,
  radiusMax = 8192;
const strokeMin = 0.25,
  strokeMax = 2048,
  textMin = 1,
  textMax = 4096,
  styleMax = 4096;
const thresholdLimit = 8,
  thresholdMax = 1000000;
const tickShapes = [
  ["line", "Line"],
  ["bar", "Bar"],
  ["dot", "Dot"],
  ["point", "Triangle"],
  ["trapezoid", "Trapezoid"],
];
const needleShapes = [
  ["point", "Triangle"],
  ["diamond", "Diamond"],
  ["bar", "Bar"],
  ["line", "Line"],
];
const arcDisplays = [
  ["sweep", "Sweep"],
  ["needle", "Needle"],
  ["both", "Sweep and needle"],
  ["marker", "Moving marker"],
  ["sweep-marker", "Sweep and marker"],
];
const linearDisplays = arcDisplays.filter(
  ([key]) => key !== "needle" && key !== "both",
);
const sweepDisplays = new Set(["sweep", "both", "sweep-marker"]);
const needleDisplays = new Set(["needle", "both"]);
const markerDisplays = new Set(["marker", "sweep-marker"]);
const markerShapes = [
  ["bar", "Bar"],
  ["dot", "Dot"],
  ["diamond", "Diamond"],
  ["trapezoid", "Trapezoid"],
  ["hairpin", "Hairpin"],
  ["split", "Split bars"],
];
const capChoices = [
  ["round", "Round"],
  ["butt", "Flat"],
  ["square", "Square"],
];
const clone = structuredClone;
const limit = (v, min, max) => Math.min(max, Math.max(min, v));
const props = {
  accent: "#75dfc3",
  rpmLimit: 8000,
  showReadout: true,
  defaultReading: "none",
};
const layer = (type, options = {}) => ({
  id: crypto.randomUUID(),
  type,
  name: {
    arc: "Arc",
    ellipse: "Ellipse",
    rect: "Rectangle",
    text: "Text",
    ticks: "Scale ticks",
    image: "Image",
    line: "Line",
    sweep: "Linear sweep",
  }[type],
  x: 200,
  y: 200,
  rx: 85,
  ry: 85,
  color: props.accent,
  stroke: 12,
  fill: false,
  fillColor: null,
  shapeOutline: null,
  outlineColor: null,
  accent: false,
  hidden: false,
  opacity: 100,
  borderColor: "#0b1118",
  borderWidth: 0,
  corner: type === "rect" ? 5 : 0,
  cap: "round",
  tickShape: "line",
  tickWidth: null,
  tickHeight: null,
  tickCorner: 0,
  tickTipWidth: 55,
  minorTicks: 0,
  minorWidth: null,
  minorHeight: null,
  tickMarks: [],
  tickLimits: null,
  tickStyles: {},
  showTickLabels: true,
  tickLabelGap: null,
  arcDisplay: "sweep",
  needleShape: "point",
  needleLength: null,
  needleWidth: 12,
  needleTail: 12,
  needleCorner: 0,
  markerShape: "bar",
  markerWidth: 6,
  markerHeight: 22,
  markerCorner: 0,
  markerStroke: 1.5,
  markerOutward: false,
  markerCap: "round",
  markerTipWidth: 55,
  hairpinBendWidth: 100,
  markerColor: null,
  markerBorderWidth: null,
  markerBorderColor: null,
  markerOpacity: 100,
  markerOffset: 0,
  zones: [],
  colorReading: "same",
  textThresholds: [],
  flash: null,
  zoneWidth: null,
  segments: 1,
  segmentGap: 3,
  sweepLimits: null,
  showTrack: type === "sweep",
  trackColor: "#263441",
  sweepOpacity: 100,
  bandOpacity: 100,
  trackOpacity: 100,
  reading: type === "ticks" || type === "sweep" ? "rpm" : "none",
  showUnit: false,
  start: 135,
  end: 405,
  rotation: 0,
  tickLayout: "arc",
  tickStoredRy: null,
  size: 22,
  stretchX: 1,
  count: 8,
  text: "RPM",
  ...(type === "image" ? { data: "", svgPaint: {} } : {}),
  ...options,
});
const blank = () => ({
  id: crypto.randomUUID(),
  name: "Untitled component",
  artboard: { width: 400, height: 400 },
  props: clone(props),
  layers: [],
});
const tickStyleLimit = 192;
const componentReading = "component";
const hex = (v) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
const inRange = (v, a, b) => Number.isFinite(v) && v >= a && v <= b;
function validTickStyles(styles) {
  if (!styles || typeof styles !== "object" || Array.isArray(styles))
    return false;
  const entries = Object.entries(styles);
  return (
    entries.length <= tickStyleLimit &&
    entries.every(([key, s]) => {
      const [kind, reading, value, extra] = key.split(":");
      if (
        !["all", "major", "minor", "first", "last"].includes(kind) ||
        extra !== undefined ||
        !s ||
        typeof s !== "object" ||
        Array.isArray(s)
      )
        return false;
      if (["all", "first", "last"].includes(kind) && key !== kind) return false;
      if (
        reading !== undefined &&
        (value === undefined ||
          !(reading === "none" || isReading(reading)) ||
          !Number.isFinite(Number(value)) ||
          String(Number(value)) !== value)
      )
        return false;
      const dimension = (v) => inRange(v, 0, styleMax),
        size = (v) => inRange(v, strokeMin, styleMax);
      const offset = (v) => inRange(v, -styleMax, styleMax);
      const checks = {
        color: hex,
        borderColor: hex,
        borderWidth: dimension,
        opacity: (v) => inRange(v, 0, 100),
        labelGap: dimension,
        labelSize: (v) => inRange(v, textMin, textMax),
        width: size,
        height: size,
        tickOffset: offset,
        labelOffset: offset,
      };
      return Object.entries(s).every(
        ([prop, v]) => Object.hasOwn(checks, prop) && checks[prop](v),
      );
    })
  );
}
function validSvgPaint(data, paint) {
  if (!paint || typeof paint !== "object" || Array.isArray(paint)) return false;
  const entries = Object.entries(paint);
  if (!entries.length) return true;
  if (!data.startsWith(svgPrefix) || entries.length > 2000) return false;
  const pathCount = svgPathInfo(data).length;
  return entries.every(
    ([index, style]) =>
      /^(0|[1-9]\d*)$/.test(index) &&
      Number(index) < pathCount &&
      style &&
      typeof style === "object" &&
      !Array.isArray(style) &&
      Object.entries(style).length > 0 &&
      Object.entries(style).every(
        ([key, value]) => ["fill", "stroke"].includes(key) && hex(value),
      ),
  );
}
function validFlash(rule) {
  if (rule === null) return true;
  return (
    rule &&
    typeof rule === "object" &&
    !Array.isArray(rule) &&
    (["layer", componentReading].includes(rule.reading) ||
      isReading(rule.reading)) &&
    inRange(rule.threshold, -thresholdMax, thresholdMax) &&
    ["above", "below"].includes(rule.direction) &&
    flashRates.includes(rule.rate) &&
    ["color", "off"].includes(rule.mode) &&
    (rule.target === undefined || ["layer", "lit"].includes(rule.target)) &&
    hex(rule.color)
  );
}
const validScaleLimits = (limits) =>
  limits == null ||
  (inRange(limits.min, -thresholdMax, thresholdMax) &&
    inRange(limits.max, -thresholdMax, thresholdMax) &&
    limits.max - limits.min >= 0.0099);
function deserialize(entry) {
  if (
    typeof entry?.name !== "string" ||
    !hex(entry.props?.accent) ||
    !inRange(entry.props?.rpmLimit, 1000, 20000) ||
    typeof entry.props?.showReadout !== "boolean" ||
    !Array.isArray(entry.layers) ||
    entry.layers.length > 40
  )
    throw Error("Invalid component");
  const defaultReading = entry.props.defaultReading ?? "none";
  if (defaultReading !== "none" && !isReading(defaultReading))
    throw Error("Invalid component reading");
  const result = {
    ...blank(),
    name: entry.name.slice(0, 60),
    props: {
      accent: entry.props.accent,
      rpmLimit: Math.round(entry.props.rpmLimit),
      showReadout: entry.props.showReadout,
      defaultReading,
    },
  };
  if (entry.artboard !== undefined) {
    const { width, height } = entry.artboard ?? {};
    if (
      ![width, height].every(
        (size) =>
          Number.isInteger(size) && inRange(size, artboardMin, artboardMax),
      )
    )
      throw Error("Invalid artboard size");
    result.artboard = { width, height };
  }
  for (const w of entry.layers) {
    if (
      !Object.hasOwn(glyph, w?.type) ||
      typeof w.name !== "string" ||
      typeof w.text !== "string" ||
      !hex(w.color) ||
      ![w.fill, w.accent].every((v) => typeof v === "boolean") ||
      (w.shapeOutline != null && typeof w.shapeOutline !== "boolean") ||
      ![w.fillColor, w.outlineColor].every((v) => v == null || hex(v)) ||
      (w.reading !== undefined &&
        !["none", componentReading].includes(w.reading) &&
        !isReading(w.reading)) ||
      (w.showUnit !== undefined && typeof w.showUnit !== "boolean") ||
      (w.colorReading !== undefined &&
        !["same", "none", componentReading].includes(w.colorReading) &&
        !isReading(w.colorReading)) ||
      (w.textThresholds !== undefined &&
        (!Array.isArray(w.textThresholds) ||
          w.textThresholds.length > thresholdLimit ||
          !w.textThresholds.every(
            (rule) =>
              inRange(rule?.value, -thresholdMax, thresholdMax) &&
              hex(rule.color),
          ) ||
          new Set(w.textThresholds.map((rule) => rule.value)).size !==
            w.textThresholds.length)) ||
      (w.hidden !== undefined && typeof w.hidden !== "boolean") ||
      (w.flash !== undefined && !validFlash(w.flash)) ||
      (w.rotation !== undefined && !inRange(w.rotation, -180, 180)) ||
      (w.tickLayout !== undefined && !["arc", "line"].includes(w.tickLayout)) ||
      (w.tickStoredRy != null &&
        !inRange(w.tickStoredRy, radiusMin, radiusMax)) ||
      (w.opacity !== undefined && !inRange(w.opacity, 0, 100)) ||
      (w.borderColor !== undefined && !hex(w.borderColor)) ||
      ![
        w.borderWidth,
        w.corner,
        w.tickCorner,
        w.needleCorner,
        w.needleTail,
        w.markerCorner,
      ].every((v) => v === undefined || inRange(v, 0, styleMax)) ||
      ![
        w.tickWidth,
        w.tickHeight,
        w.minorWidth,
        w.minorHeight,
        w.needleLength,
        w.zoneWidth,
      ].every((v) => v == null || inRange(v, strokeMin, styleMax)) ||
      (w.tickLabelGap != null && !inRange(w.tickLabelGap, 0, styleMax)) ||
      ![w.needleWidth, w.markerWidth, w.markerHeight, w.markerStroke].every(
        (v) => v === undefined || inRange(v, strokeMin, styleMax),
      ) ||
      ![w.tickTipWidth, w.markerTipWidth, w.hairpinBendWidth].every(
        (v) => v === undefined || inRange(v, 5, 100),
      ) ||
      (w.markerOutward !== undefined && typeof w.markerOutward !== "boolean") ||
      (w.markerColor != null && !hex(w.markerColor)) ||
      (w.markerBorderColor != null && !hex(w.markerBorderColor)) ||
      (w.markerBorderWidth != null &&
        !inRange(w.markerBorderWidth, 0, styleMax)) ||
      ![w.markerOpacity, w.sweepOpacity, w.bandOpacity, w.trackOpacity].every(
        (v) => v === undefined || inRange(v, 0, 100),
      ) ||
      (w.markerOffset !== undefined &&
        !inRange(w.markerOffset, -styleMax, styleMax)) ||
      (w.tickStyles !== undefined && !validTickStyles(w.tickStyles)) ||
      (w.minorTicks !== undefined &&
        (!Number.isInteger(w.minorTicks) || !inRange(w.minorTicks, 0, 6))) ||
      (w.segments !== undefined &&
        (!Number.isInteger(w.segments) || !inRange(w.segments, 1, 64))) ||
      (w.segmentGap !== undefined && !inRange(w.segmentGap, 0, styleMax)) ||
      !validScaleLimits(w.sweepLimits) ||
      !validScaleLimits(w.tickLimits) ||
      (w.showTrack !== undefined && typeof w.showTrack !== "boolean") ||
      (w.trackColor !== undefined && !hex(w.trackColor)) ||
      (w.type === "sweep" &&
        w.arcDisplay !== undefined &&
        !linearDisplays.some(([key]) => key === w.arcDisplay)) ||
      (w.showTickLabels !== undefined &&
        typeof w.showTickLabels !== "boolean") ||
      (w.tickMarks !== undefined &&
        (!Array.isArray(w.tickMarks) ||
          w.tickMarks.length > 24 ||
          !w.tickMarks.every(
            (v, i) =>
              inRange(v, -positionMax, positionMax) &&
              (i === 0 || v > w.tickMarks[i - 1]),
          ))) ||
      (w.zones !== undefined &&
        (!Array.isArray(w.zones) ||
          w.zones.length > 8 ||
          !w.zones.every(
            (z) =>
              inRange(z?.start, -positionMax, positionMax) &&
              inRange(z?.end, -positionMax, positionMax) &&
              z.end > z.start &&
              hex(z.color),
          ))) ||
      ![
        [w.cap, capChoices],
        [w.markerCap, capChoices],
        [w.tickShape, tickShapes],
        [w.needleShape, needleShapes],
        [w.markerShape, markerShapes],
        [w.arcDisplay, arcDisplays],
      ].every(
        ([v, choices]) => v === undefined || choices.some(([key]) => key === v),
      ) ||
      (w.stretchX !== undefined && !inRange(w.stretchX, 1 / 4096, 4096)) ||
      ![
        [w.x, -positionMax, positionMax],
        [w.y, -positionMax, positionMax],
        [w.rx, radiusMin, radiusMax],
        [w.ry, radiusMin, radiusMax],
        [w.start, -360, 360],
        [w.end, w.start + 1, w.start + 360],
        [w.stroke, strokeMin, strokeMax],
        [w.size, textMin, textMax],
        [w.count, 2, 24],
      ].every(([v, a, b]) => inRange(v, a, b))
    )
      throw Error("Invalid layer");
    const out = layer(w.type);
    for (const key of Object.keys(out))
      if (key !== "id" && Object.hasOwn(w, key)) out[key] = w[key];
    if (w.flash) {
      const { reading, direction, threshold, rate, mode, color, target } =
        w.flash;
      out.flash = { reading, direction, threshold, rate, mode, color };
      if (target !== undefined) out.flash.target = target;
    }
    if (w.type === "image") {
      if (typeof w.data === "string" && w.data.startsWith(svgPrefix))
        out.data = readSvgDataURL(w.data).data;
      else validatePngDataURL(w.data);
      if (!validSvgPaint(out.data, out.svgPaint))
        throw Error("Invalid SVG path colors");
    }
    if (w.reading === undefined && w.bind === true) out.reading = "rpm";
    out.name = out.name.slice(0, 60);
    out.text = out.text.slice(0, 60);
    out.count = Math.round(out.count);
    result.layers.push(out);
  }
  return result;
}
export {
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
  deserialize,
  hex,
  inRange,
};
export function libraryEntries(raw, existingCount) {
  if (raw?.kind !== componentLibraryKind)
    throw Error("Choose a MiatOff component library file");
  if (raw.version !== componentLibraryVersion)
    throw Error("This component library version is not supported");
  if (!Array.isArray(raw.components) || !raw.components.length)
    throw Error("The component library must contain at least one component");
  if (raw.components.length + existingCount > 30)
    throw Error("The library can contain at most 30 components");
  return raw.components.map(deserialize);
}
export function readLibrary() {
  return JSON.parse(localStorage.getItem(storageKey) ?? "[]")
    .slice(0, 30)
    .map((entry) => ({
      ...deserialize(entry),
      id: typeof entry.id === "string" ? entry.id : crypto.randomUUID(),
    }));
}
const placedCache = new Map();
export function placedComponent(source) {
  if (
    typeof source !== "string" ||
    !source.length ||
    source.length > maxLibraryBytes ||
    typeof document === "undefined"
  )
    throw Error("Custom components are only supported in the browser Designer");
  if (placedCache.has(source)) return placedCache.get(source);
  const entry = deserialize(JSON.parse(source));
  if (!entry.layers.length)
    throw Error("A placed component needs at least one layer");
  if (placedCache.size >= 24)
    placedCache.delete(placedCache.keys().next().value);
  placedCache.set(source, entry);
  return entry;
}
