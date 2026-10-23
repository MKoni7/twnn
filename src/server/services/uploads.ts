import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull, lt } from "drizzle-orm";
import type { AdminSession } from "@/contracts/admin";
import { DomainError } from "@/contracts/results";
import { db, schema } from "@/db/client";
import { IMAGE_WIDTHS } from "@/lib/client/images";
import { processImage } from "@/lib/images/process";
import { getStorage } from "@/lib/storage";
import { assertActiveAdmin } from "./common";
import type { Executor } from "./pricing";

const { pendingUploads } = schema;

export const PENDING_UPLOAD_TTL_MS = 60 * 60 * 1000;

/**
 * Admin product image upload (SECURITY §6): re-encode, store the three WebP widths in the PUBLIC bucket
 * under a server-generated key, and record a pending upload that `attachImage` consumes within an hour.
 */
export async function storePendingImage(admin: AdminSession, input: Uint8Array): Promise<{ uploadId: string; key: string; width: number; height: number }> {
  await assertActiveAdmin(db, admin);
  const processed = await processImage(input);
  const key = `product/${randomUUID()}`;
  const storage = getStorage();
  const written: string[] = [];
  try {
    for (const v of processed.variants) {
      await storage.put("public", `${key}/${v.width}.webp`, v.buffer, { contentType: "image/webp" });
      written.push(`${key}/${v.width}.webp`);
    }
    const [row] = await db
      .insert(pendingUploads)
      .values({
        storageKey: key,
        width: processed.width,
        height: processed.height,
        createdBy: admin.adminId,
        expiresAt: new Date(Date.now() + PENDING_UPLOAD_TTL_MS),
      })
      .returning({ id: pendingUploads.id });
    return { uploadId: row!.id, key, width: processed.width, height: processed.height };
  } catch (e) {
    await Promise.allSettled(written.map((k) => storage.delete("public", k)));
    throw e;
  }
}

export type UploadKind = "product" | "request" | "review" | "warehouse";

/** Admin product uploads live in the public bucket; customer uploads (request/review photos) are PRIVATE until approved. */
const bucketFor = (kind: string): "public" | "private" => (kind === "product" ? "public" : "private");

/**
 * Customer image upload (SECURITY §6): re-encode, store the three WebP widths in the PRIVATE bucket under a
 * generated key and record a pending upload (1 h) that submitCustomRequest / submitReview consume.
 * Throws ImageError for rejected files.
 */
export async function storeCustomerUpload(kind: "request" | "review", input: Uint8Array, scopeRef?: string): Promise<{ uploadId: string }> {
  const processed = await processImage(input);
  const key = `${kind}/${randomUUID()}`;
  const storage = getStorage();
  const written: string[] = [];
  try {
    for (const v of processed.variants) {
      await storage.put("private", `${key}/${v.width}.webp`, v.buffer, { contentType: "image/webp" });
      written.push(`${key}/${v.width}.webp`);
    }
    const largest = processed.variants[processed.variants.length - 1]!;
    const [row] = await db
      .insert(pendingUploads)
      .values({
        storageKey: key,
        kind,
        scopeRef: scopeRef ?? null,
        bytes: largest.buffer.length,
        width: processed.width,
        height: processed.height,
        expiresAt: new Date(Date.now() + PENDING_UPLOAD_TTL_MS),
      })
      .returning({ id: pendingUploads.id });
    return { uploadId: row!.id };
  } catch (e) {
    await Promise.allSettled(written.map((k) => storage.delete("private", k)));
    throw e;
  }
}

/**
 * Admin warehouse receiving photo (SECURITY §6): re-encode (metadata stripped), store the three WebP widths in the
 * PRIVATE bucket under `warehouse/<uuid>` and record a pending upload (1 h) that `receiveUnit` consumes.
 */
export async function storeWarehousePhoto(admin: AdminSession, input: Uint8Array): Promise<{ uploadId: string; key: string }> {
  await assertActiveAdmin(db, admin);
  const processed = await processImage(input);
  const key = `warehouse/${randomUUID()}`;
  const storage = getStorage();
  const written: string[] = [];
  try {
    for (const v of processed.variants) {
      await storage.put("private", `${key}/${v.width}.webp`, v.buffer, { contentType: "image/webp" });
      written.push(`${key}/${v.width}.webp`);
    }
    const largest = processed.variants[processed.variants.length - 1]!;
    const [row] = await db
      .insert(pendingUploads)
      .values({
        storageKey: key,
        kind: "warehouse",
        createdBy: admin.adminId,
        bytes: largest.buffer.length,
        width: processed.width,
        height: processed.height,
        expiresAt: new Date(Date.now() + PENDING_UPLOAD_TTL_MS),
      })
      .returning({ id: pendingUploads.id });
    return { uploadId: row!.id, key };
  } catch (e) {
    await Promise.allSettled(written.map((k) => storage.delete("private", k)));
    throw e;
  }
}

/** Marks a pending upload consumed (single use) and returns it. Throws NOT_FOUND when unknown, used, expired or of another kind. */
export async function takePendingUpload(ex: Executor, uploadId: string, kind: UploadKind = "product") {
  const [row] = await takePendingUploads(ex, [uploadId], kind);
  return row!;
}

/**
 * Consumes several pending uploads of one kind atomically (rows locked, each marked consumed). Duplicated ids
 * count once. `scopeRef` must match for review uploads. Any unknown/expired/used/foreign upload -> NOT_FOUND.
 */
export async function takePendingUploads(ex: Executor, uploadIds: string[], kind: UploadKind, scopeRef?: string) {
  const ids = [...new Set(uploadIds)];
  if (ids.length === 0) return [];
  const rows = await ex.select().from(pendingUploads).where(inArray(pendingUploads.id, ids)).for("update");
  const now = Date.now();
  const bad =
    rows.length !== ids.length ||
    rows.some((r) => r.kind !== kind || r.consumedAt || r.expiresAt.getTime() <= now || (scopeRef !== undefined && r.scopeRef !== scopeRef));
  if (bad) throw new DomainError("NOT_FOUND", "That upload has expired or was already used. Upload the image again.");
  await ex.update(pendingUploads).set({ consumedAt: new Date() }).where(inArray(pendingUploads.id, ids));
  return ids.map((id) => rows.find((r) => r.id === id)!);
}

export async function deleteProductImageFiles(key: string): Promise<void> {
  const storage = getStorage();
  await Promise.allSettled(IMAGE_WIDTHS.map((w) => storage.delete("public", `${key}/${w}.webp`)));
}

/** Deletes the three widths of an image key from a bucket (best effort). */
export async function deleteImageFiles(bucket: "public" | "private", key: string): Promise<void> {
  const storage = getStorage();
  await Promise.allSettled(IMAGE_WIDTHS.map((w) => storage.delete(bucket, `${key}/${w}.webp`)));
}

/** Deletes expired, unattached uploads and their files. Safe to call opportunistically or from a cron. */
export async function purgeExpiredUploads(): Promise<number> {
  const expired = await db
    .select({ id: pendingUploads.id, key: pendingUploads.storageKey, kind: pendingUploads.kind })
    .from(pendingUploads)
    .where(and(isNull(pendingUploads.consumedAt), lt(pendingUploads.expiresAt, new Date())));
  for (const u of expired) {
    await deleteImageFiles(bucketFor(u.kind), u.key);
    await db.delete(pendingUploads).where(eq(pendingUploads.id, u.id));
  }
  return expired.length;
}
