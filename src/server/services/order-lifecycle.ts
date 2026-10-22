import "server-only";
import { and, eq, lt } from "drizzle-orm";
import { db, schema } from "@/db/client";
import { assertOrderTransition } from "@/domain/orders/status-machine";
import type { OrderStatus } from "@/contracts/enums";
import { recordOrderEvent, statusChangeEvent, writeSystemAudit } from "./order-log";
import type { Executor } from "./pricing";

/** quote_confirmed -> quote_expired inside the caller's transaction (customer attempt or cron sweep). */
export async function expireQuoteTx(ex: Executor, order: { id: string; status: OrderStatus; quoteRevision: number }, via: "customer_attempt" | "cron"): Promise<void> {
  const to = assertOrderTransition(order.status, "expire_quote");
  await ex.update(schema.orders).set({ status: to, updatedAt: new Date() }).where(eq(schema.orders.id, order.id));
  await recordOrderEvent(
    ex,
    statusChangeEvent(order.id, order.status, to, `Quote revision ${order.quoteRevision} expired.`, "system", null, { data: { revision: order.quoteRevision, via } }),
  );
  await writeSystemAudit(ex, {
    action: "order.quote_expired",
    entityType: "order",
    entityId: order.id,
    before: { status: order.status },
    after: { status: to, revision: order.quoteRevision, via },
  });
}

/**
 * Cron: moves every quote_confirmed order past quote_expires_at to quote_expired. One transaction per
 * order, re-checked under a row lock so a concurrent acceptance wins cleanly.
 */
export async function expireDueQuotes(now = new Date()): Promise<{ expired: number }> {
  const due = await db
    .select({ id: schema.orders.id })
    .from(schema.orders)
    .where(and(eq(schema.orders.status, "quote_confirmed"), lt(schema.orders.quoteExpiresAt, now)));
  let expired = 0;
  for (const { id } of due) {
    const done = await db.transaction(async (tx) => {
      const [o] = await tx.select().from(schema.orders).where(eq(schema.orders.id, id)).for("update");
      if (!o || o.status !== "quote_confirmed" || !o.quoteExpiresAt || o.quoteExpiresAt >= now) return false;
      await expireQuoteTx(tx, { id: o.id, status: o.status as OrderStatus, quoteRevision: o.quoteRevision }, "cron");
      return true;
    });
    if (done) expired++;
  }
  return { expired };
}
