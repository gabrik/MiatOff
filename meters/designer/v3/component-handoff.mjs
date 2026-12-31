// SPDX-License-Identifier: GPL-3.0-or-later
import { componentType } from "../components/library-format.mjs";
import { placedComponent } from "../components/component-model.mjs";
import { recolorSvg, svgPrefix } from "../components/prototype-svg.mjs";

// Export artwork as a PNG, never as an SVG or a remote URL. The draft keeps its
// original vector data and editable path colors.
async function rasterArtwork(layer) {
  const image = new Image();
  image.src = layer.data.startsWith(svgPrefix) ? recolorSvg(layer.data, layer.svgPaint) : layer.data;
  await image.decode();
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 512 / image.naturalWidth, 512 / image.naturalHeight);
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}
export async function prepareComponentHandoff(setup) {
  const artwork = new Map();
  for (const theme of setup.themes) {
    for (const page of theme.pages) {
      const components = page.widgets.filter((w) => w.type === componentType);
      const designs = components.map((w) => placedComponent(w.componentSource));
      if (components.length > 6 || designs.reduce((n, design) => n + design.layers.length, 0) > 100)
        throw Error(`Use at most 6 custom gauges and 100 component layers on ${page.name}.`);
      let imageCount = 0, imageBytes = 0;
      for (const [i, widget] of components.entries()) {
        const { name, artboard, props, layers } = structuredClone(designs[i]);
        for (const [j, layer] of layers.entries()) {
          // Keep the same export bytes after reopening a layout. IDs are local to each gauge.
          layer.id = `layer-${j}`;
          if (layer.type !== "image") continue;
          if (++imageCount > 8)
            throw Error(`Use at most 8 gauge images on ${page.name}.`);
          const key = JSON.stringify([layer.data, layer.svgPaint]);
          if (!artwork.has(key)) artwork.set(key, await rasterArtwork(layer));
          layer.data = artwork.get(key);
          imageBytes += layer.data.length;
          if (imageBytes > 768 * 1024)
            throw Error(`Use smaller gauge images on ${page.name}. Prepared artwork exceeds 768 KiB.`);
          layer.svgPaint = {};
        }
        widget.componentSource = JSON.stringify({ name, artboard, props, layers });
        widget.componentFormat = 1;
      }
    }
  }
  return setup;
}
