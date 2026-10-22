import "server-only";
import sharp from "sharp";
import { LIMITS } from "@/contracts/inputs";
import { IMAGE_WIDTHS, type ImageWidth } from "@/lib/client/images";

// Upload image pipeline core (docs/SECURITY.md §6, D-23): magic-byte sniffing, size and
// decompression-bomb limits, then a full re-encode to WebP at the pre-generated widths.
// Re-encoding drops every original byte, so EXIF/GPS, ICC and polyglot payloads do not survive.

/** ~36 megapixels (e.g. 6000 x 6000): above any legitimate product photo, below bomb territory. */
export const MAX_INPUT_PIXELS = 36_000_000;
const WEBP_QUALITY = 80;

export const IMAGE_ERROR_CODES = ["EMPTY", "TOO_LARGE", "UNSUPPORTED_TYPE", "TOO_MANY_PIXELS", "CORRUPT"] as const;
export type ImageErrorCode = (typeof IMAGE_ERROR_CODES)[number];

export class ImageError extends Error {
  constructor(
    readonly code: ImageErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ImageError";
  }
}

export type ImageVariant = {
  /** Target max width; the file is stored at `{key}/{width}.webp`. */
  width: ImageWidth;
  buffer: Buffer;
  /** Actual encoded dimensions (never larger than the source: no upscaling). */
  outWidth: number;
  outHeight: number;
};

export type ProcessedImage = {
  variants: ImageVariant[];
  /** Dimensions of the largest variant, stored on product_images. */
  width: number;
  height: number;
};

export type DetectedImageType = "jpeg" | "png" | "webp";

/** Sniffs the real type from the leading bytes; the client-declared MIME type is never trusted. */
export function detectImageType(b: Uint8Array): DetectedImageType | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (
    b.length >= 8 &&
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)
  ) {
    return "png";
  }
  if (
    b.length >= 12 &&
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && // RIFF
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50 // WEBP
  ) {
    return "webp";
  }
  return null;
}

export async function processImage(
  input: Buffer | Uint8Array,
  options: { maxBytes?: number } = {},
): Promise<ProcessedImage> {
  const maxBytes = options.maxBytes ?? LIMITS.imageBytesMax;
  if (input.length === 0) throw new ImageError("EMPTY", "The file is empty.");
  if (input.length > maxBytes) throw new ImageError("TOO_LARGE", "The image is too large.");
  if (detectImageType(input) === null) throw new ImageError("UNSUPPORTED_TYPE", "Only JPEG, PNG and WebP images are accepted.");

  const buffer = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  try {
    const meta = await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" }).metadata();
    if (!meta.width || !meta.height) throw new ImageError("CORRUPT", "The image could not be read.");

    const variants: ImageVariant[] = [];
    for (const width of IMAGE_WIDTHS) {
      const { data, info } = await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" })
        .rotate() // apply EXIF orientation before the metadata is dropped
        .resize({ width, withoutEnlargement: true })
        .webp({ quality: WEBP_QUALITY })
        .toBuffer({ resolveWithObject: true });
      variants.push({ width, buffer: data, outWidth: info.width, outHeight: info.height });
    }
    const largest = variants[variants.length - 1]!;
    return { variants, width: largest.outWidth, height: largest.outHeight };
  } catch (e) {
    if (e instanceof ImageError) throw e;
    if (e instanceof Error && /pixel limit|exceeds/i.test(e.message)) {
      throw new ImageError("TOO_MANY_PIXELS", "The image dimensions are too large.");
    }
    throw new ImageError("CORRUPT", "The image could not be read.");
  }
}
