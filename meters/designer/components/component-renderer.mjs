// SPDX-License-Identifier: GPL-3.0-or-later
import { flashPaint } from "./component-flash.mjs";
import { readings, isReading, readingFormat } from "./prototype-readings.mjs";
import { recolorSvg, svgPrefix } from "./prototype-svg.mjs";
import {
  componentReading,
  limit,
  markerDisplays,
  needleDisplays,
  sweepDisplays,
  strokeMin,
  radiusMin,
  styleMax,
} from "./component-model.mjs";
const num = (v) => Math.round(v * 100) / 100;
const ns = "http://www.w3.org/2000/svg";
const rotationAttr = (w) => `rotate(${w.rotation} ${w.x} ${w.y})`;
function element(tag, attrs = {}, parent = null, text = "") {
  const e = document.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attrs))
    e.setAttribute(key, String(value));
  if (text) e.textContent = text;
  if (parent) parent.append(e);
  return e;
}
function point(w, a, rx = w.rx, ry = w.ry) {
  const r = (a * Math.PI) / 180;
  return [w.x + Math.cos(r) * rx, w.y + Math.sin(r) * ry];
}
const markerInsetLimit = (w) =>
  w.type === "sweep"
    ? styleMax
    : Math.min(styleMax, Math.max(0, Math.min(w.rx, w.ry) - radiusMin));
const tickEdge = (index, length) =>
  index === 0 ? "first" : index === length - 1 ? "last" : null;
const isSvgImage = (w) =>
  w.type === "image" &&
  typeof w.data === "string" &&
  w.data.startsWith(svgPrefix);
