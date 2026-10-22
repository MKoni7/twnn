// Client-side image preparation for request-item uploads. The server still validates magic bytes,
// re-encodes and strips metadata (docs/SECURITY.md section 6); this only keeps uploads small.

export const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const MAX_SIDE = 2000;
/** Quality steps tried (best first) before shrinking dimensions. */
export const QUALITY_STEPS = [0.85, 0.72, 0.6, 0.45] as const;

export function isAcceptedType(type: string): boolean {
  return (ACCEPTED_TYPES as readonly string[]).includes(type);
}

/** Scales (width, height) down so the longest side is at most `maxSide`; never upscales. Integer output, min 1. */
export function fitWithin(width: number, height: number, maxSide: number = MAX_SIDE): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= maxSide || longest <= 0) return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
  const scale = maxSide / longest;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Human file size, e.g. "3.2 MB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function decode(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (typeof createImageBitmap === "function") {
    const bmp = await createImageBitmap(file);
    return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => {} };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * Downscales to at most MAX_SIDE px and re-encodes (WebP, falling back to JPEG) until under `maxBytes`.
 * Throws if the image cannot be decoded or cannot be made small enough.
 */
export async function prepareImage(file: File, maxBytes: number): Promise<Blob> {
  const decoded = await decode(file);
  try {
    let { width, height } = fitWithin(decoded.width, decoded.height);
    for (let shrink = 0; shrink < 4; shrink++) {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas unavailable");
      ctx.drawImage(decoded.source, 0, 0, width, height);
      for (const q of QUALITY_STEPS) {
        let blob = await toBlob(canvas, "image/webp", q);
        if (!blob || blob.type !== "image/webp") blob = await toBlob(canvas, "image/jpeg", q);
        if (blob && blob.size <= maxBytes) return blob;
      }
      ({ width, height } = fitWithin(width, height, Math.round(Math.max(width, height) * 0.75)));
    }
    throw new Error("Image is too large");
  } finally {
    decoded.close();
  }
}
