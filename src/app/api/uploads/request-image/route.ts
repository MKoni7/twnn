import { connection } from "next/server";
import { LIMITS } from "@/contracts/inputs";
import { hashIp } from "@/lib/crypto";
import { ImageError } from "@/lib/images/process";
import { logger } from "@/lib/logger";
import { RATE_LIMITS, rateLimitByIp } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/request";
import { imageFailure, MAX_UPLOAD_BODY_BYTES, parseMultipart, readBodyLimited, uploadError, uploadResponse } from "@/lib/uploads/multipart";
import { purgeExpiredUploads, storeCustomerUpload } from "@/server/services/uploads";

// Public custom-request photo upload (SECURITY §6–7, D-23): anonymous, rate limited per IP, multipart field
// `file` <= 4 MB. The body is read with a hard cap, magic-byte sniffed and re-encoded to WebP by processImage
// (drops EXIF and any appended payload), and stored in the PRIVATE bucket as a pending upload (1 h).
// Every outcome answers with the UploadResponse JSON shape.

export async function POST(request: Request) {
  await connection();
  try {
    const limit = await rateLimitByIp(RATE_LIMITS.publicUpload, RATE_LIMITS.publicUploadUnknownIp, getClientIp(request.headers));
    if (!limit.allowed) return uploadError(429, "RATE_LIMITED", "Too many uploads. Please try again later.");

    const body = await readBodyLimited(request, MAX_UPLOAD_BODY_BYTES);
    if (!body) return imageFailure("TOO_LARGE");
    const form = await parseMultipart(body, request.headers.get("content-type"));
    const file = form?.get("file");
    if (!(file instanceof File)) return uploadError(400, "INVALID", "Choose an image file.");
    if (file.size > LIMITS.imageBytesMax) return imageFailure("TOO_LARGE");

    const { uploadId } = await storeCustomerUpload("request", new Uint8Array(await file.arrayBuffer()));
    void purgeExpiredUploads().catch(() => {});
    return uploadResponse({ ok: true, uploadId }, 201);
  } catch (e) {
    if (e instanceof ImageError) return imageFailure(e.code);
    logger.error("request image upload failed", { name: e instanceof Error ? e.name : "unknown", ip: hashIp(getClientIp(request.headers)).slice(0, 8) });
    return uploadError(500, "INTERNAL", "Upload failed. Please try again.");
  }
}