const hasShapeOutline = (w) => w.shapeOutline ?? !w.fill;
function arcPath(w, a, b) {
  const span = limit(b - a, 0, 360);
  if (span <= 0.001) return "";
  const start = point(w, a),
    at = (end, long = 0) => ` A ${w.rx} ${w.ry} 0 ${long} 1 ${end.join(" ")}`;
  return (
    `M ${start.join(" ")}` +
    (span > 359.99
      ? at(point(w, a + 180)) + at(start)
      : at(point(w, a + span), Number(span > 180)))
  );
}
export {
  element,
  point,
  markerInsetLimit,
  tickEdge,
  isSvgImage,
  hasShapeOutline,
  rotationAttr,
  arcPath,
};
const svgImageCache = new WeakMap();
function paintFlash(g, layer, color) {
  if (!color) return;
  g.dataset.flashPaint = color;
  if (color === "off") {
    g.setAttribute("opacity", "0");
    return;
  }
  for (const node of g.querySelectorAll("[fill], [stroke]")) {
    for (const attr of ["fill", "stroke"])
      if (/^#[0-9a-f]{6}$/i.test(node.getAttribute(attr) ?? ""))
        node.setAttribute(attr, color);
  }
  const image = g.querySelector("image");
  if (!image) return;
  const id = `image-alert-${layer.id}`;
  const filter = element("filter", { id }, g);
  element("feFlood", { "flood-color": color }, filter);
  element("feComposite", { in2: "SourceAlpha", operator: "in" }, filter);
  image.setAttribute("filter", `url(#${id})`);
}
export const flashReading = (w) =>
  w.flash?.reading === "layer" ? w.reading : w.flash?.reading;

export function createLayerRenderer({
  effective,
  range,
  valueOf,
  readingValue = valueOf,
  phase = () => null,
  layerReading,
  resolveReading,
  visible,
  activeMarker = () => null,
  isPreview = () => true,
  activeTick = () => null,
  selectedPart = () => null,
}) {
  function border(w) {
    return w.borderWidth > 0
      ? {
          stroke: w.borderColor,
          "stroke-width": 2 * w.borderWidth,
          "stroke-linejoin": "round",
          "paint-order": "stroke fill",
        }
      : {};
  }
  function outlineStroke(g, tag, attrs, w, color, width) {
    if (w.borderWidth > 0)
      element(
        tag,
        {
          ...attrs,
          stroke: w.borderColor,
          "stroke-width": width + w.borderWidth * 2,
        },
        g,
      );
    element(tag, { ...attrs, stroke: color, "stroke-width": width }, g);
  }
  function markPath(points, radius, closed = true) {
    const toward = (p, q) => {
      const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
      const t = d ? Math.min(0.5, radius / d) : 0;
      return `${p[0] + (q[0] - p[0]) * t} ${p[1] + (q[1] - p[1]) * t}`;
    };
    return (
      points
        .map((p, i) => {
          const command = i ? "L" : "M";
          if (!radius || (!closed && (i === 0 || i === points.length - 1)))
            return `${command} ${p.join(" ")}`;
          const before = toward(
              p,
              points[(i + points.length - 1) % points.length],
            ),
            after = toward(p, points[(i + 1) % points.length]);
          return `${command} ${before} Q ${p.join(" ")} ${after}`;
        })
        .join(" ") + (closed ? " Z" : "")
    );
  }
  function radialAngle(w, angle) {
    const a = (angle * Math.PI) / 180;
    return (Math.atan2(w.ry * Math.sin(a), w.rx * Math.cos(a)) * 180) / Math.PI;
  }
  function needle(g, w, color, angle) {
    const direction = radialAngle(w, angle);
    const layer = element(
      "g",
      {
        transform: `translate(${w.x} ${w.y}) rotate(${direction})`,
        "data-needle": "",
      },
      g,
    );
    const length = w.needleLength ?? Math.max(1, Math.min(w.rx, w.ry) * 0.82),
      tail = w.needleTail,
      half = w.needleWidth / 2;
    if (w.needleShape === "line")
      outlineStroke(
        layer,
        "line",
        { x1: -tail, y1: 0, x2: length, y2: 0, "stroke-linecap": w.cap },
        w,
        color,
        w.needleWidth,
      );
    else if (w.needleShape === "bar")
      element(
        "rect",
        {
          x: -tail,
          y: -half,
          width: length + tail,
          height: half * 2,
          rx: w.needleCorner,
          fill: color,
          ...border(w),
        },
        layer,
      );
    else {
      const points =
        w.needleShape === "point"
          ? [
              [-tail, -half],
              [length, 0],
              [-tail, half],
            ]
          : [
              [-tail, 0],
              [0, -half],
              [length, 0],
              [0, half],
            ];
      element(
        "path",
        { d: markPath(points, w.needleCorner), fill: color, ...border(w) },
        layer,
      );
    }
  }
  function arcMarker(g, w, arcColor, angle) {
    const [x, y] = point(w, angle),
      direction = radialAngle(w, angle),
      radians = (direction * Math.PI) / 180;
    const inset = Math.min(w.markerOffset, markerInsetLimit(w));
    marker(
      g,
      w,
      arcColor,
      x - inset * Math.cos(radians),
      y - inset * Math.sin(radians),
      direction,
    );
  }
  function marker(g, w, baseColor, x, y, direction) {
    const rx = w.markerHeight / 2,
      ry = w.markerWidth / 2,
      color = w.markerColor ?? baseColor;
    const style = {
      borderWidth: w.markerBorderWidth ?? w.borderWidth,
      borderColor: w.markerBorderColor ?? w.borderColor,
    };
    const group = element(
      "g",
      {
        transform: `translate(${x} ${y}) rotate(${direction})`,
        "data-marker": "",
      },
      g,
    );
    if (!isPreview()) {
      const padding = Math.max(4, style.borderWidth),
        frame = {
          x: -rx - padding,
          y: -ry - padding,
          width: 2 * (rx + padding),
          height: 2 * (ry + padding),
        };
      element(
        "rect",
        {
          ...frame,
          fill: "transparent",
          "pointer-events": "all",
          "data-marker-hit": "",
        },
        group,
      );
      if (activeMarker()?.id === w.id)
        element(
          "rect",
          {
            ...frame,
            fill: "none",
            stroke: "#83ffdb",
            "stroke-dasharray": "3 2",
            "vector-effect": "non-scaling-stroke",
            "pointer-events": "none",
            "data-marker-selected": "",
          },
          group,
        );
    }
    const layer = element(
      "g",
      {
        opacity: w.markerOpacity / 100,
        "data-marker-style": "",
        "pointer-events": "none",
      },
      group,
    );
    if (w.markerShape === "dot")
      element(
        "ellipse",
        { cx: 0, cy: 0, rx, ry, fill: color, ...border(style) },
        layer,
      );
    else if (w.markerShape === "diamond")
      element(
        "path",
        {
          d: markPath(
            [
              [-rx, 0],
              [0, -ry],
              [rx, 0],
              [0, ry],
            ],
            w.markerCorner,
          ),
          fill: color,
          ...border(style),
        },
        layer,
      );
    else if (w.markerShape === "trapezoid") {
      const tip = (ry * w.markerTipWidth) / 100;
      element(
        "path",
        {
          d: markPath(
            [
              [-rx, -ry],
              [rx, -tip],
              [rx, tip],
              [-rx, ry],
            ],
            w.markerCorner,
          ),
          fill: color,
          ...border(style),
        },
        layer,
      );
    } else if (w.markerShape === "hairpin" || w.markerShape === "split") {
      const stroke = Math.min(w.markerStroke, rx, ry * 0.9),
        x = rx - stroke / 2,
        y = ry - stroke / 2;
      const tip = Math.min(
        y,
        Math.max(stroke / 2, (ry * w.hairpinBendWidth) / 100 - stroke / 2),
      );
      const split = `M ${-x} ${-y} H ${x} M ${-x} ${y} H ${x}`;
      const hairpin = markPath(
        [
          [-x, -y],
          [x, -tip],
          [x, tip],
          [-x, y],
        ],
        w.markerCorner,
        false,
      );
      outlineStroke(
        layer,
        "path",
        {
          d: w.markerShape === "hairpin" ? hairpin : split,
          fill: "none",
          "stroke-linecap": w.markerCap,
          "stroke-linejoin": "round",
          transform:
            w.markerShape === "hairpin" && w.markerOutward
              ? "scale(-1 1)"
              : "scale(1 1)",
        },
        style,
        color,
        stroke,
      );
    } else
      element(
        "rect",
        {
          x: -rx,
          y: -ry,
          width: rx * 2,
          height: ry * 2,
          rx: w.markerCorner,
          fill: color,
          ...border(style),
        },
        layer,
      );
  }
  const sweepRange = (w) =>
    w.sweepLimits ??
    (isReading(layerReading(w))
      ? range(layerReading(w))
      : { min: 0, max: 100 });
  function sweepReading(w) {
    const source = layerReading(w),
      input = sweepRange(w),
      at = (value) =>
        limit((value - input.min) / (input.max - input.min), 0, 1);
    const raw = readingValue(source);
    return { at, value: isReading(source) ? (Number.isFinite(raw) ? at(raw) : 0) : 1 };
  }
  function lineStroke(g, w, from, to, color, width, cap, attrs = {}) {
    outlineStroke(
      g,
      "line",
      { x1: from, y1: w.y, x2: to, y2: w.y, "stroke-linecap": cap, ...attrs },
      w,
      color,
      width,
    );
  }
  function linearSweep(g, w, color) {
    const { at, value } = sweepReading(w),
      length = w.rx * 2,
      start = w.x - w.rx,
      x = (t) => start + t * length;
    const segmented = w.segments > 1;
    const gap = Math.min(w.segmentGap, length / (2 * w.segments)),
      pitch = (length + gap) / w.segments;
    const bands = w.zones.map((z) => ({
      from: x(at(z.start)),
      to: x(at(z.end)),
      color: z.color,
    }));
    const segment = (parent, from, to, fill, width, attrs, cap) => {
      if (to <= from) return;
      if (!segmented) {
        lineStroke(parent, w, from, to, fill, width, cap, attrs);
        return;
      }
      element(
        "rect",
        {
          x: from,
          y: w.y - width / 2,
          width: to - from,
          height: width,
          rx: cap === "round" ? width / 2 : 0,
          fill,
          ...border(w),
          ...attrs,
        },
        parent,
      );
    };
    element(
      "line",
      {
        x1: start,
        x2: x(1),
        y1: w.y,
        y2: w.y,
        stroke: "transparent",
        "stroke-width": Math.max(18, w.stroke),
      },
      g,
    );
    const track = w.showTrack
      ? element(
          "g",
          { opacity: w.trackOpacity / 100, "data-track-opacity": "" },
          g,
        )
      : null;
    const zones = bands.length
      ? element(
          "g",
          { opacity: w.bandOpacity / 100, "data-band-opacity": "" },
          g,
        )
      : null;
    const fill = sweepDisplays.has(w.arcDisplay)
      ? element(
          "g",
          { opacity: w.sweepOpacity / 100, "data-sweep-opacity": "" },
          g,
        )
      : null;
    const litCount = Math.floor(value * w.segments + 1e-9);
    for (let i = 0; i < w.segments; i++) {
      const from = start + i * pitch,
        to = from + pitch - gap;
      if (track)
        segment(
          track,
          from,
          to,
          w.trackColor,
          w.stroke,
          { "data-sweep-track": "" },
          w.cap,
        );
      for (const band of bands)
        segment(
          zones,
          Math.max(from, band.from),
          Math.min(to, band.to),
          band.color,
          w.zoneWidth ?? w.stroke,
          { "data-zone": "" },
          "butt",
        );
      if (fill && (!segmented || i < litCount))
        segment(
          fill,
          from,
          segmented ? to : x(value),
          color,
          w.stroke,
          { "data-sweep-lit": "" },
          w.cap,
        );
    }
    if (markerDisplays.has(w.arcDisplay))
      marker(g, w, color, x(value), w.y + w.markerOffset, -90);
  }
  const tickKind = (mark) => (mark.major ? "major" : "minor");
  const tickKey = (w, mark) =>
    `${tickKind(mark)}:${layerReading(w)}:${Number(mark.value.toPrecision(12))}`;
  const tickRange = (w) =>
    w.tickLimits ??
    (isReading(layerReading(w))
      ? range(layerReading(w))
      : { min: 0, max: w.count });
  function tickStyle(w, key, color, edge = null, inheritedOnly = false) {
    const kind = key.split(":")[0] === "minor" ? "minor" : "major",
      minor = kind === "minor";
    const width = w.tickWidth ?? w.stroke,
      height = w.tickHeight ?? (w.size * 10) / 22;
    const base = {
      color,
      borderColor: w.borderColor,
      borderWidth: w.borderWidth,
      opacity: 100,
      labelGap: null,
      labelSize: (w.size * 12) / 22,
      tickOffset: 0,
      labelOffset: null,
      width: minor ? (w.minorWidth ?? width * 0.6) : width,
      height: minor ? (w.minorHeight ?? height * 0.55) : height,
    };
    const scopes = key === "all" ? ["all"] : ["all", kind, edge, key];
    for (const scope of scopes)
      if (scope && (!inheritedOnly || scope !== key))
        Object.assign(base, w.tickStyles[scope]);
    return base;
  }
  function marksFor(w, scale) {
    const span = scale.max - scale.min;
    const major = w.tickMarks.length
      ? w.tickMarks.filter((n) => n >= scale.min && n <= scale.max)
      : Array.from(
          { length: w.count + 1 },
          (_, i) => scale.min + (i * span) / w.count,
        );
    const marks = [];
    major.forEach((value, i) => {
      marks.push({ value, at: (value - scale.min) / span, major: true });
      if (i + 1 < major.length)
        for (let j = 1; j <= w.minorTicks; j++) {
          const n = value + (j * (major[i + 1] - value)) / (w.minorTicks + 1);
          marks.push({ value: n, at: (n - scale.min) / span, major: false });
        }
    });
    return marks;
  }
  const colorSource = (w) =>
    w.colorReading === "same"
      ? layerReading(w)
      : resolveReading(w.colorReading);
  function textFill(w, fallback) {
    const source = colorSource(w);
    if (!isReading(source)) return fallback;
    const value = readingValue(source);
    if (!Number.isFinite(value)) return fallback;
    let best = -Infinity,
      fill = fallback;
    for (const rule of w.textThresholds)
      if (value >= rule.value && rule.value >= best) {
        best = rule.value;
        fill = rule.color;
      }
    return fill;
  }
  function imageSource(w) {
    if (!isSvgImage(w) || !Object.keys(w.svgPaint).length) return w.data;
    let entry = svgImageCache.get(w);
    if (!entry || entry.source !== w.data || entry.paint !== w.svgPaint) {
      entry = {
        source: w.data,
        paint: w.svgPaint,
        data: recolorSvg(w.data, w.svgPaint),
      };
      svgImageCache.set(w, entry);
    }
    return entry.data;
  }
  function drawClosedShape(g, w, tag, shape, color) {
    const outline = hasShapeOutline(w);
    element(
      tag,
      {
        ...shape,
        fill: "none",
        stroke: "transparent",
        "stroke-width": Math.max(14, w.stroke),
        "pointer-events": "stroke",
      },
      g,
    );
    if (w.fill)
      element(
        tag,
        {
          ...shape,
          fill: w.fillColor ?? color,
          ...(outline ? {} : border(w)),
          "data-shape-fill": "",
        },
        g,
      );
    if (outline)
      outlineStroke(
        g,
        tag,
        { ...shape, fill: "none", "data-shape-outline": "" },
        w,
        w.outlineColor ?? color,
        w.stroke,
      );
  }
  function drawLayer(w, parent) {
    if (!visible(w)) return;
    const g = element(
      "g",
      {
        "data-layer": w.id,
        class: "layer-hit",
        transform: rotationAttr(w),
        opacity: w.opacity / 100,
      },
      parent,
    );
    paintLayer(w, g);
    if (w.flash) {
      const key = resolveReading(flashReading(w));
      const target =
        w.flash.target === "lit" && ["arc", "sweep"].includes(w.type)
          ? g.querySelector("[data-sweep-opacity]")
          : g;
      if (target && isReading(key))
        paintFlash(target, w, flashPaint(w.flash, readingValue(key), phase()));
    }
  }
  function paintLayer(w, g) {
    const p = effective(),
      color = w.accent ? p.accent : w.color;
    const source = layerReading(w),
      live = isReading(source);
    const rect = {
      x: w.x - w.rx,
      y: w.y - w.ry,
      width: w.rx * 2,
      height: w.ry * 2,
      rx: w.corner,
    };
    if (w.type === "image") {
      const { rx, ...frame } = rect;
      if (w.corner > 0) {
        const path = element("clipPath", { id: `image-clip-${w.id}` }, g);
        element("rect", rect, path);
        frame["clip-path"] = `url(#image-clip-${w.id})`;
      }
      element(
        "image",
        { ...frame, href: imageSource(w), preserveAspectRatio: "none" },
        g,
      );
      if (w.borderWidth > 0)
        element(
          "rect",
          {
            ...rect,
            fill: "none",
            stroke: w.borderColor,
            "stroke-width": w.borderWidth,
          },
          g,
        );
    }
    if (w.type === "ellipse")
      drawClosedShape(
        g,
        w,
        "ellipse",
        { cx: w.x, cy: w.y, rx: w.rx, ry: w.ry },
        color,
      );
    if (w.type === "rect") drawClosedShape(g, w, "rect", rect, color);
    if (w.type === "line") {
      element(
        "line",
        {
          x1: w.x - w.rx,
          x2: w.x + w.rx,
          y1: w.y,
          y2: w.y,
          stroke: "transparent",
          "stroke-width": Math.max(18, w.stroke),
        },
        g,
      );
      lineStroke(g, w, w.x - w.rx, w.x + w.rx, color, w.stroke, w.cap, {
        "data-drawn-line": "",
      });
    }
    if (w.type === "sweep") linearSweep(g, w, color);
    if (w.type === "arc") {
      const span = w.end - w.start,
        { at, value } = sweepReading(w),
        angle = w.start + span * value;
      element(
        "path",
        {
          d: arcPath(w, w.start, w.end),
          fill: "none",
          stroke: "transparent",
          "stroke-width": Math.max(18, w.stroke),
        },
        g,
      );
      if (w.zones.length) {
        const zones = element(
          "g",
          { opacity: w.bandOpacity / 100, "data-band-opacity": "" },
          g,
        );
        for (const z of w.zones) {
          const left = at(z.start),
            right = at(z.end);
          if (right > left)
            outlineStroke(
              zones,
              "path",
              {
                d: arcPath(w, w.start + span * left, w.start + span * right),
                fill: "none",
                "data-zone": "",
                "stroke-linecap": "butt",
              },
              w,
              z.color,
              w.zoneWidth ?? w.stroke,
            );
        }
      }
      if (value > 0 && sweepDisplays.has(w.arcDisplay)) {
        const fill = element(
          "g",
          { opacity: w.sweepOpacity / 100, "data-sweep-opacity": "" },
          g,
        );
        outlineStroke(
          fill,
          "path",
          {
            d: arcPath(w, w.start, angle),
            fill: "none",
            "stroke-linecap": w.cap,
          },
          w,
          color,
          w.stroke,
        );
      }
      if (needleDisplays.has(w.arcDisplay)) needle(g, w, color, angle);
      if (markerDisplays.has(w.arcDisplay)) arcMarker(g, w, color, angle);
    }
    if (w.type === "text") {
      const value = readingValue(source);
      element(
        "text",
        {
          transform: `translate(${w.x} ${w.y}) scale(${w.stretchX} 1)`,
          fill: textFill(w, color),
          ...border(w),
          "font-size": w.size,
          "font-weight": 600,
          "dominant-baseline": "middle",
          "text-anchor": "middle",
        },
        g,
        live ? (Number.isFinite(value) ? readingFormat(source, value, w.showUnit) : "—") : w.text,
      );
    }
    if (w.type === "ticks") {
      const marks = marksFor(w, tickRange(w)),
        spaced = [];
      for (const [index, mark] of marks.entries()) {
        const a = w.start + (w.end - w.start) * mark.at;
        const horizontal = w.x - w.rx + 2 * w.rx * mark.at;
        const row = w.tickLayout === "line";
        const [x, y] = row ? [horizontal, w.y - w.ry] : point(w, a);
        const key = tickKey(w, mark),
          kind = tickKind(mark),
          edge = tickEdge(index, marks.length);
        const style = tickStyle(w, key, color, edge),
          { width, height, tickOffset, labelOffset } = style;
        const direction = (a * Math.PI) / 180,
          ux = row ? 0 : -Math.cos(direction),
          uy = row ? 1 : -Math.sin(direction);
        const tick = element(
          "g",
          {
            transform: `translate(${x + ux * tickOffset} ${y + uy * tickOffset}) rotate(${row ? 0 : a + 90})`,
            "data-tick": kind,
            "data-tick-key": key,
            ...(edge ? { "data-tick-edge": edge } : {}),
          },
          g,
        );
        if (!isPreview()) {
          const pad = Math.max(2.5, style.borderWidth),
            left = -width / 2 - pad,
            top =
              -pad -
              (w.tickShape === "line" && w.cap !== "butt" ? width / 2 : 0);
          const frame = `M ${left} ${top} H ${-left} V ${height - top} H ${left} Z`;
          element(
            "path",
            {
              d: frame,
              fill: "transparent",
              "pointer-events": "all",
              "data-tick-hit": "",
            },
            tick,
          );
          if (
            activeTick()?.id === w.id &&
            (selectedPart() === key ||
              selectedPart() === kind ||
              selectedPart() === edge)
          )
            element(
              "path",
              {
                d: frame,
                fill: "none",
                stroke: "#83ffdb",
                "stroke-dasharray": "3 2",
                "vector-effect": "non-scaling-stroke",
                "pointer-events": "none",
                "data-tick-selected": "",
              },
              tick,
            );
        }
        const markGroup = element(
          "g",
          {
            opacity: style.opacity / 100,
            "pointer-events": isPreview() ? "visiblePainted" : "none",
            "data-tick-style": "",
          },
          tick,
        );
        if (w.tickShape === "line")
          outlineStroke(
            markGroup,
            "line",
            { x1: 0, y1: 0, x2: 0, y2: height, "stroke-linecap": w.cap },
            style,
            style.color,
            width,
          );
        else if (w.tickShape === "dot")
          element(
            "ellipse",
            {
              cx: 0,
              cy: height / 2,
              rx: width / 2,
              ry: height / 2,
              fill: style.color,
              ...border(style),
            },
            markGroup,
          );
        else if (w.tickShape === "bar")
          element(
            "rect",
            {
              x: -width / 2,
              y: 0,
              width,
              height,
              rx: w.tickCorner,
              fill: style.color,
              ...border(style),
            },
            markGroup,
          );
        else {
          const half = width / 2,
            tip = (half * w.tickTipWidth) / 100;
          const points =
            w.tickShape === "trapezoid"
              ? [
                  [-half, 0],
                  [half, 0],
                  [tip, height],
                  [-tip, height],
                ]
              : [
                  [-half, 0],
                  [half, 0],
                  [0, height],
                ];
          element(
            "path",
            {
              d: markPath(points, w.tickCorner),
              fill: style.color,
              ...border(style),
            },
            markGroup,
          );
        }
        if (mark.major && w.showTickLabels) {
          const legacyInset = height + (w.tickLabelGap ?? (w.size * 20) / 22);
          const [tx, ty] =
            labelOffset != null
              ? [x + ux * labelOffset, y + uy * labelOffset]
              : row
                ? [x, y + legacyInset]
                : point(
                    w,
                    a,
                    Math.max(radiusMin, w.rx - legacyInset * w.stretchX),
                    Math.max(radiusMin, w.ry - legacyInset),
                  );
          const label =
            source === "rpm"
              ? String(num(mark.value / 1000))
              : live
                ? readingFormat(source, mark.value)
                : String(num(mark.value));
          const text = element(
            "text",
            {
              transform: `translate(${tx} ${ty}) scale(${w.stretchX} 1)`,
              fill: color,
              ...border(w),
              "text-anchor": "middle",
              "dominant-baseline": "middle",
              "font-size": style.labelSize,
              "data-tick-label": "",
              "data-tick-label-key": key,
            },
            g,
            label,
          );
          // Preserve the label position in libraries saved with the old gap control.
          if (labelOffset == null && style.labelGap != null) {
            const cap =
              w.tickShape === "line" && w.cap !== "butt" ? width / 2 : 0;
            spaced.push({
              text,
              x,
              y,
              ux,
              uy,
              inset: height + cap + style.borderWidth + style.labelGap,
            });
          }
        }
      }
      // Measure all labels before moving any of them. getBBox excludes the text transform and border.
      const positions = spaced.map(({ text, x, y, ux, uy, inset }) => {
        const b = text.getBBox(),
          dx = ux * w.stretchX;
        const near =
          Math.min(dx * b.x, dx * (b.x + b.width)) +
          Math.min(uy * b.y, uy * (b.y + b.height));
        const distance = inset - near + w.borderWidth * Math.hypot(dx, uy);
        return { text, x: x + ux * distance, y: y + uy * distance };
      });
      for (const { text, x, y } of positions)
        text.setAttribute(
          "transform",
          `translate(${x} ${y}) scale(${w.stretchX} 1)`,
        );
    }
  }
  return {
    drawLayer,
    sweepRange,
    tickKey,
    tickRange,
    tickStyle,
    marksFor,
    colorSource,
  };
}
export const resolveComponentReading = (props, key) =>
  key === componentReading ? props.defaultReading : key;
export const componentRange = (props, key) =>
  key === "rpm" ? { ...readings.rpm, max: props.rpmLimit } : readings[key];
export function drawComponent(
  component,
  values,
  width,
  height,
  flashPhase = null,
) {
  const { props, artboard } = component;
  const range = (key) => componentRange(props, key);
  const { drawLayer } = createLayerRenderer({
    effective: () => props,
    phase: () => flashPhase,
    readingValue: (key) => values[key],
    range,
    layerReading: (w) => resolveComponentReading(props, w.reading),
    resolveReading: (key) => resolveComponentReading(props, key),
    visible: (w) =>
      !w.hidden &&
      !(
        w.type === "text" &&
        isReading(resolveComponentReading(props, w.reading)) &&
        !props.showReadout
      ),
  });
  const root = element("svg", {
    width,
    height,
    viewBox: `0 0 ${artboard.width} ${artboard.height}`,
    "font-family": "system-ui, sans-serif",
  });
  for (const layer of component.layers) drawLayer(layer, root);
  return root;
}
