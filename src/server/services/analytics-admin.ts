import "server-only";
import { sql } from "drizzle-orm";
import { ORDER_STATUS, type OrderStatus } from "@/contracts/enums";
import { db } from "@/db/client";

// Admin Analytics reports (docs/ADMIN.md § Analytics): internal business figures straight from Postgres.
// Callers run requireAdminPage() first; this module assumes an authorized admin and returns private figures
// (profit, margin). Nothing is estimated or invented:
//   - money is integer CAD cents, summed in SQL;
//   - profit comes from the snapshots stored on the order (est_* / expected_* at quote, actual_* at completion),
//     never recomputed from current settings, so history does not move when settings change;
//   - a figure that was never recorded (null) is excluded and counted separately, not treated as zero.
// Months are UTC calendar months of `paid_at` (the business has no timezone setting; emails also format in UTC).

/**
 * "Paid orders" for revenue and profit: statuses paid, ready and completed. These are the orders whose full
 * payment is recorded (D-04) and that are still alive. `cancelled` orders are excluded even when they were paid
 * first (their money is not revenue); `request_submitted`, `quote_confirmed`, `awaiting_payment` and
 * `quote_expired` have no payment. Post-payment refunds (order_adjustments kind='refund' with no quote revision,
 * stored negative) are reported separately and netted in `netCents`.
 */
const PAID_STATUSES_SQL = sql`o.status in ('paid', 'ready', 'completed')`;
const MONTH_SQL = sql`to_char(o.paid_at at time zone 'UTC', 'YYYY-MM')`;
const REFUND_SQL = sql`(select coalesce(sum(a.amount_cents), 0) from order_adjustments a where a.order_id = o.id and a.kind = 'refund' and a.quote_revision is null)`;

const num = (v: unknown): number => Number(v ?? 0);

export type StatusCount = { status: OrderStatus; count: number };

/** Orders by current status, every status listed (zero when none), in lifecycle order. */
export async function getOrdersByStatus(): Promise<StatusCount[]> {
  const rows = await db.execute<{ status: string; n: number }>(sql`select o.status, count(*)::int as n from orders o group by o.status`);
  const byStatus = new Map(Array.from(rows).map((r) => [r.status, num(r.n)]));
  return ORDER_STATUS.values.map((status) => ({ status, count: byStatus.get(status) ?? 0 }));
}

export type RevenueMonth = { month: string; orders: number; grossCents: number; refundsCents: number; netCents: number };

/** Revenue by month of payment: Σ quoted_total_cents of paid orders (frozen at payment), less post-payment refunds. */
export async function getRevenueByMonth(): Promise<RevenueMonth[]> {
  const rows = await db.execute<{ month: string; orders: number; gross: string; refunds: string }>(sql`
    select ${MONTH_SQL} as month,
           count(*)::int as orders,
           coalesce(sum(o.quoted_total_cents), 0)::text as gross,
           coalesce(sum(${REFUND_SQL}), 0)::text as refunds
    from orders o
    where ${PAID_STATUSES_SQL} and o.paid_at is not null
    group by 1
    order by 1 desc`);
  return Array.from(rows).map((r) => {
    const grossCents = num(r.gross);
    const refundsCents = num(r.refunds);
    return { month: r.month, orders: num(r.orders), grossCents, refundsCents, netCents: grossCents + refundsCents };
  });
}

export type ProfitMonth = {
  month: string;
  /** Paid orders in the month. */
  orders: number;
  /** Paid orders with an expected-profit snapshot, and their Σ expected_gross_profit_cents. */
  expectedOrders: number;
  expectedCents: number;
  /** Completed orders with a frozen actual-profit snapshot; expected is summed over exactly the same orders. */
  comparedOrders: number;
  comparedExpectedCents: number;
  comparedActualCents: number;
  /** actual - expected over the compared orders. */
  varianceCents: number;
};

/**
 * Expected vs actual gross profit by month of payment. Expected covers every paid order that has the snapshot.
 * Actual exists only for completed orders whose actual figures were recorded (actual_gross_profit_cents not
 * null), so the like-for-like comparison sums both figures over those same orders only. Actual figures may have
 * been frozen with missing inputs (D-P13); the order page lists what was missing.
 */
export async function getProfitByMonth(): Promise<ProfitMonth[]> {
  const rows = await db.execute<{ month: string; orders: number; exp_n: number; exp: string; cmp_n: number; cmp_exp: string; cmp_act: string }>(sql`
    select ${MONTH_SQL} as month,
           count(*)::int as orders,
           count(o.expected_gross_profit_cents)::int as exp_n,
           coalesce(sum(o.expected_gross_profit_cents), 0)::text as exp,
           count(*) filter (where o.status = 'completed' and o.actual_gross_profit_cents is not null and o.expected_gross_profit_cents is not null)::int as cmp_n,
           coalesce(sum(o.expected_gross_profit_cents) filter (where o.status = 'completed' and o.actual_gross_profit_cents is not null and o.expected_gross_profit_cents is not null), 0)::text as cmp_exp,
           coalesce(sum(o.actual_gross_profit_cents) filter (where o.status = 'completed' and o.actual_gross_profit_cents is not null and o.expected_gross_profit_cents is not null), 0)::text as cmp_act
    from orders o
    where ${PAID_STATUSES_SQL} and o.paid_at is not null
    group by 1
    order by 1 desc`);
  return Array.from(rows).map((r) => {
    const comparedExpectedCents = num(r.cmp_exp);
    const comparedActualCents = num(r.cmp_act);
    return {
      month: r.month,
      orders: num(r.orders),
      expectedOrders: num(r.exp_n),
      expectedCents: num(r.exp),
      comparedOrders: num(r.cmp_n),
      comparedExpectedCents,
      comparedActualCents,
      varianceCents: comparedActualCents - comparedExpectedCents,
    };
  });
}

