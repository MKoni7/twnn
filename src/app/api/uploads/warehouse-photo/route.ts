import { NextResponse } from "next/server";
import { LIMITS } from "@/contracts/inputs";
import { DomainError } from "@/contracts/results";
import { requireAdmin } from "@/lib/auth/admin";
import { hashIp } from "@/lib/crypto";
import { ImageError } from "@/lib/images/process";
import { logger } from "@/lib/logger";
import { RATE_LIMITS, rateLimit } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/request";
import { purgeExpiredUploads, storeWarehousePhoto } from "@/server/services/uploads";

// Admin warehouse receiving photo (SECURITY §6, D-23): admin only, multipart, <= LIMITS.imageBytesMax,
// magic-byte sniffed and re-encoded to WebP (metadata stripped), stored under a generated key in the PRIVATE
// bucket. The returned uploadId is consumed by the receive-unit action.

const json = (body: unknown, status: number) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });

const IMAGE_MESSAGES: Record<string, string> = {
  EMPTY: "The file is empty.",
  TOO_LARGE: "Image must be 4 MB or smaller.",
  UNSUPPORTED_TYPE: "Only JPEG, PNG and WebP images are accepted.",
  TOO_MANY_PIXELS: "The image dimensions are too large.",
  CORRUPT: "The image could not be read.",
};

/** Host of an Origin header; null for "null" or a malformed value, which is then treated as cross-origin. */
function originHost(origin: string): string | null {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  let admin;
  try {
    admin = await requireAdmin();
  } catch (e) {
    if (e instanceof DomainError && e.code === "UNAUTHORIZED") return json({ error: "Authentication required." }, 401);
    throw e;
  }

  // Cookies are SameSite=Lax; also refuse cross-origin form posts outright.
  const origin = request.headers.get("origin");
  if (origin && originHost(origin) !== new URL(request.url).host) return json({ error: "Forbidden." }, 403);

  const limit = await rateLimit({ ...RATE_LIMITS.adminUpload, key: hashIp(getClientIp(request.headers)) });
  if (!limit.allowed) return json({ error: "Too many uploads. Try again later." }, 429);

  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > LIMITS.imageBytesMax + 64 * 1024) return json({ error: IMAGE_MESSAGES.TOO_LARGE }, 413);

  let file: FormDataEntryValue | null;
  try {
    file = (await request.formData()).get("file");
  } catch {
    return json({ error: "Invalid upload." }, 400);
  }
  if (!(file instanceof File)) return json({ error: "Choose an image file." }, 400);
  if (file.size > LIMITS.imageBytesMax) return json({ error: IMAGE_MESSAGES.TOO_LARGE }, 413);

  try {
    const stored = await storeWarehousePhoto(admin, new Uint8Array(await file.arrayBuffer()));
    void purgeExpiredUploads().catch(() => {});
    return json({ uploadId: stored.uploadId }, 201);
  } catch (e) {
    if (e instanceof ImageError) return json({ error: IMAGE_MESSAGES[e.code] ?? "The image could not be processed." }, 400);
    logger.error("warehouse photo upload failed", { name: e instanceof Error ? e.name : "unknown" });
    return json({ error: "Upload failed." }, 500);
  }
}
