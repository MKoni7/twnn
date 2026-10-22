"use server";

import { headers } from "next/headers";
import type { CartQuote } from "@/contracts/public";
import type { SubmitOrderResult } from "@/contracts/public-actions";
import { fail, type ActionResult } from "@/contracts/results";
import { getClientIp } from "@/lib/request";
import { quoteCart, submitOrderRequest } from "@/server/services/public-orders";

/** Read-only re-pricing. The client sends ids and quantities only; the server prices everything. */
export async function quoteCartAction(input: unknown): Promise<ActionResult<CartQuote>> {
  try {
    return await quoteCart(input);
  } catch {
    return fail("INTERNAL", "We couldn't price your request just now. Please try again.");
  }
}

export async function submitOrderRequestAction(input: unknown): Promise<ActionResult<SubmitOrderResult>> {
  try {
    return await submitOrderRequest(input, { ip: getClientIp(await headers()) });
  } catch {
    return fail("INTERNAL", "We couldn't send your request. Please try again.");
  }
}
