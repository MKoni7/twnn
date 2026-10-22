"use server";

import { headers } from "next/headers";
import { fail, type ActionResult } from "@/contracts/results";
import { getClientIp } from "@/lib/request";
import { acceptQuote } from "@/server/services/public-orders";

/** Input: { orderNumber, token, revision }. The token is read by the client from the current URL at click time. */
export async function acceptQuoteAction(input: unknown): Promise<ActionResult<{ status: "awaiting_payment" }>> {
  try {
    return await acceptQuote(input, { ip: getClientIp(await headers()) });
  } catch {
    return fail("INTERNAL", "We couldn't accept the quote. Please try again.");
  }
}
