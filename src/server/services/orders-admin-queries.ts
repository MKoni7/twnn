import "server-only";
import { and, asc, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import type { OrderStatus } from "@/contracts/enums";
import { grams } from "@/contracts/money";
import { db, schema } from "@/db/client";
import { standardLogisticsEstimate } from "@/domain";
import { buildContactLinks } from "@/lib/contact-links";
import { listOrderEmails } from "./order-email";
import { snapshotDifferences } from "./customer-match";
import { ORDER_PAGE_SIZE, OrderListQuery } from "./order-inputs";
import { loadSettingsVersion } from "./pricing";

// Admin read side for Orders and the dashboard counts (docs/ADMIN.md). Callers run requireAdminPage() first;
// these functions assume an authorized admin and may return private fields.

const { orders, customers, orderItems } = schema;

const ACTIVE_ITEM_SQL = sql`oi.fulfillment_status not in ('cancelled', 'refunded')`;
const FULFILLING_SQL = sql`exists (select 1 from order_items oi where oi.order_id = ${orders.id} and oi.fulfillment_status not in ('pending', 'queued', 'cancelled', 'refunded'))`;

function filters(q: OrderListQuery): SQL[] {
  const where: SQL[] = [];
  if (q.tab === "in_fulfillment") where.push(eq(orders.status, "paid"), FULFILLING_SQL);
  else if (q.tab !== "all") where.push(eq(orders.status, q.tab));

  if (q.q) {
    const like = `%${q.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    const digits = q.q.replace(/\D/g, "");
    const conds: (SQL | undefined)[] = [
      ilike(customers.email, like),
      sql`(${customers.firstName} || ' ' || ${customers.lastName}) ilike ${like}`,
    ];
    if (/^\d{1,12}$/.test(q.q.replace(/^#/, ""))) conds.push(eq(orders.number, Number(q.q.replace(/^#/, ""))));
    if (digits.length >= 4) conds.push(sql`regexp_replace(coalesce(${customers.phone}, ''), '[^0-9]', '', 'g') like ${`%${digits}%`}`);
    where.push(or(...conds)!);
  }
  if (q.shipping) where.push(eq(orders.shippingClass, q.shipping));
  if (q.urgent) where.push(sql`${orders.customerNote} like '[Urgent]%'`);
  if (q.expiring) where.push(eq(orders.status, "quote_confirmed"), sql`${orders.quoteExpiresAt} >= now() and ${orders.quoteExpiresAt} < now() + interval '48 hours'`);
  if (q.expired) where.push(sql`(${orders.status} = 'quote_expired' or (${orders.status} = 'quote_confirmed' and ${orders.quoteExpiresAt} < now()))`);
  if (q.emailFailed) where.push(sql`exists (select 1 from email_log e where e.order_id = ${orders.id} and e.status = 'failed')`);
  return where;
}

export async function listOrders(raw: Record<string, unknown>) {
  const query = OrderListQuery.parse(raw);
  const where = filters(query);
  const condition = where.length ? and(...where) : undefined;

  const [rows, [totalRow], statusCounts, [fulfilling]] = await Promise.all([
    db
      .select({
        id: orders.id,
        number: orders.number,
        status: orders.status,
        createdAt: orders.createdAt,
        shippingClass: orders.shippingClass,
        quoteExpiresAt: orders.quoteExpiresAt,
        urgent: sql<boolean>`coalesce(${orders.customerNote} like '[Urgent]%', false)`,
        totalCents: sql<number>`coalesce(${orders.quotedTotalCents}, ${orders.estTotalCents})::int`,
        isEstimate: sql<boolean>`${orders.quoteRevision} = 0`,
        firstName: customers.firstName,
        lastName: customers.lastName,
        itemCount: sql<number>`(select count(*)::int from order_items oi where oi.order_id = ${orders.id} and ${ACTIVE_ITEM_SQL})`,
        emailFailed: sql<boolean>`exists (select 1 from email_log e where e.order_id = ${orders.id} and e.status = 'failed')`,
      })
      .from(orders)
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .where(condition)
      .orderBy(desc(orders.createdAt), desc(orders.number))
      .limit(ORDER_PAGE_SIZE)
      .offset((query.page - 1) * ORDER_PAGE_SIZE),
    db.select({ n: sql<number>`count(*)::int` }).from(orders).innerJoin(customers, eq(customers.id, orders.customerId)).where(condition),
    db.select({ status: orders.status, n: sql<number>`count(*)::int` }).from(orders).groupBy(orders.status),
    db.select({ n: sql<number>`count(*)::int` }).from(orders).where(and(eq(orders.status, "paid"), FULFILLING_SQL)),
  ]);

  const counts: Record<string, number> = { all: statusCounts.reduce((s, r) => s + r.n, 0), in_fulfillment: fulfilling?.n ?? 0 };
  for (const r of statusCounts) counts[r.status] = r.n;
  return { query, rows, total: totalRow?.n ?? 0, pageSize: ORDER_PAGE_SIZE, counts };
}

export async function getAdminOrder(number: number) {
  const [row] = await db
    .select({ order: orders, customer: customers })
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .where(eq(orders.number, number));
  if (!row) return null;
  const { order, customer } = row;

  const [items, adjustments, payments, events, tokens, emails, settings] = await Promise.all([
    db.select().from(orderItems).where(eq(orderItems.orderId, order.id)).orderBy(asc(orderItems.lineNo)),
    db.select().from(schema.orderAdjustments).where(eq(schema.orderAdjustments.orderId, order.id)).orderBy(asc(schema.orderAdjustments.createdAt)),
    db.select().from(schema.payments).where(eq(schema.payments.orderId, order.id)).orderBy(asc(schema.payments.receivedAt)),
    db.select().from(schema.orderEvents).where(eq(schema.orderEvents.orderId, order.id)).orderBy(desc(schema.orderEvents.createdAt), desc(schema.orderEvents.id)),
    db
      .select({
        id: schema.orderAccessTokens.id,
        createdAt: schema.orderAccessTokens.createdAt,
        createdBy: schema.orderAccessTokens.createdBy,
        revokedAt: schema.orderAccessTokens.revokedAt,
        lastUsedAt: schema.orderAccessTokens.lastUsedAt,
        // Whether the link can be revealed (D-D17 ciphertext present); the link itself is fetched on demand (D-D22).
        recoverable: sql<boolean>`${schema.orderAccessTokens.tokenCiphertext} is not null`,
      })
      .from(schema.orderAccessTokens)
      .where(eq(schema.orderAccessTokens.orderId, order.id))
      .orderBy(desc(schema.orderAccessTokens.createdAt)),
    listOrderEmails(order.id),
    loadSettingsVersion(db),
  ]);

  const active = items.filter((i) => i.fulfillmentStatus !== "cancelled" && i.fulfillmentStatus !== "refunded");
  // Engine reference for the logistics field (admin may override it in the quote).
  const standardEstimate =
    active.length > 0
      ? standardLogisticsEstimate({ lines: active.map((i) => ({ unitWeightG: grams(i.estUnitWeightG ?? 0), quantity: i.quantity })), shipping: settings.data.shipping })
      : null;

  const status = order.status as OrderStatus;
  const displayTotal = order.quotedTotalCents ?? order.estTotalCents;
  const adjustmentTag = order.quoteRevision === 0 ? 1 : order.quoteRevision;
  const paidCents = payments.reduce((s, p) => s + p.amountCents, 0);

  return {
    order,
    customer,
    items,
    adjustments,
    currentAdjustments: adjustments.filter((a) => a.quoteRevision === adjustmentTag),
    refunds: adjustments.filter((a) => a.kind === "refund" && a.quoteRevision === null),
    payments,
    paidCents,
    events,
    quoteHistory: events.filter((e) => e.type === "quote_confirmed").sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
    tokens,
    /** Decrypted working link path for admins only (D-D17); null for legacy/revoked tokens. */
    emails,
    standardEstimateCents: standardEstimate?.estimateCents ?? null,
    freightRateCadPerKg: settings.data.shipping.estimatedFreightCostCadPerKg,
    priorityMultiplier: {
      min: settings.data.shipping.priorityMultiplierMin,
      max: settings.data.shipping.priorityMultiplierMax,
      default: settings.data.shipping.priorityMultiplierDefault,
    },
    expiryDays: settings.data.quotes.expiryDays,
    /** Fields where the contact submitted with this order differs from the customer record (D-D18); empty when equal. */
    contactDifferences: snapshotDifferences(order, customer),
    // D-D22: only the details submitted with THIS order, never the shared customer record.
    contactLinks: buildContactLinks(
      { email: order.contactEmail, phoneE164: order.contactPhoneE164 },
      { firstName: order.contactFirstName ?? "there", orderNumber: order.number, status, totalCents: displayTotal },
    ),
  };
}
export type AdminOrder = NonNullable<Awaited<ReturnType<typeof getAdminOrder>>>;

/** Real-query counts for the dashboard "needs attention today" cards (ADMIN.md). */
export async function getOrderDashboardCounts() {
  const [row] = await db.execute<{
    awaiting_quote: number;
    awaiting_payment: number;
    expiring_48h: number;
    expired: number;
    failed_emails: number;
    ready: number;
  }>(sql`
    select
      (select count(*)::int from orders where status = 'request_submitted') as awaiting_quote,
      (select count(*)::int from orders where status = 'awaiting_payment') as awaiting_payment,
      (select count(*)::int from orders where status = 'quote_confirmed' and quote_expires_at >= now() and quote_expires_at < now() + interval '48 hours') as expiring_48h,
      (select count(*)::int from orders where status = 'quote_expired' or (status = 'quote_confirmed' and quote_expires_at < now())) as expired,
      (select count(*)::int from email_log where status = 'failed') as failed_emails,
      (select count(*)::int from orders where status = 'ready') as ready
  `);
  return {
    awaitingQuote: row?.awaiting_quote ?? 0,
    awaitingPayment: row?.awaiting_payment ?? 0,
    expiring48h: row?.expiring_48h ?? 0,
    expired: row?.expired ?? 0,
    failedEmails: row?.failed_emails ?? 0,
    ready: row?.ready ?? 0,
  };
}
