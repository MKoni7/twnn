import "../support/load-env";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AdminSession } from "@/contracts/admin";
import { ORDER_STATUS } from "@/contracts/enums";
import * as admin from "@/server/services/orders-admin";
import {
  CONVERSION_WINDOW_DAYS,
  getAnalyticsReport,
  getConversion,
  getLogisticsMargin,
  getOrdersByStatus,
  getProfitByMonth,
  getRevenueByMonth,
  getTopProducts,
} from "@/server/services/analytics-admin";
import { testSql, type TestSql } from "../support/db";
import { adminSession, completeOrder, deleteOrdersByNumber, type Line, orderItemsOf, payOrder, pickLines, submitOrder as submitOrderRaw, uniq } from "../support/order-flow";

// M7 Analytics: every report equals a direct SQL computation over the stored order data. Fixture orders are created
// through the real services, then their payment dates are moved into 2019 (paid_at is not a frozen column) so the
// monthly rows for 2019-03 and 2019-04 contain exactly the fixtures. Totals that include other data in the shared
// local database are checked as "baseline + fixture delta" and against an independent recomputation from raw rows.

const mail = vi.hoisted(() => ({ sent: [] as unknown[] }));
vi.mock("@/lib/email", () => ({
  getEmailSender: () => ({
    async send(m: unknown) {
      mail.sent.push(m);
      return { status: "sent", providerId: "test-provider-id" };
    },
  }),
}));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {}, after: (fn: () => unknown) => void fn() }));

let sql: TestSql;
let session: AdminSession;
let lines: Line[];
const PREFIX = "zz-analytics";
const numbers: number[] = [];
const MARCH = "2019-03";
const APRIL = "2019-04";
const ACTUAL_FREIGHT = 1234;
const ACTUAL_GROSS = 5000;

const contact = () => ({ firstName: "Ana", lastName: "Analytics", email: `${PREFIX}-${uniq()}@example.test`, preferredContact: "email" });
async function submit() {
  const r = await submitOrderRaw(lines, contact());
  numbers.push(r.number);
  return r.number;
}

type Row = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const fixtureRow = async (number: number): Promise<Row> => (await sql`select * from orders where number = ${number}`)[0]!;

let baseline: Awaited<ReturnType<typeof getAnalyticsReport>>;
let baselineTop: Awaited<ReturnType<typeof getTopProducts>>;
let o: { submitted: number; paid: number; completed: number; refunded: number; cancelled: number };
let refundedLineTotal = 0;
let refundedProductId = "";

beforeAll(async () => {
  sql = testSql();
  session = await adminSession();
  lines = await pickLines([
    ["oversized-plain-tee", 2],
    ["fleece-pullover-hoodie", 1],
    ["minimal-leather-sneakers", 1],
  ]);
  baseline = await getAnalyticsReport();
  baselineTop = await getTopProducts(100000);

  // O1: request only. O2: paid. O3: completed with frozen actuals. O4: paid with one line refunded. O5: paid then cancelled.
  const submitted = await submit();
  const paid = await submit();
  const completed = await submit();
  const refunded = await submit();
  const cancelled = await submit();
  o = { submitted, paid, completed, refunded, cancelled };

  await payOrder(session, paid);
  await completeOrder(session, sql, completed);
  const r = await payOrder(session, refunded);
  const [firstItem] = await orderItemsOf(r.orderId);
  refundedLineTotal = firstItem!.lineTotalCents;
  refundedProductId = firstItem!.productId;
  await admin.cancelItem(session, { orderItemId: firstItem!.id, reason: "Out of stock", refundAmount: (refundedLineTotal / 100).toFixed(2) });
  const c = await payOrder(session, cancelled);
  await admin.cancelOrder(session, { orderId: c.orderId, reason: "Changed mind", sendEmail: false });

  // Fixture dates: submissions of O2/O3 fall outside the 90-day window; O1/O4/O5 inside. Payments in March / April 2019.
  await sql`update orders set created_at = '2019-03-01T12:00:00Z', paid_at = '2019-03-10T12:00:00Z' where number = ${paid}`;
  await sql`update orders set created_at = '2019-03-01T12:00:00Z', paid_at = '2019-03-20T12:00:00Z' where number = ${completed}`;
  await sql`update orders set paid_at = '2019-04-05T12:00:00Z' where number = ${refunded}`;
  await sql`update orders set paid_at = '2019-03-15T12:00:00Z' where number = ${cancelled}`;
  await sql`update orders set actual_revenue_cents = quoted_total_cents, actual_freight_cents = ${ACTUAL_FREIGHT}, actual_gross_profit_cents = ${ACTUAL_GROSS} where number = ${completed}`;
});

