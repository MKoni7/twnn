"use server";

import { z } from "zod";
import type { PublicProductCard } from "@/contracts/public";
import { fail, ok, type ActionResult } from "@/contracts/results";
import { getProductCardsByIds } from "@/server/public";

const Input = z.strictObject({ ids: z.array(z.uuid()).max(100) });

/**
 * Current public cards for the browser-local wishlist ids. Inactive or removed products are simply absent.
 * Needs `getProductCardsByIds(ids)` in src/server/public (backend follow-up if missing).
 */
export async function getWishlistProducts(input: { ids: string[] }): Promise<ActionResult<PublicProductCard[]>> {
  const parsed = Input.safeParse(input);
  if (!parsed.success) return fail("VALIDATION", "Your wishlist could not be read.");
  if (parsed.data.ids.length === 0) return ok([]);
  try {
    return ok(await getProductCardsByIds(parsed.data.ids));
  } catch {
    return fail("INTERNAL", "We couldn't load your wishlist. Please try again.");
  }
}
