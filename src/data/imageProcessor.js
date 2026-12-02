// @ts-check

const DISPLAY_MAX = 1024;
const THUMB_MAX = 240;
const JPEG_QUALITY = 0.82;

/**
 * Detect an image MIME type from magic bytes (the file name can lie, Blobs from ZIPs have no type).
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function sniffImageMime(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57 && bytes[9] === 0x45) return 'image/webp';
  if (bytes.length >= 3 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif';
  return 'application/octet-stream';
}

/**
 * Compute target size keeping aspect ratio, never upscaling.
 * @param {number} w
 * @param {number} h
 * @param {number} max
 * @returns {{ width: number, height: number }}
 */
export function fitWithin(w, h, max) {
  if (w <= 0 || h <= 0) return { width: 0, height: 0 };
  const scale = Math.min(1, max / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

async function encode(bitmap, max) {
  const { width, height } = fitWithin(bitmap.width, bitmap.height, max);
  const canvas = typeof OffscreenCanvas !== 'undefined'
    ? new OffscreenCanvas(width, height)
    : Object.assign(document.createElement('canvas'), { width, height });
  const ctx = /** @type {any} */ (canvas.getContext('2d'));
  ctx.fillStyle = '#ffffff'; // JPEG has no alpha: flatten transparent PNGs onto white
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  /** @type {Blob} */
  const blob = await new Promise((resolve, reject) => {
    if ('convertToBlob' in canvas) {
      /** @type {any} */ (canvas).convertToBlob({ type: 'image/jpeg', quality: JPEG_QUALITY }).then(resolve, reject);
    } else {
      /** @type {HTMLCanvasElement} */ (canvas).toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/jpeg', JPEG_QUALITY);
    }
  });
  return { blob, width, height };
}

/**
 * Downscale a picture into a display version (<=1024px) and a thumbnail (<=240px).
 * Falls back to the untouched bytes (with a correct MIME type) if decoding is unsupported.
 * @param {Uint8Array} bytes
 * @returns {Promise<{ displayBlob: Blob, thumbBlob: Blob, width: number, height: number }>}
 */
export async function processImage(bytes) {
  const mime = sniffImageMime(bytes);
  const original = new Blob([bytes], { type: mime });
  if (typeof createImageBitmap !== 'function') {
    return { displayBlob: original, thumbBlob: original, width: 0, height: 0 };
  }
  try {
    const bitmap = await createImageBitmap(original);
    try {
      const display = await encode(bitmap, DISPLAY_MAX);
      const thumb = await encode(bitmap, THUMB_MAX);
      // Never make things bigger than the source (already-small files).
      const displayBlob = display.blob.size < original.size ? display.blob : original;
      return { displayBlob, thumbBlob: thumb.blob, width: display.width, height: display.height };
    } finally {
      bitmap.close?.();
    }
  } catch {
    return { displayBlob: original, thumbBlob: original, width: 0, height: 0 };
  }
}
