import { NextResponse } from "next/server";
import { DomainError } from "@/contracts/results";
import { requireAdmin } from "@/lib/auth/admin";
import { logger } from "@/lib/logger";
import { getStorage, usesRemoteStorage } from "@/lib/storage";

// Admin-only access to the PRIVATE bucket (custom-request photos, pending review photos). Authorization first,
// then the key shape is validated (no traversal, only known customer-upload kinds). With R2 the admin is
// redirected to a short-lived presigned URL; with the local adapter the bytes are streamed to the admin.

const KEY = /^(request|review|warehouse)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/(400|800|1600)\.webp$/;
const SIGNED_URL_SECONDS = 120;

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const status = (code: number, body: string) => new NextResponse(body, { status: code, headers });

export async function GET(_request: Request, ctx: { params: Promise<{ key: string[] }> }) {
  try {
    await requireAdmin();
  } catch (e) {
    if (e instanceof DomainError && e.code === "UNAUTHORIZED") return status(401, "Authentication required.");
    throw e;
  }

  const { key: segments } = await ctx.params;
  const key = segments.join("/");
  if (!KEY.test(key)) return status(404, "Not found");

  try {
    const storage = getStorage();
    if (usesRemoteStorage()) {
      const url = await storage.getSignedUrl("private", key, { expiresInSeconds: SIGNED_URL_SECONDS });
      return new NextResponse(null, { status: 302, headers: { ...headers, Location: url } });
    }
    const body = await storage.get("private", key);
    if (!body) return status(404, "Not found");
    return new NextResponse(new Uint8Array(body), { status: 200, headers: { ...headers, "Content-Type": "image/webp", "Content-Length": String(body.length), "Content-Disposition": "inline" } });
  } catch (e) {
    logger.error("private file read failed", { message: e instanceof Error ? e.message : "unknown" });
    return status(500, "Could not read the file.");
  }
}
