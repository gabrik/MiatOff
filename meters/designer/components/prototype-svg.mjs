// SPDX-License-Identifier: GPL-3.0-or-later
// SVG artwork is rendered as an image, never inserted as live document markup.
export const maxSvgBytes = 512 * 1024;
const namespace = "http://www.w3.org/2000/svg";
const xlink = "http://www.w3.org/1999/xlink";
const xmlns = "http://www.w3.org/2000/xmlns/";
const illustrator = "http://ns.adobe.com/AdobeIllustrator/10.0/";
export const svgPrefix = "data:image/svg+xml;charset=utf-8,";
const tags = new Set(
  "svg g defs path rect circle ellipse line polyline polygon text tspan title desc linearGradient radialGradient stop clipPath mask".split(
    " ",
  ),
);
const styles =
  "fill fill-opacity fill-rule stroke stroke-opacity stroke-width stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset opacity color stop-color stop-opacity clip-path clip-rule mask paint-order vector-effect display visibility font-family font-size font-weight font-style letter-spacing text-anchor dominant-baseline alignment-baseline baseline-shift";
const styleNames = new Set(styles.split(" "));
const attrs = new Set(
  `${styles} id version viewBox preserveAspectRatio width height x y x1 y1 x2 y2 dx dy cx cy rx ry r d points pathLength transform gradientTransform gradientUnits spreadMethod fx fy fr offset clipPathUnits maskUnits maskContentUnits`.split(
    " ",
  ),
);
const fragment = /^#[a-z_][\w:.-]*$/i;
const ref = /^url\(\s*['"]?#[a-z_][\w:.-]*['"]?\s*\)$/i;
function valueAllowed(value) {
  // Local paint servers and clipping paths are allowed. No CSS escapes or at-rules.
  if (/[\\@]/.test(value)) return false;
  if (/url\s*\(/i.test(value)) return ref.test(value.trim());
  return true;
}
function styleDeclarations(source, isRoot) {
  const decls = [];
  for (const entry of source.split(";")) {
    if (!entry.trim()) continue;
    const i = entry.indexOf(":"),
      key = entry.slice(0, i).trim().toLowerCase(),
      value = entry.slice(i + 1).trim();
    if (i < 1) throw Error("Invalid inline SVG style");
    // This legacy property supports filter effects, which the importer omits.
    if (isRoot && key === "enable-background") continue;
    if (!styleNames.has(key))
      throw Error(`Unsupported inline SVG style: ${key}`);
    if (!valueAllowed(value))
      throw Error(`Unsupported value for SVG style: ${key}`);
    decls.push(`${key}:${value}`);
  }
  return decls;
}
// Illustrator commonly uses simple class rules to avoid repeating SVG paint attributes.
// Only flatten these rules; never copy a stylesheet or apply it to the document.
function classRules(root) {
  const rules = [],
    sheets = new Set();
  const name = /^[a-z_][\w-]*$/i;
  for (const node of root.children) {
    if (node.namespaceURI !== namespace || node.localName !== "style") continue;
    if (
      node.children.length ||
      [...node.attributes].some(
        (a) =>
          a.namespaceURI !== xmlns &&
          (a.namespaceURI || a.localName !== "type" || a.value !== "text/css"),
      )
    )
      throw Error("Only static SVG styles are supported");
    const source = node.textContent.trim();
    if (source.length > 16384 || (source && !source.endsWith("}")))
      throw Error("Invalid SVG stylesheet");
    for (const rule of source.split("}")) {
      if (!rule.trim()) continue;
      const i = rule.indexOf("{");
      const selectors = rule
        .slice(0, i)
        .split(",")
        .map((selector) => selector.trim());
      if (
        i < 1 ||
        selectors.length > 32 ||
        !selectors.every((s) => s.startsWith(".") && name.test(s.slice(1)))
      )
        throw Error("Use simple class selectors in SVG styles, such as .st0");
      if (rules.length >= 128) throw Error("SVG has too many style rules");
      rules.push({
        classes: selectors.map((s) => s.slice(1)),
        declarations: styleDeclarations(rule.slice(i + 1), false),
      });
    }
    sheets.add(node);
  }
  return { rules, sheets };
}
function sizeOf(root) {
  const absolute = (attr) => {
    const match =
      /^\s*(\d*\.?\d+(?:e[-+]?\d+)?)\s*(px|cm|mm|in|pt|pc|q)?\s*$/i.exec(
        root.getAttribute(attr) ?? "",
      );
    if (!match) return null;
    const scale = {
      px: 1,
      cm: 96 / 2.54,
      mm: 96 / 25.4,
      in: 96,
      pt: 96 / 72,
      pc: 16,
      q: 96 / 101.6,
    };
    const n = Number(match[1]) * scale[(match[2] ?? "px").toLowerCase()];
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const viewBox = (root.getAttribute("viewBox") ?? "")
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const validBox =
    viewBox.length === 4 &&
    viewBox.every(Number.isFinite) &&
    viewBox[2] > 0 &&
    viewBox[3] > 0;
  let width = absolute("width"),
    height = absolute("height");
  if (validBox) {
    if (width && !height) height = (width * viewBox[3]) / viewBox[2];
    else if (height && !width) width = (height * viewBox[2]) / viewBox[3];
    else if (!width && !height) [width, height] = viewBox.slice(2);
  }
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  )
    throw Error("Set a viewBox or positive width and height in the SVG");
  return { width, height, viewBox: validBox ? viewBox : [0, 0, width, height] };
}
function illustratorFallback(node) {
  const ignorable = (child) =>
    child.nodeType === Node.COMMENT_NODE ||
    (child.nodeType === Node.TEXT_NODE && !child.nodeValue.trim());
  const children = [...node.childNodes].filter((child) => !ignorable(child));
  const [placeholder, fallback] = children;
  if (
    children.length !== 2 ||
    placeholder.namespaceURI !== namespace ||
    placeholder.localName !== "foreignObject" ||
    fallback.namespaceURI !== namespace ||
    fallback.localName !== "g" ||
    !Array.from(placeholder.childNodes).every(ignorable)
  )
    return null;
  const expected = {
    requiredExtensions: illustrator,
    x: "0",
    y: "0",
    width: "1",
    height: "1",
  };
  for (const name of Object.keys(expected))
    if (placeholder.getAttribute(name) !== expected[name]) return null;
  if (
    [...placeholder.attributes].some(
      (a) =>
        a.namespaceURI !== xmlns &&
        (a.namespaceURI || !Object.hasOwn(expected, a.name)),
    )
  )
    return null;
  return fallback;
}
function cleanSvg(source) {
  if (new TextEncoder().encode(source).length > maxSvgBytes)
    throw Error("Choose an SVG of 512 KiB or less");
  if (/<!DOCTYPE/i.test(source) || /<\?(?!xml\s)/i.test(source))
    throw Error(
      "SVG document types and processing instructions are not supported",
    );
  const original = new DOMParser().parseFromString(source, "image/svg+xml"),
    root = original.documentElement;
  if (
    root.namespaceURI !== namespace ||
    root.localName !== "svg" ||
    original.doctype ||
    original.querySelector("parsererror")
  )
    throw Error("Choose a valid SVG file");
  const dims = sizeOf(root),
    doc = document.implementation.createDocument(namespace, "svg", null);
  const { rules, sheets } = classRules(root),
    encoder = new TextEncoder();
  let count = sheets.size,
    styleBytes = 0;
  function copy(from, to, depth, children = from.childNodes) {
    if (++count > 2000 || depth > 32)
      throw Error("SVG has too many elements or nested layers");
    const classes = new Set(
      (from.getAttribute("class") ?? "").split(/[ \t\n\r\f]+/),
    );
    const declarations = rules
      .filter((rule) => rule.classes.some((key) => classes.has(key)))
      .flatMap((rule) => rule.declarations);
    for (const a of from.attributes) {
      if (a.namespaceURI === xmlns) continue;
      // Illustrator and icon libraries use this as a layer label, not artwork.
      if (!a.namespaceURI && a.localName === "data-name") continue;
      if (
        a.namespaceURI === illustrator &&
        a.localName === "extraneous" &&
        a.value === "self" &&
        from.localName === "g"
      )
        continue;
      if (
        !a.namespaceURI &&
        a.localName === "enable-background" &&
        from === root
      )
        continue;
      if (
        a.localName === "href" &&
        (!a.namespaceURI || a.namespaceURI === xlink) &&
        ["linearGradient", "radialGradient"].includes(from.localName)
      ) {
        if (!fragment.test(a.value))
          throw Error("SVG references must stay inside the file");
        to.setAttribute("href", a.value);
        to.setAttributeNS(xlink, "xlink:href", a.value);
        continue;
      }
      if (
        a.namespaceURI === "http://www.w3.org/XML/1998/namespace" &&
        a.localName === "space" &&
        ["preserve", "default"].includes(a.value)
      ) {
        to.setAttributeNS(a.namespaceURI, "xml:space", a.value);
        continue;
      }
      if (!a.namespaceURI && a.localName === "class") continue;
      if (!a.namespaceURI && a.localName === "style") {
        for (const declaration of styleDeclarations(a.value, from === root))
          declarations.push(declaration);
        continue;
      }
      if (a.namespaceURI || !attrs.has(a.localName) || !valueAllowed(a.value))
        throw Error(`Unsupported SVG attribute: ${a.name}`);
      to.setAttribute(a.name, a.value);
    }
    if (declarations.length) {
      const style = declarations.join(";");
      styleBytes += encoder.encode(style).length;
      if (styleBytes > maxSvgBytes)
        throw Error("SVG exceeds 512 KiB after validation");
      to.setAttribute("style", style);
    }
    for (const node of children) {
      if (node.nodeType === Node.COMMENT_NODE || sheets.has(node)) continue;
      if (
        node.nodeType === Node.TEXT_NODE ||
        node.nodeType === Node.CDATA_SECTION_NODE
      ) {
        to.append(doc.createTextNode(node.nodeValue));
        continue;
      }
      if (
        node.nodeType !== Node.ELEMENT_NODE ||
        node.namespaceURI !== namespace
      )
        throw Error(`Unsupported SVG element: ${node.nodeName}`);
      // Illustrator exports an empty compatibility placeholder before its static SVG fallback.
      // Copy only the fallback through the same allowlist. Never copy foreignObject markup.
      const fallback =
        node.localName === "switch" ? illustratorFallback(node) : null;
      if (!fallback && !tags.has(node.localName))
        throw Error(`Unsupported SVG element: ${node.nodeName}`);
      const child = doc.createElementNS(
        namespace,
        fallback ? "g" : node.localName,
      );
      copy(node, child, depth + 1, fallback ? [fallback] : node.childNodes);
      to.append(child);
    }
  }
  const safeRoot = doc.documentElement;
  copy(root, safeRoot, 0);
  const scale = Math.min(1, 2048 / Math.max(dims.width, dims.height));
  const width = Math.max(1, dims.width * scale),
    height = Math.max(1, dims.height * scale);
  safeRoot.setAttribute("width", String(width));
  safeRoot.setAttribute("height", String(height));
  safeRoot.setAttribute("viewBox", dims.viewBox.join(" "));
  const safe = new XMLSerializer().serializeToString(doc);
  if (new TextEncoder().encode(safe).length > maxSvgBytes)
    throw Error("SVG exceeds 512 KiB after validation");
  return { width, height, data: svgPrefix + encodeURIComponent(safe) };
}
export function readSvgDataURL(src) {
  if (
    typeof src !== "string" ||
    !src.startsWith(svgPrefix) ||
    src.length > maxSvgBytes * 3 + svgPrefix.length
  )
    throw Error("Invalid embedded SVG");
  return cleanSvg(decodeURIComponent(src.slice(svgPrefix.length)));
}
// These helpers take the already-sanitized source stored on an image layer.
function artworkPaths(data) {
  const doc = new DOMParser().parseFromString(
    decodeURIComponent(data.slice(svgPrefix.length)),
    "image/svg+xml",
  );
  const paths = [...doc.querySelectorAll("path")].filter(
    (path) => !path.closest("defs,clipPath,mask"),
  );
  return { doc, paths };
}
function originalPaint(path, property) {
  for (let node = path; node; node = node.parentElement) {
    const value = (
      node.style.getPropertyValue(property) ||
      node.getAttribute(property) ||
      ""
    ).trim();
    if (value && value !== "inherit") return value;
  }
  return property === "fill" ? "#000000" : "none";
}
export function svgPathInfo(data) {
  return artworkPaths(data).paths.map((path) => ({
    id: path.getAttribute("id"),
    fill: originalPaint(path, "fill"),
    stroke: originalPaint(path, "stroke"),
  }));
}
export function recolorSvg(data, paint) {
  const { doc, paths } = artworkPaths(data);
  for (const [index, overrides] of Object.entries(paint)) {
    const path = paths[Number(index)];
    if (!path) continue;
    for (const property of ["fill", "stroke"]) {
      const color = overrides[property];
      if (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color)) continue;
      // A presentation attribute alone cannot override inline SVG CSS.
      path.style.removeProperty(property);
      if (!path.style.length) path.removeAttribute("style");
      path.setAttribute(property, color);
    }
  }
  return (
    svgPrefix + encodeURIComponent(new XMLSerializer().serializeToString(doc))
  );
}
export async function readSvg(file) {
  if (file.size > maxSvgBytes) throw Error("Choose an SVG of 512 KiB or less");
  const result = cleanSvg(await file.text());
  const image = new Image();
  image.src = result.data;
  try {
    await image.decode();
  } catch {
    throw Error("Could not decode SVG");
  }
  return result;
}
