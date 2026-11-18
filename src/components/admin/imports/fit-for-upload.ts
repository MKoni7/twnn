// Brings an import photo within the upload limits in the admin's browser before it is sent (4 MB per request,
// Vercel's body cap; 36 MP decoded on the server). Yupoo originals and size charts are often larger, so they
// are scaled down and re-encoded as JPEG. Nothing is lost on the site: stored variants are at most 1600 px.
// Photos already within the limits are sent unchanged.

export const UPLOAD_MAX_BYTES = 4 * 1024 * 1024;
/** Re-encode above this many pixels (the server refuses more than 36 MP). */
const PIXELS_LIMIT = 30_000_000;
/** Size a re-encoded photo aims for: ample for 1600 px variants, small enough to upload quickly. */
const TARGET_PIXELS = 12_000_000;
/** Canvas side limit in browsers. */
const MAX_SIDE = 16_000;
/** A little under the cap, for multipart overhead. */
const TARGET_BYTES = UPLOAD_MAX_BYTES - 128 * 1024;

const encode = (canvas: HTMLCanvasElement, quality: number) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));

/** The photo itself when it fits, a smaller JPEG when it does not, or null when it cannot be read or shrunk. */
export async function fitForUpload(photo: Blob): Promise<Blob | null> {
  if (photo.size === 0) return null;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(photo);
  } catch {
    // Not decodable here; let the server decide (it sniffs and rejects what it cannot read).
    return photo.size <= UPLOAD_MAX_BYTES ? photo : null;
  }
  try {
    const { width, height } = bitmap;
    if (photo.size <= UPLOAD_MAX_BYTES && width * height <= PIXELS_LIMIT) return photo;
    let scale = Math.min(1, Math.sqrt(TARGET_PIXELS / (width * height)), MAX_SIDE / Math.max(width, height));
    for (let attempt = 0; attempt < 5; attempt++, scale *= 0.75) {
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      // JPEG has no transparency: transparent PNG areas become white, not black.
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const out = await encode(canvas, attempt === 0 ? 0.9 : 0.82);
      canvas.width = canvas.height = 0;
      if (out && out.size <= TARGET_BYTES) return out;
    }
    return null;
  } finally {
    bitmap.close();
  }
}
