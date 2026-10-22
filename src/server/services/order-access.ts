import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { OrderNumber, OrderToken } from "@/contracts/inputs";
import { db, schema } from "@/db/client";
import { hashToken } from "@/lib/crypto";

/**
 * True only for an existing order number paired with its ACTIVE token (SECURITY §4). Read-only: it does not
 * touch last_used_at. Used by src/proxy.ts so every failure mode can answer with a real HTTP 404 before the
 * page streams (Next cannot change the status once a static shell has been sent).
 */
export async function isValidOrderLink(numberSegment: string, token: string | null): Promise<boolean> {
  const n = OrderNumber.safeParse(numberSegment);
  const t = OrderToken.safeParse(token ?? "");
  if (!n.success || !t.success) return false;
  const [row] = await db
    .select({ id: schema.orderAccessTokens.id })
    .from(schema.orderAccessTokens)
    .innerJoin(schema.orders, eq(schema.orders.id, schema.orderAccessTokens.orderId))
    .where(and(eq(schema.orderAccessTokens.tokenHash, hashToken(t.data)), isNull(schema.orderAccessTokens.revokedAt), eq(schema.orders.number, n.data)))
    .limit(1);
  return !!row;
}
