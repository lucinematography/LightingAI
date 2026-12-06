// Existing reviewed data-image parser, without image-provider dependencies.
const SUPPORTED_IMAGE_TYPES = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
]);

export function parseDataImage(dataUrl) {
  if (typeof dataUrl !== "string") throw new Error("Scene photo must be a data URL.");
  const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) throw new Error("Unsupported scene photo format.");
  const mime = match[1].toLowerCase();
  const extension = SUPPORTED_IMAGE_TYPES.get(mime);
  if (!extension) throw new Error("Unsupported scene photo type.");
  const buffer = Buffer.from(match[2].replace(/\s/g, ""), "base64");
  if (!buffer.length) throw new Error("Scene photo is empty.");
  if (buffer.length > 12 * 1024 * 1024) throw new Error("Scene photo is too large.");
  return { mime, extension, buffer };
}

