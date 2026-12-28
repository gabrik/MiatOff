// SPDX-License-Identifier: GPL-3.0-or-later
import { placedComponent } from "../components/component-model.mjs";
import {
  drawComponent,
  flashReading,
  resolveComponentReading,
} from "../components/component-renderer.mjs";
import { flashPaint } from "../components/component-flash.mjs";
import { isReading } from "../components/prototype-readings.mjs";

import { componentType } from "../components/library-format.mjs";
export const hasPlacedComponents = (project) =>
  project.themes.some((theme) =>
    theme.pages.some((page) =>
      page.widgets.some((w) => w.type === componentType),
    ),
  );

const stillPreviews = new Map(),
  animatedPreviews = new Map();
function loadImage(w, state, phase = null) {
  const component = placedComponent(w.componentSource),
    { artboard } = component;
  const scale = Math.min(1, 800 / artboard.width, 480 / artboard.height);
  const svg = drawComponent(
    component,
    state,
    Math.max(1, Math.round(artboard.width * scale)),
    Math.max(1, Math.round(artboard.height * scale)),
    phase,
  );
  const blob = new Blob([new XMLSerializer().serializeToString(svg)], {
    type: "image/svg+xml",
  });
  const url = URL.createObjectURL(blob);
  const image = new Image();
  image.src = url;
  return image
    .decode()
    .then(() => image)
    .finally(() => URL.revokeObjectURL(url));
}

// Retain the previous frame while the browser decodes the new SVG. Share frames
// between instances of the same component, but never between different designs.
function previewImage(w, state, phase) {
  const previews = phase === null ? stillPreviews : animatedPreviews;
  const source = w.componentSource;
  if (!previews.has(source)) {
    if (previews.size >= 64) previews.delete(previews.keys().next().value);
    const { props, layers } = placedComponent(source);
    const keys = new Set(),
      flashRules = [];
    for (const layer of layers) {
      if (layer.hidden) continue;
      const trigger = resolveComponentReading(props, flashReading(layer));
      if (isReading(trigger)) flashRules.push([trigger, layer.flash]);
      for (const binding of [
        layer.reading,
        layer.type === "text" ? layer.colorReading : null,
      ]) {
        const key = resolveComponentReading(props, binding);
        if (isReading(key)) keys.add(key);
      }
    }
    previews.set(source, { keys: [...keys], flashRules });
  }
  const entry = previews.get(source);
  const signature = JSON.stringify([
    ...entry.keys.map((key) => state[key]),
    ...entry.flashRules.map(([key, rule]) =>
      flashPaint(rule, state[key], phase),
    ),
  ]);
  if (!entry.loading && signature !== entry.signature) {
    const remaining =
      entry.updated == null ? 0 : 100 - (performance.now() - entry.updated);
    if (remaining > 0) {
      entry.timer ??= setTimeout(() => {
        entry.timer = null;
        window.dispatchEvent(new Event("studio-component-preview-ready"));
      }, remaining);
    } else {
      entry.loading = true;
      entry.signature = signature;
      entry.updated = performance.now();
      Promise.resolve()
        .then(() => loadImage(w, state, phase))
        .then(
          (image) => {
            entry.image = image;
          },
          (error) => {
            console.error("Component preview failed", error);
          },
        )
        .finally(() => {
          entry.loading = false;
          window.dispatchEvent(new Event("studio-component-preview-ready"));
        });
    }
  }
  return entry.image;
}

export function drawPlacedComponent(c, w, state, prepared, phase = null) {
  const image = prepared
    ? prepared.get(w.componentSource)
    : previewImage(w, state, phase);
  if (!image) return;
  const scale = Math.min(w.w / image.width, w.h / image.height);
  const width = image.width * scale,
    height = image.height * scale;
  c.drawImage(
    image,
    w.x + (w.w - width) / 2,
    w.y + (w.h - height) / 2,
    width,
    height,
  );
}

export async function prepareComponentImages(page, state) {
  const entries = new Map();
  for (const w of page.widgets)
    if (
      w.type === componentType &&
      !w.hidden &&
      !entries.has(w.componentSource)
    )
      entries.set(w.componentSource, await loadImage(w, state));
  return entries;
}