export type LogisticsMargin = {
  /** Paid orders with a stored logistics charge and expected shipping profit. */
  expectedOrders: number;
  chargedCents: number;
  expectedMarginCents: number;
  /** Completed orders with a frozen actual freight figure. */
  actualOrders: number;
  actualChargedCents: number;
  /** charged - actual allocated international freight (value-added services are not counted as logistics margin). */
  actualMarginCents: number;
};

/**
 * Average logistics margin over paid orders, from stored fields only:
 *   expected margin = expected_shipping_profit_cents (= logistics charged - estimated allocated freight, at quote)
 *   actual margin   = quoted_logistics_cents - actual_freight_cents (completed orders with frozen actual freight)
 * Averages and the margin as % of logistics charged are derived in the page from these sums.
 */
export async function getLogisticsMargin(): Promise<LogisticsMargin> {
  const rows = await db.execute<{ e_n: number; e_charged: string; e_margin: string; a_n: number; a_charged: string; a_margin: string }>(sql`
    select count(*) filter (where o.expected_shipping_profit_cents is not null and o.quoted_logistics_cents is not null)::int as e_n,
           coalesce(sum(o.quoted_logistics_cents) filter (where o.expected_shipping_profit_cents is not null and o.quoted_logistics_cents is not null), 0)::text as e_charged,
           coalesce(sum(o.expected_shipping_profit_cents) filter (where o.expected_shipping_profit_cents is not null and o.quoted_logistics_cents is not null), 0)::text as e_margin,
           count(*) filter (where o.status = 'completed' and o.actual_freight_cents is not null and o.quoted_logistics_cents is not null)::int as a_n,
           coalesce(sum(o.quoted_logistics_cents) filter (where o.status = 'completed' and o.actual_freight_cents is not null and o.quoted_logistics_cents is not null), 0)::text as a_charged,
           coalesce(sum(o.quoted_logistics_cents - o.actual_freight_cents) filter (where o.status = 'completed' and o.actual_freight_cents is not null and o.quoted_logistics_cents is not null), 0)::text as a_margin
    from orders o
    where ${PAID_STATUSES_SQL} and o.paid_at is not null`);
  const r = Array.from(rows)[0];
  return {
    expectedOrders: num(r?.e_n),
    chargedCents: num(r?.e_charged),
    expectedMarginCents: num(r?.e_margin),
    actualOrders: num(r?.a_n),
    actualChargedCents: num(r?.a_charged),
    actualMarginCents: num(r?.a_margin),
  };
}

export type TopProduct = { productId: string; name: string; units: number; orders: number; lineRevenueCents: number };

export const TOP_PRODUCTS_LIMIT = 10;

/**
 * Top products by units sold across paid orders (paid, ready, completed). Counts only active lines (not
 * cancelled/refunded). Line revenue is the frozen order_items.line_total_cents (products only: excludes
 * logistics and adjustments). The name is the snapshot taken on the most recent order line.
 */
export async function getTopProducts(limit: number = TOP_PRODUCTS_LIMIT): Promise<TopProduct[]> {
  const rows = await db.execute<{ product_id: string; name: string; units: string; orders: number; revenue: string }>(sql`
    select oi.product_id,
           (array_agg(oi.product_name order by oi.created_at desc, oi.id))[1] as name,
           sum(oi.quantity)::text as units,
           count(distinct oi.order_id)::int as orders,
           sum(oi.line_total_cents)::text as revenue
    from order_items oi
    join orders o on o.id = oi.order_id
    where ${PAID_STATUSES_SQL} and oi.fulfillment_status not in ('cancelled', 'refunded')
    group by oi.product_id
    order by sum(oi.quantity) desc, sum(oi.line_total_cents) desc, oi.product_id
    limit ${limit}`);
  return Array.from(rows).map((r) => ({ productId: r.product_id, name: r.name, units: num(r.units), orders: num(r.orders), lineRevenueCents: num(r.revenue) }));
}

export type Conversion = { label: string; windowDays: number | null; submitted: number; paid: number };

export const CONVERSION_WINDOW_DAYS = 90;

/**
 * Conversion request -> paid, as a cohort: of the orders submitted (created) in the window, how many have reached
 * paid (paid_at set; an order cancelled after payment still reached paid). Recent orders that are still in
 * progress count as not-yet-paid, so a short window reads low. Windows: last 90 days and all time.
 */
export async function getConversion(): Promise<Conversion[]> {
  const rows = await db.execute<{ all_n: number; all_paid: number; win_n: number; win_paid: number }>(sql`
    select count(*)::int as all_n,
           count(o.paid_at)::int as all_paid,
           count(*) filter (where o.created_at >= now() - make_interval(days => ${CONVERSION_WINDOW_DAYS}::int))::int as win_n,
           count(o.paid_at) filter (where o.created_at >= now() - make_interval(days => ${CONVERSION_WINDOW_DAYS}::int))::int as win_paid
    from orders o`);
  const r = Array.from(rows)[0];
  return [
    { label: `Last ${CONVERSION_WINDOW_DAYS} days`, windowDays: CONVERSION_WINDOW_DAYS, submitted: num(r?.win_n), paid: num(r?.win_paid) },
    { label: "All time", windowDays: null, submitted: num(r?.all_n), paid: num(r?.all_paid) },
  ];
}

export async function getAnalyticsReport() {
  const [byStatus, revenue, profit, logistics, topProducts, conversion] = await Promise.all([
    getOrdersByStatus(),
    getRevenueByMonth(),
    getProfitByMonth(),
    getLogisticsMargin(),
    getTopProducts(),
    getConversion(),
  ]);
  return { byStatus, revenue, profit, logistics, topProducts, conversion };
}
