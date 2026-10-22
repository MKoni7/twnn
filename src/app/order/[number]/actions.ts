"use server";

import { headers } from "next/headers";
import type { ReviewInput } from "@/contracts/inputs";
import { fail, type ActionResult } from "@/contracts/results";
import { getClientIp } from "@/lib/request";
import { acceptQuote } from "@/server/services/public-orders";
import { submitReview } from "@/server/services/reviews-public";

/** Input: { orderNumber, token, revision }. The token is read by the client from the current URL at click time. */
export async function acceptQuoteAction(input: unknown): Promise<ActionResult<{ status: "awaiting_payment" }>> {
  try {
    return await acceptQuote(input, { ip: getClientIp(await headers()) });
  } catch {
    return fail("INTERNAL", "We couldn't accept the quote. Please try again.");
  }
}

/** Input is a ReviewInput-shaped object (the service parses it). The token is read client-side at submit time. */
export async function submitReviewAction(input: Omit<ReviewInput, "imageUploadIds"> & { imageUploadIds: string[] }): Promise<ActionResult<{ status: "pending" }>> {
  try {
    return await submitReview(input, { ip: getClientIp(await headers()) });
  } catch {
    return fail("INTERNAL", "We couldn't send your review. Please try again.");
  }
}
