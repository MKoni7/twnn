import { connection } from "next/server";
import { LIMITS, OrderNumber, OrderToken } from "@/contracts/inputs";
import { ImageError } from "@/lib/images/process";
import { logger } from "@/lib/logger";
import { RATE_LIMITS, rateLimitByIp } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/request";
import { imageFailure, MAX_UPLOAD_BODY_BYTES, parseMultipart, readBodyLimited, uploadError, uploadResponse } from "@/lib/uploads/multipart";
import { findReviewableOrder } from "@/server/services/reviews-public";
import { purgeExpiredUploads, storeCustomerUpload } from "@/server/services/uploads";

// Public review photo upload (SECURITY §6, D-15): multipart `file`, `orderNumber`, `token`. The token and the
// completed state of the order are validated BEFORE any image processing; every token failure answers with
// the same 404. Photos go to the PRIVATE bucket and only become public when an admin approves the review.

const NOT_FOUND = () => uploadError(404, "NOT_FOUND", "We couldn't find that order.");

export async function POST(request: Request) {
  await connection();
  try {
    const limit = await rateLimitByIp(RATE_LIMITS.publicUpload, RATE_LIMITS.publicUploadUnknownIp, getClientIp(request.headers));
    if (!limit.allowed) return uploadError(429, "RATE_LIMITED", "Too many uploads. Please try again later.");

    const body = await readBodyLimited(request, MAX_UPLOAD_BODY_BYTES);
    if (!body) return imageFailure("TOO_LARGE");
    const form = await parseMultipart(body, request.headers.get("content-type"));
    if (!form) return uploadError(400, "INVALID", "Invalid upload.");

    const number = OrderNumber.safeParse(Number(form.get("orderNumber")));
    const token = OrderToken.safeParse(form.get("token"));
    if (!number.success || !token.success) return NOT_FOUND();
    if (!(await findReviewableOrder(number.data, token.data))) return NOT_FOUND();

    const file = form.get("file");
    if (!(file instanceof File)) return uploadError(400, "INVALID", "Choose an image file.");
    if (file.size > LIMITS.imageBytesMax) return imageFailure("TOO_LARGE");

    const { uploadId } = await storeCustomerUpload("review", new Uint8Array(await file.arrayBuffer()), String(number.data));
    void purgeExpiredUploads().catch(() => {});
    return uploadResponse({ ok: true, uploadId }, 201);
  } catch (e) {
    if (e instanceof ImageError) return imageFailure(e.code);
    logger.error("review image upload failed", { name: e instanceof Error ? e.name : "unknown" });
    return uploadError(500, "INTERNAL", "Upload failed. Please try again.");
  }
}
