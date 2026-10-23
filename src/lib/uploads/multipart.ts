import "server-only";
import { NextResponse } from "next/server";
import { LIMITS } from "@/contracts/inputs";
import type { UploadResponse } from "@/contracts/public-actions";
import type { ImageErrorCode } from "@/lib/images/process";

// Shared plumbing for the public (customer) upload routes: bounded body reads and JSON error responses
// in the frozen UploadResponse shape (docs/SECURITY.md §6).

/** Multipart framing overhead allowed on top of the image limit (boundaries, other small text fields). */
const OVERHEAD_BYTES = 64 * 1024;
export const MAX_UPLOAD_BODY_BYTES = LIMITS.imageBytesMax + OVERHEAD_BYTES;

export function uploadResponse(body: UploadResponse, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}

export const uploadError = (status: number, code: string, message: string): NextResponse => uploadResponse({ ok: false, error: { code, message } }, status);

const IMAGE_FAILURES: Record<ImageErrorCode, { status: number; message: string }> = {
  EMPTY: { status: 400, message: "The file is empty." },
  TOO_LARGE: { status: 413, message: "Image must be 4 MB or smaller." },
  UNSUPPORTED_TYPE: { status: 415, message: "Only JPEG, PNG and WebP images are accepted." },
  TOO_MANY_PIXELS: { status: 422, message: "The image dimensions are too large." },
  CORRUPT: { status: 422, message: "The image could not be read." },
};

export const imageFailure = (code: ImageErrorCode): NextResponse => uploadError(IMAGE_FAILURES[code].status, code, IMAGE_FAILURES[code].message);

/**
 * Reads the request body without ever holding more than `maxBytes`: the declared Content-Length is checked
 * first, then the stream is counted and cancelled as soon as the limit is crossed. Returns null when exceeded.
 */
export async function readBodyLimited(request: Request, maxBytes: number): Promise<Uint8Array | null> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/** Parses an already-bounded multipart body. Returns null for anything that is not valid multipart/form-data. */
export async function parseMultipart(body: Uint8Array, contentType: string | null): Promise<FormData | null> {
  if (!contentType || !/^multipart\/form-data;/i.test(contentType)) return null;
  try {
    return await new Response(body as BodyInit, { headers: { "content-type": contentType } }).formData();
  } catch {
    return null;
  }
}
