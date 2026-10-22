import "server-only";
import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { PublicReview } from "@/contracts/public";
import { db, schema } from "@/db/client";

const { reviews, reviewImages } = schema;

/** Count and average of approved reviews (rounded to one decimal for display). */
export async function getReviewSummary(productId: string): Promise<{ count: number; averageStars: number | null }> {
  const [row] = await db
    .select({ n: sql<string>`count(*)`, avg: sql<string | null>`avg(${reviews.stars})` })
    .from(reviews)
    .where(and(eq(reviews.productId, productId), eq(reviews.status, "approved")));
  const count = Number(row?.n ?? 0);
  return { count, averageStars: count > 0 && row?.avg != null ? Math.round(Number(row.avg) * 10) / 10 : null };
}

export async function listApprovedReviews(productId: string): Promise<PublicReview[]> {
  if (!/^[0-9a-f-]{36}$/i.test(productId)) return [];
  const rows = await db
    .select({
      id: reviews.id,
      displayName: reviews.displayName,
      stars: reviews.stars,
      qualityRating: reviews.qualityRating,
      valueRating: reviews.valueRating,
      fitFeedback: reviews.fitFeedback,
      text: reviews.text,
      createdAt: reviews.createdAt,
    })
    .from(reviews)
    .where(and(eq(reviews.productId, productId), eq(reviews.status, "approved")))
    .orderBy(desc(reviews.createdAt), asc(reviews.id))
    .limit(100);
  if (rows.length === 0) return [];
  // Only images already copied to the public bucket on approval (public_key set).
  const imageRows = await db
    .select({ reviewId: reviewImages.reviewId, publicKey: reviewImages.publicKey })
    .from(reviewImages)
    .where(and(isNotNull(reviewImages.publicKey), inArray(reviewImages.reviewId, rows.map((r) => r.id))))
    .orderBy(asc(reviewImages.createdAt));
  const keys = new Map<string, string[]>();
  for (const i of imageRows) keys.set(i.reviewId, [...(keys.get(i.reviewId) ?? []), i.publicKey!]);
  return rows.map((r) =>
    PublicReview.parse({
      id: r.id,
      displayName: r.displayName,
      stars: r.stars,
      qualityRating: r.qualityRating,
      valueRating: r.valueRating,
      fitFeedback: r.fitFeedback,
      text: r.text ?? "",
      imageKeys: keys.get(r.id) ?? [],
      createdAt: r.createdAt.toISOString(),
      verifiedPurchase: true,
    }),
  );
}
