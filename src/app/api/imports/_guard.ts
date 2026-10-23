import "server-only";
import { NextResponse } from "next/server";
import type { AdminSession } from "@/contracts/admin";
import { DomainError } from "@/contracts/results";
import { requireAdmin } from "@/lib/auth/admin";
import { hashIp } from "@/lib/crypto";
import { logger } from "@/lib/logger";
import { rateLimit } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/request";
import { ImageError } from "@/lib/images/process";
import { InputError } from "@/server/services/common";

// Shared by the admin import Route Handlers: auth first, same-origin check, rate limit, uniform errors.

export const json = (body: unknown, status: number) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Import limits are per admin session IP; bulk image upload needs far more than the single-image limit. */
export const IMPORT_RATE = {
  file: { bucket: "admin_import_file", limit: 30, windowSeconds: 60 * 60 },
  image: { bucket: "admin_import_image", limit: 3000, windowSeconds: 60 * 60 },
  template: { bucket: "admin_import_template", limit: 120, windowSeconds: 60 * 60 },
} as const;

export async function guard(request: Request, rate: (typeof IMPORT_RATE)[keyof typeof IMPORT_RATE], options: { checkOrigin: boolean }): Promise<AdminSession | Response> {
  let admin: AdminSession;
  try {
    admin = await requireAdmin();
  } catch (e) {
    if (e instanceof DomainError && e.code === "UNAUTHORIZED") return json({ error: "Authentication required." }, 401);
    throw e;
  }
  if (options.checkOrigin) {
    // Cookies are SameSite=Lax; also refuse cross-origin posts outright.
    const origin = request.headers.get("origin");
    if (origin && new URL(origin).host !== new URL(request.url).host) return json({ error: "Forbidden." }, 403);
  }
  const limit = await rateLimit({ ...rate, key: hashIp(getClientIp(request.headers)) });
  if (!limit.allowed) return json({ error: "Too many requests. Try again later." }, 429);
  return admin;
}

const IMAGE_MESSAGES: Record<string, string> = {
  EMPTY: "The file is empty.",
  TOO_LARGE: "Image must be 4 MB or smaller.",
  UNSUPPORTED_TYPE: "Only JPEG, PNG and WebP images are accepted.",
  TOO_MANY_PIXELS: "The image dimensions are too large.",
  CORRUPT: "The image could not be read.",
};

export function errorResponse(e: unknown, what: string): Response {
  if (e instanceof InputError) return json({ error: e.message, fieldErrors: e.fieldErrors }, 400);
  if (e instanceof ImageError) return json({ error: IMAGE_MESSAGES[e.code] ?? "The image could not be processed." }, 400);
  if (e instanceof DomainError) {
    const status = e.code === "UNAUTHORIZED" ? 401 : e.code === "NOT_FOUND" ? 404 : 409;
    return json({ error: e.message }, status);
  }
  logger.error(`${what} failed`, { name: e instanceof Error ? e.name : "unknown" });
  return json({ error: "Something went wrong. Please try again." }, 500);
}
