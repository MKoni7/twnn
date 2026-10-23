import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { OrderNumber, OrderToken, ReviewInput } from "@/contracts/inputs";
import type { PublicReviewActions } from "@/contracts/public-actions";
import { fail, ok } from "@/contracts/results";
import { db, schema } from "@/db/client";
import { hashIp, hashToken } from "@/lib/crypto";
import { RATE_LIMITS, rateLimitByIp } from "@/lib/rate-limit";
import { isUniqueViolation, parseInput } from "./common";
import { writeSystemAudit } from "./order-log";
import { guardPublic } from "./public-guard";
import { takePendingUploads } from "./uploads";

// Public review submission (D-15, SECURITY §4): token-gated, completed orders only, one review per order
// item, always lands as `pending` until an admin approves it. Photos come from review pending uploads.

const GENERIC_NOT_FOUND = "We couldn't find that order.";

/** Order id and customer id when the number+token pair is valid AND the order is completed; otherwise null. */
export async function findReviewableOrder(orderNumber: unknown, token: unknown): Promise<{ orderId: string; customerId: string } | null> {
  const n = OrderNumber.safeParse(orderNumber);
  const t = OrderToken.safeParse(token);
  if (!n.success || !t.success) return null;
  const [row] = await db
    .select({ orderId: schema.orders.id, customerId: schema.orders.customerId, status: schema.orders.status })
    .from(schema.orderAccessTokens)
    .innerJoin(schema.orders, eq(schema.orders.id, schema.orderAccessTokens.orderId))
    .where(and(eq(schema.orderAccessTokens.tokenHash, hashToken(t.data)), isNull(schema.orderAccessTokens.revokedAt), eq(schema.orders.number, n.data)))
    .limit(1);
  return row && row.status === "completed" ? { orderId: row.orderId, customerId: row.customerId } : null;
}

/** D-P9: first name + last initial. Deleted/blank parts degrade gracefully. */
export function reviewDisplayName(firstName: string, lastName: string): string {
  const first = firstName.trim();
  const initial = lastName.trim().charAt(0).toUpperCase();
  if (!first || first === "Deleted") return "Verified buyer";
  return initial && lastName.trim() !== "Deleted" ? `${first} ${initial}.` : first;
}

export const submitReview: PublicReviewActions["submitReview"] = (input, ctx) =>
  guardPublic("submitReview", async () => {
    const parsed = parseInput(ReviewInput, input);
    const limit = await rateLimitByIp(RATE_LIMITS.reviewSubmit, RATE_LIMITS.reviewSubmitUnknownIp, ctx.ip);
    if (!limit.allowed) return fail("RATE_LIMITED", "Too many attempts. Please try again later.");
    const ipHash = ctx.ip ? hashIp(ctx.ip) : null;

    type Outcome = "ok" | "not_found" | "conflict";
    const outcome = await db
      .transaction(async (tx): Promise<Outcome> => {
        const [found] = await tx
          .select({ orderId: schema.orders.id, customerId: schema.orders.customerId, status: schema.orders.status, first: schema.orders.contactFirstName, last: schema.orders.contactLastName })
          .from(schema.orderAccessTokens)
          .innerJoin(schema.orders, eq(schema.orders.id, schema.orderAccessTokens.orderId))
          .where(and(eq(schema.orderAccessTokens.tokenHash, hashToken(parsed.token)), isNull(schema.orderAccessTokens.revokedAt), eq(schema.orders.number, parsed.orderNumber)))
          .for("update", { of: schema.orders })
          .limit(1);
        if (!found || found.status !== "completed") return "not_found";

        const [item] = await tx
          .select({ id: schema.orderItems.id, productId: schema.orderItems.productId, status: schema.orderItems.fulfillmentStatus })
          .from(schema.orderItems)
          .where(and(eq(schema.orderItems.id, parsed.orderItemId), eq(schema.orderItems.orderId, found.orderId)));
        if (!item || !item.productId || item.status === "cancelled" || item.status === "refunded") return "not_found";

        const [existing] = await tx.select({ id: schema.reviews.id }).from(schema.reviews).where(eq(schema.reviews.orderItemId, item.id));
        if (existing) return "conflict";

        const uploads = await takePendingUploads(tx, parsed.imageUploadIds, "review", String(parsed.orderNumber));

        const [review] = await tx
          .insert(schema.reviews)
          .values({
            orderItemId: item.id,
            productId: item.productId,
            stars: parsed.stars,
            qualityRating: parsed.qualityRating,
            valueRating: parsed.valueRating,
            fitFeedback: parsed.fitFeedback,
            text: parsed.text || null,
            displayName: reviewDisplayName(found.first ?? "", found.last ?? ""),
            status: "pending",
          })
          .returning({ id: schema.reviews.id });
        if (uploads.length) await tx.insert(schema.reviewImages).values(uploads.map((u) => ({ reviewId: review!.id, storageKey: u.storageKey })));
        await writeSystemAudit(tx, {
          action: "review.submitted",
          entityType: "review",
          entityId: review!.id,
          after: { orderItemId: item.id, stars: parsed.stars, images: uploads.length },
          ipHash,
        });
        return "ok";
      })
      .catch((e: unknown) => {
        if (isUniqueViolation(e)) return "conflict" as const;
        throw e;
      });

    if (outcome === "not_found") return fail("NOT_FOUND", GENERIC_NOT_FOUND);
    if (outcome === "conflict") return fail("CONFLICT", "You've already reviewed this item.");
    return ok({ status: "pending" as const });
  });
