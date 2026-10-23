import "server-only";
import { randomUUID } from "node:crypto";
import { ImageError, processImage, type ProcessedImage } from "@/lib/images/process";
import { getStorage } from "@/lib/storage";
import { deleteProductImageFiles } from "../uploads";
import { type FetchOptions, fetchImageSafely, MAX_FETCH_BYTES, SsrfError } from "./ssrf";

export type StoredImage = { key: string; width: number; height: number };

/** Writes the WebP widths to the PUBLIC bucket under a generated key (same layout as admin product uploads). */
export async function storeProcessedImage(processed: ProcessedImage): Promise<StoredImage> {
  const key = `product/${randomUUID()}`;
  const storage = getStorage();
  const written: string[] = [];
  try {
    for (const v of processed.variants) {
      await storage.put("public", `${key}/${v.width}.webp`, v.buffer, { contentType: "image/webp" });
      written.push(`${key}/${v.width}.webp`);
    }
  } catch (e) {
    await Promise.allSettled(written.map((k) => storage.delete("public", k)));
    throw e;
  }
  return { key, width: processed.width, height: processed.height };
}

export const deleteStoredImage = (key: string) => deleteProductImageFiles(key);

const RETRYABLE: ReadonlySet<string> = new Set(["NETWORK", "TIMEOUT"]);

/** SSRF-guarded download -> magic-byte check + WebP re-encode -> public bucket. One retry for transient network errors. */
export async function fetchAndStoreImage(url: string, options: FetchOptions = {}): Promise<StoredImage> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { bytes } = await fetchImageSafely(url, options);
      const processed = await processImage(bytes, { maxBytes: MAX_FETCH_BYTES });
      return await storeProcessedImage(processed);
    } catch (e) {
      lastError = e;
      if (!(e instanceof SsrfError) || !RETRYABLE.has(e.code)) break;
    }
  }
  throw lastError;
}

/** Safe, non-technical reason for a failed image (shown in row issues). Never includes hostnames resolved or raw errors. */
export function describeImageFailure(e: unknown): string {
  if (e instanceof SsrfError) return e.message;
  if (e instanceof ImageError) {
    return e.code === "UNSUPPORTED_TYPE" ? "Only JPEG, PNG and WebP images are accepted." : e.code === "TOO_MANY_PIXELS" ? "The image dimensions are too large." : e.message;
  }
  return "The image could not be stored.";
}
