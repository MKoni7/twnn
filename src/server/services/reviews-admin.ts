import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { AdminSession } from "@/contracts/admin";
import { DomainError } from "@/contracts/results";
import { db, schema } from "@/db/client";
import { IMAGE_WIDTHS } from "@/lib/client/images";
import { getStorage } from "@/lib/storage";
import { assertActiveAdmin, parseInput, writeAudit } from "./common";
import { ADMIN_LIST_PAGE_SIZE, ModerateReviewInput, ReviewListQuery } from "./crm-inputs";
import { deleteImageFiles } from "./uploads";

// Review moderation (D-15, docs/ADMIN.md). Photos stay in the PRIVATE bucket until a review is approved;
// approval copies the already re-encoded widths to the PUBLIC bucket under a fresh key and sets public_key.

const { reviews, reviewImages, orderItems, orders } = schema;

export async function listReviewsAdmin(raw: Record<string, unknown>) {
  const query = ReviewListQuery.parse(raw);
  const [rows, [total], statusCounts] = await Promise.all([
    db
      .select({
        id: reviews.id,
        stars: reviews.stars,
        qualityRating: reviews.qualityRating,
        valueRating: reviews.valueRating,
        fitFeedback: reviews.fitFeedback,
        text: reviews.text,
        displayName: reviews.displayName,
        status: reviews.status,
        createdAt: reviews.createdAt,
        moderatedAt: reviews.moderatedAt,
        productName: orderItems.productName,
        orderNumber: orders.number,
        customerId: orders.customerId,
      })
      .from(reviews)
      .innerJoin(orderItems, eq(orderItems.id, reviews.orderItemId))
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .where(eq(reviews.status, query.status))
      .orderBy(desc(reviews.createdAt), asc(reviews.id))
      .limit(ADMIN_LIST_PAGE_SIZE)
      .offset((query.page - 1) * ADMIN_LIST_PAGE_SIZE),
    db.select({ n: sql<number>`count(*)::int` }).from(reviews).where(eq(reviews.status, query.status)),
    db.select({ status: reviews.status, n: sql<number>`count(*)::int` }).from(reviews).groupBy(reviews.status),
  ]);
  const images = rows.length
    ? await db
        .select({ id: reviewImages.id, reviewId: reviewImages.reviewId, storageKey: reviewImages.storageKey, publicKey: reviewImages.publicKey })
        .from(reviewImages)
        .where(inArray(reviewImages.reviewId, rows.map((r) => r.id)))
        .orderBy(asc(reviewImages.createdAt), asc(reviewImages.id))
    : [];
  const counts: Record<string, number> = { pending: 0, approved: 0, rejected: 0 };
  for (const r of statusCounts) counts[r.status] = r.n;
  return {
    query,
    rows: rows.map((r) => ({ ...r, images: images.filter((i) => i.reviewId === r.id) })),
    total: total?.n ?? 0,
    pageSize: ADMIN_LIST_PAGE_SIZE,
    counts,
  };
}

export async function getReviewDashboardCount(): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(reviews).where(eq(reviews.status, "pending"));
  return row?.n ?? 0;
}

/** Copies one image's widths private -> public. Returns the new public base key; cleans up after itself on failure. */
async function copyToPublic(privateKey: string): Promise<string> {
  const storage = getStorage();
  const publicKey = `review/${randomUUID()}`;
  try {
    for (const w of IMAGE_WIDTHS) {
      const bytes = await storage.get("private", `${privateKey}/${w}.webp`);
      if (!bytes) throw new Error("Stored review photo is missing.");
      await storage.put("public", `${publicKey}/${w}.webp`, bytes, { contentType: "image/webp" });
    }
    return publicKey;
  } catch (e) {
    await deleteImageFiles("public", publicKey);
    throw e;
  }
}

type Decision = "approved" | "rejected";

/** pending -> approved | rejected; an approved review can be taken down (rejected) and a rejected one approved. */
export async function moderateReview(admin: AdminSession, raw: unknown): Promise<{ status: Decision; productId: string }> {
  const input = parseInput(ModerateReviewInput, raw);
  const to: Decision = input.decision === "approve" ? "approved" : "rejected";
  const copied: string[] = [];
  let removeAfterCommit: string[] = [];
  try {
    const result = await db.transaction(async (tx) => {
      await assertActiveAdmin(tx, admin);
      const [review] = await tx.select().from(reviews).where(eq(reviews.id, input.id)).for("update");
      if (!review) throw new DomainError("NOT_FOUND", "Review not found.");
      if (review.status === to) throw new DomainError("CONFLICT", `This review is already ${to}.`);
      const images = await tx.select().from(reviewImages).where(eq(reviewImages.reviewId, review.id)).orderBy(asc(reviewImages.createdAt), asc(reviewImages.id));

      if (to === "approved") {
        for (const img of images) {
          if (img.publicKey) continue;
          const publicKey = await copyToPublic(img.storageKey);
          copied.push(publicKey);
          await tx.update(reviewImages).set({ publicKey }).where(eq(reviewImages.id, img.id));
        }
      } else {
        // Taking a review down also takes its photos off the public bucket (the private originals stay).
        removeAfterCommit = images.flatMap((i) => (i.publicKey ? [i.publicKey] : []));
        if (removeAfterCommit.length) await tx.update(reviewImages).set({ publicKey: null }).where(and(eq(reviewImages.reviewId, review.id)));
      }
      await tx.update(reviews).set({ status: to, moderatedBy: admin.adminId, moderatedAt: new Date(), updatedAt: new Date() }).where(eq(reviews.id, review.id));
      await writeAudit(tx, admin, {
        action: to === "approved" ? "review.approved" : "review.rejected",
        entityType: "review",
        entityId: review.id,
        before: { status: review.status },
        after: { status: to, images: images.length },
      });
      return { status: to, productId: review.productId };
    });
    await Promise.allSettled(removeAfterCommit.map((k) => deleteImageFiles("public", k)));
    return result;
  } catch (e) {
    // The transaction rolled back: remove the public copies it made.
    await Promise.allSettled(copied.map((k) => deleteImageFiles("public", k)));
    throw e;
  }
}