afterAll(async () => {
  if (sql) {
    await deleteOrdersByNumber(sql, numbers);
    await sql`delete from customers where email like ${PREFIX + "-%"}`;
    await sql.end();
  }
});

describe("analytics reports (integration)", () => {
  it("fixtures carry the snapshots the reports read", async () => {
    for (const num of [o.paid, o.completed, o.refunded]) {
      const r = await fixtureRow(num);
      expect(r.expected_gross_profit_cents).not.toBeNull();
      expect(r.expected_shipping_profit_cents).not.toBeNull();
      expect(r.quoted_logistics_cents).not.toBeNull();
    }
  });

  it("orders by status: every status listed, equal to group-by over orders, fixtures counted", async () => {
    const after = await getOrdersByStatus();
    expect(after.map((s) => s.status)).toEqual([...ORDER_STATUS.values]);
    const raw = await sql`select status, count(*)::int as n from orders group by status`;
    for (const s of after) expect(s.count).toBe(n(raw.find((r) => r.status === s.status)?.n));
    const delta = (st: string) => after.find((s) => s.status === st)!.count - baseline.byStatus.find((s) => s.status === st)!.count;
    expect(delta("request_submitted")).toBe(1);
    expect(delta("paid")).toBe(2);
    expect(delta("completed")).toBe(1);
    expect(delta("cancelled")).toBe(1);
  });

  it("revenue by month: paid, ready and completed orders only, less post-payment refunds", async () => {
    const rows = await getRevenueByMonth();
    const paid = await fixtureRow(o.paid);
    const completed = await fixtureRow(o.completed);
    const refunded = await fixtureRow(o.refunded);
    const march = rows.find((r) => r.month === MARCH);
    const april = rows.find((r) => r.month === APRIL);
    // The cancelled order (paid 2019-03-15) is not revenue.
    expect(march).toEqual({ month: MARCH, orders: 2, grossCents: n(paid.quoted_total_cents) + n(completed.quoted_total_cents), refundsCents: 0, netCents: n(paid.quoted_total_cents) + n(completed.quoted_total_cents) });
    expect(april).toEqual({ month: APRIL, orders: 1, grossCents: n(refunded.quoted_total_cents), refundsCents: -refundedLineTotal, netCents: n(refunded.quoted_total_cents) - refundedLineTotal });
    expect(refundedLineTotal).toBeGreaterThan(0);

    // Whole report equals an independent computation over raw rows.
    const raw = await sql`
      select to_char(o.paid_at at time zone 'UTC', 'YYYY-MM') as month, o.quoted_total_cents, coalesce(r.refunds, 0) as refunds
      from orders o
      left join (select order_id, sum(amount_cents) as refunds from order_adjustments where kind = 'refund' and quote_revision is null group by order_id) r on r.order_id = o.id
      where o.status in ('paid', 'ready', 'completed') and o.paid_at is not null`;
    const expected = new Map<string, { orders: number; gross: number; refunds: number }>();
    for (const r of raw) {
      const e = expected.get(r.month as string) ?? { orders: 0, gross: 0, refunds: 0 };
      e.orders += 1;
      e.gross += n(r.quoted_total_cents);
      e.refunds += n(r.refunds);
      expected.set(r.month as string, e);
    }
    expect(rows).toHaveLength(expected.size);
    for (const row of rows) {
      const e = expected.get(row.month)!;
      expect(row).toEqual({ month: row.month, orders: e.orders, grossCents: e.gross, refundsCents: e.refunds, netCents: e.gross + e.refunds });
    }
    expect(rows.map((r) => r.month)).toEqual([...rows.map((r) => r.month)].sort().reverse());
  });

  it("expected vs actual profit by month uses the stored snapshots, like-for-like on completed orders", async () => {
    const rows = await getProfitByMonth();
    const paid = await fixtureRow(o.paid);
    const completed = await fixtureRow(o.completed);
    const refunded = await fixtureRow(o.refunded);
    expect(rows.find((r) => r.month === MARCH)).toEqual({
      month: MARCH,
      orders: 2,
      expectedOrders: 2,
      expectedCents: n(paid.expected_gross_profit_cents) + n(completed.expected_gross_profit_cents),
      comparedOrders: 1,
      comparedExpectedCents: n(completed.expected_gross_profit_cents),
      comparedActualCents: ACTUAL_GROSS,
      varianceCents: ACTUAL_GROSS - n(completed.expected_gross_profit_cents),
    });
    expect(rows.find((r) => r.month === APRIL)).toEqual({
      month: APRIL,
      orders: 1,
      expectedOrders: 1,
      expectedCents: n(refunded.expected_gross_profit_cents),
      comparedOrders: 0,
      comparedExpectedCents: 0,
      comparedActualCents: 0,
      varianceCents: 0,
    });

    // Whole report equals an independent recomputation.
    const raw = await sql`select to_char(paid_at at time zone 'UTC', 'YYYY-MM') as month, status, expected_gross_profit_cents as exp, actual_gross_profit_cents as act from orders where status in ('paid', 'ready', 'completed') and paid_at is not null`;
    const byMonth = new Map<string, Row[]>();
    for (const r of raw) byMonth.set(r.month as string, [...(byMonth.get(r.month as string) ?? []), r]);
    expect(rows).toHaveLength(byMonth.size);
    for (const row of rows) {
      const group = byMonth.get(row.month)!;
      const withExp = group.filter((r) => r.exp !== null);
      const cmp = group.filter((r) => r.status === "completed" && r.act !== null && r.exp !== null);
      expect(row.orders).toBe(group.length);
      expect(row.expectedOrders).toBe(withExp.length);
      expect(row.expectedCents).toBe(withExp.reduce((s, r) => s + n(r.exp), 0));
      expect(row.comparedOrders).toBe(cmp.length);
      expect(row.comparedExpectedCents).toBe(cmp.reduce((s, r) => s + n(r.exp), 0));
      expect(row.comparedActualCents).toBe(cmp.reduce((s, r) => s + n(r.act), 0));
      expect(row.varianceCents).toBe(row.comparedActualCents - row.comparedExpectedCents);
    }
  });

  it("logistics margin: expected from the stored shipping profit, actual from charged minus frozen freight", async () => {
    const after = await getLogisticsMargin();
    const fixtures = await Promise.all([o.paid, o.completed, o.refunded].map(fixtureRow));
    expect(after.expectedOrders - baseline.logistics.expectedOrders).toBe(3);
    expect(after.chargedCents - baseline.logistics.chargedCents).toBe(fixtures.reduce((s, r) => s + n(r.quoted_logistics_cents), 0));
    expect(after.expectedMarginCents - baseline.logistics.expectedMarginCents).toBe(fixtures.reduce((s, r) => s + n(r.expected_shipping_profit_cents), 0));
    const completed = fixtures[1]!;
    expect(after.actualOrders - baseline.logistics.actualOrders).toBe(1);
    expect(after.actualChargedCents - baseline.logistics.actualChargedCents).toBe(n(completed.quoted_logistics_cents));
    expect(after.actualMarginCents - baseline.logistics.actualMarginCents).toBe(n(completed.quoted_logistics_cents) - ACTUAL_FREIGHT);

    const [raw] = await sql`
      select count(*) filter (where expected_shipping_profit_cents is not null and quoted_logistics_cents is not null)::int as e_n,
             coalesce(sum(expected_shipping_profit_cents) filter (where quoted_logistics_cents is not null), 0)::text as e_margin,
             count(*) filter (where status = 'completed' and actual_freight_cents is not null and quoted_logistics_cents is not null)::int as a_n,
             coalesce(sum(quoted_logistics_cents - actual_freight_cents) filter (where status = 'completed' and actual_freight_cents is not null), 0)::text as a_margin
      from orders where status in ('paid', 'ready', 'completed') and paid_at is not null`;
    expect(after.expectedOrders).toBe(n(raw!.e_n));
    expect(after.expectedMarginCents).toBe(n(raw!.e_margin));
    expect(after.actualOrders).toBe(n(raw!.a_n));
    expect(after.actualMarginCents).toBe(n(raw!.a_margin));
  });

  it("top products: units and line revenue over active lines of paid orders", async () => {
    const after = await getTopProducts(100000);
    const raw = await sql`
      select oi.product_id, sum(oi.quantity)::int as units, count(distinct oi.order_id)::int as orders, sum(oi.line_total_cents)::int as revenue
      from order_items oi join orders o on o.id = oi.order_id
      where o.status in ('paid', 'ready', 'completed') and oi.fulfillment_status not in ('cancelled', 'refunded')
      group by oi.product_id`;
    expect(after).toHaveLength(raw.length);
    for (const row of after) {
      const e = raw.find((r) => r.product_id === row.productId)!;
      expect(row).toMatchObject({ units: n(e.units), orders: n(e.orders), lineRevenueCents: n(e.revenue) });
    }
    // Sorted by units desc.
    for (let i = 1; i < after.length; i++) expect(after[i - 1]!.units).toBeGreaterThanOrEqual(after[i]!.units);
    // Fixture deltas: paid (2 + 1 + 1) + completed (2 + 1 + 1) + refunded order without its refunded first line; the cancelled order adds nothing.
    const unitsOf = (list: typeof after, id: string) => list.find((p) => p.productId === id)?.units ?? 0;
    const refundedUnits = (await sql`select quantity from order_items where product_id = ${refundedProductId} and order_id = (select id from orders where number = ${o.refunded})`).reduce((s, r) => s + n(r.quantity), 0);
    expect(unitsOf(after, lines[0]!.productId) - unitsOf(baselineTop, lines[0]!.productId)).toBe(2 + 2 + (refundedProductId === lines[0]!.productId ? 0 : 2));
    expect(unitsOf(after, lines[1]!.productId) - unitsOf(baselineTop, lines[1]!.productId)).toBe(1 + 1 + (refundedProductId === lines[1]!.productId ? 0 : 1));
    expect(unitsOf(after, lines[2]!.productId) - unitsOf(baselineTop, lines[2]!.productId)).toBe(1 + 1 + (refundedProductId === lines[2]!.productId ? 0 : 1));
    expect(refundedUnits).toBeGreaterThan(0);
    // The limit is honoured.
    expect((await getTopProducts(2)).length).toBeLessThanOrEqual(2);
  });

  it("conversion: cohort of orders submitted in the window that reached paid", async () => {
    const [win, all] = await getConversion();
    expect(win).toMatchObject({ windowDays: CONVERSION_WINDOW_DAYS });
    expect(all).toMatchObject({ label: "All time", windowDays: null });
    const [baseWin, baseAll] = baseline.conversion;
    // Within the window: O1, O4, O5 submitted; O4 and O5 reached paid. Outside: O2, O3 (both paid).
    expect(win!.submitted - baseWin!.submitted).toBe(3);
    expect(win!.paid - baseWin!.paid).toBe(2);
    expect(all!.submitted - baseAll!.submitted).toBe(5);
    expect(all!.paid - baseAll!.paid).toBe(4);

    const [raw] = await sql`
      select count(*)::int as all_n, count(*) filter (where paid_at is not null)::int as all_paid,
             count(*) filter (where created_at >= now() - interval '90 days')::int as win_n,
             count(*) filter (where created_at >= now() - interval '90 days' and paid_at is not null)::int as win_paid
      from orders`;
    expect(all).toMatchObject({ submitted: n(raw!.all_n), paid: n(raw!.all_paid) });
    expect(win).toMatchObject({ submitted: n(raw!.win_n), paid: n(raw!.win_paid) });
  });
});
