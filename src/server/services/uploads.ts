import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, isNull, lt } from "drizzle-orm";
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

/** Marks a pending upload consumed (single use) and returns it. Throws NOT_FOUND when unknown, used or expired. */
export async function takePendingUpload(ex: Executor, uploadId: string) {
  const [row] = await ex
    .select()
    .from(pendingUploads)
    .where(eq(pendingUploads.id, uploadId))
    .for("update");
  if (!row || row.consumedAt || row.expiresAt.getTime() <= Date.now()) {
    throw new DomainError("NOT_FOUND", "That upload has expired or was already used. Upload the image again.");
  }
  await ex.update(pendingUploads).set({ consumedAt: new Date() }).where(eq(pendingUploads.id, uploadId));
  return row;
}

export async function deleteProductImageFiles(key: string): Promise<void> {
  const storage = getStorage();
  await Promise.allSettled(IMAGE_WIDTHS.map((w) => storage.delete("public", `${key}/${w}.webp`)));
}

/** Deletes expired, unattached uploads and their files. Safe to call opportunistically or from a cron. */
export async function purgeExpiredUploads(): Promise<number> {
  const expired = await db
    .select({ id: pendingUploads.id, key: pendingUploads.storageKey })
    .from(pendingUploads)
    .where(and(isNull(pendingUploads.consumedAt), lt(pendingUploads.expiresAt, new Date())));
  for (const u of expired) {
    await deleteProductImageFiles(u.key);
    await db.delete(pendingUploads).where(eq(pendingUploads.id, u.id));
  }
  return expired.length;
}
