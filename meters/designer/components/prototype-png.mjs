// SPDX-License-Identifier: GPL-3.0-or-later
export const maxPngBytes = 2 * 1024 * 1024;
export const maxLibraryBytes = 8 * 1024 * 1024;
const prefix = "data:image/png;base64,";
const maxPngSide = 2048;
const signature = [137, 80, 78, 71, 13, 10, 26, 10];
const end = [0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130];
function pngDimensions(bytes) {
  if (
    bytes.length < 45 ||
    bytes.length > maxPngBytes ||
    !signature.every((n, i) => bytes[i] === n) ||
    !end.every((n, i) => bytes[bytes.length - end.length + i] === n)
  )
    throw Error("Choose a valid PNG file");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452)
    throw Error("Invalid PNG header");
  const width = view.getUint32(16),
    height = view.getUint32(20);
  if (!width || !height || Math.max(width, height) > maxPngSide)
    throw Error("PNG dimensions must be 1 to 2,048 pixels per side");
  return { width, height };
}
export function validatePngDataURL(src) {
  if (
    typeof src !== "string" ||
    !src.startsWith(prefix) ||
    src.length > prefix.length + Math.ceil(maxPngBytes / 3) * 4 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(src.slice(prefix.length))
  )
    throw Error("Invalid embedded PNG");
  const raw = atob(src.slice(prefix.length));
  return pngDimensions(Uint8Array.from(raw, (c) => c.charCodeAt(0)));
}
export async function readPng(file) {
  if (file.size > maxPngBytes) throw Error("Choose a PNG of 2 MiB or less");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const dims = pngDimensions(bytes);
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(Error("Could not read PNG"));
    reader.readAsDataURL(new Blob([bytes], { type: "image/png" }));
  });
  const image = new Image();
  image.src = data;
  try {
    await image.decode();
  } catch {
    throw Error("Could not decode PNG");
  }
  return { ...dims, data };
}
