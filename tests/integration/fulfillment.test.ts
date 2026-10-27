import "../support/load-env";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import Decimal from "decimal.js";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminSession } from "@/contracts/admin";
import { DomainError } from "@/contracts/results";
import { db, schema } from "@/db/client";
import { InputError } from "@/server/services/common";
import { addItemsToBatch, createBatch, getBatch, moveBatchItem, removeBatchItem, transitionBatch, updateBatch, updateSupplierOrder } from "@/server/services/batches-admin";
import { getFulfillmentDashboardCounts, getOrderFulfillment } from "@/server/services/fulfillment-queries";
import { createHaul, getHaul, transitionHaul, updateHaul, updateHaulUnits } from "@/server/services/hauls-admin";
import * as admin from "@/server/services/orders-admin";
import { computeOrderActual, reopenOrderProfit } from "@/server/services/order-profit";
import { getOrderPage } from "@/server/services/public-orders";
import { storeWarehousePhoto } from "@/server/services/uploads";
import { receiveUnit, setUnitStatus } from "@/server/services/warehouse-admin";
import { HAULS } from "../fixtures/handoff-examples";
import { testSql, type TestSql } from "../support/db";
import { adminSession, completeOrder, deleteOrdersByNumber, type Line, orderItemsOf, orderRow, payOrder, pickLines, submitOrder as submitOrderRaw, uniq } from "../support/order-flow";

// M6 acceptance (docs/IMPLEMENTATION_PLAN.md): purchasing batches, supplier orders, warehouse units, hauls, status
// propagation, actual profit, completion freeze. Everything goes through the real services against the local database.

const mail = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; html: string; text: string; idempotencyKey: string }[] }));
vi.mock("@/lib/email", () => ({
  getEmailSender: () => ({
    async send(m: { to: string; subject: string; html: string; text: string; idempotencyKey: string }) {
      mail.sent.push(m);
      return { status: "sent", providerId: "test-provider-id" };
    },
  }),
}));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {}, after: (fn: () => unknown) => void fn() }));

let sql: TestSql;
let session: AdminSession;
let routeId: string;
const PREFIX = "zz-m6";
const orderNumbers: number[] = [];
const batchIds: string[] = [];
const haulIds: string[] = [];
const originalWeights = new Map<string, number | null>();

const contact = () => ({ firstName: "Ana", lastName: "Tester", email: `${PREFIX}-${uniq()}@example.test`, preferredContact: "email" });

async function code<T>(p: Promise<T>): Promise<string> {
  try {
    await p;
    return "OK";
  } catch (e) {
    if (e instanceof DomainError) return e.code;
    if (e instanceof InputError) return "VALIDATION";
    throw e;
  }
}

type Paid = { number: number; token: string; orderId: string; items: Awaited<ReturnType<typeof orderItemsOf>> };

async function paid(l: Line[]): Promise<Paid> {
  const o = await submitOrderRaw(l, contact());
  orderNumbers.push(o.number);
  const p = await payOrder(session, o.number);
  return { number: o.number, token: o.token, orderId: p.orderId, items: await orderItemsOf(p.orderId) };
}

async function newBatch() {
  const b = await createBatch(session, { code: `ZZ-${uniq().toUpperCase()}` });
  batchIds.push(b.id);
  return b;
}

type Buy = { rate?: string | null; domestic?: string | null; method?: "proportional" | "equal"; cost: (productName: string) => string | null };

/** Add lines to a batch, start purchasing and place every supplier order. */
async function buy(batchId: string, adds: { orderItemId: string; quantity: number }[], opts: Buy) {
  await addItemsToBatch(session, { batchId, items: adds });
  await transitionBatch(session, { id: batchId, to: "purchasing" });
  if (opts.rate !== undefined) await updateBatch(session, { id: batchId, actualCnyToCadRate: opts.rate });
  const batch = (await getBatch(batchId))!;
  for (const { so, lines } of batch.supplierOrders) {
    await updateSupplierOrder(session, {
      id: so.id,
      platformOrderRef: `REF-${uniq()}`,
      actualGoodsCny: null,
      actualDomesticFreightCny: opts.domestic ?? null,
      allocationMethod: opts.method ?? "proportional",
      status: "ordered",
      itemCosts: lines.map((l) => ({ batchItemId: l.line.id, actualUnitCostCny: opts.cost(l.productName) })),
    });
  }
  return (await getBatch(batchId))!;
}

async function unitsOf(orderId: string) {
  return sql<{ id: string; unit_index: number; line_no: number; name: string; status: string; weight_g: number | null; batch_id: string | null }[]>`
    select w.id, w.unit_index, oi.line_no, oi.product_name as name, w.status, w.weight_g, b.batch_id
    from warehouse_items w join order_items oi on oi.id = w.order_item_id
    left join purchasing_batch_items b on b.id = w.purchasing_batch_item_id
    where oi.order_id = ${orderId} order by oi.line_no, w.unit_index`;
}

const receive = (id: string, weightG: number, qcStatus: "arrived" | "qc_issue" | "ready" = "ready", extra: { qcNotes?: string; photoUploadIds?: string[] } = {}) =>
  receiveUnit(session, { warehouseItemId: id, weightG, qcStatus, boxRemoved: false, photoUploadIds: [], ...extra });

const itemStatuses = async (orderId: string) => (await orderItemsOf(orderId)).map((i) => i.fulfillmentStatus);

async function ship(haulId: string, to: "draft" | "packing" | "shipped" | "in_transit" | "arrived" | "closed", sendEmail = false) {
  return transitionHaul(session, { id: haulId, to, sendEmail });
}

const haulEdit = (id: string, over: Record<string, unknown>) => ({
  id,
  costCurrency: "CNY" as const,
  initialFreight: null,
  refund: null,
  actualFxToCadRate: null,
  lengthCm: null,
  widthCm: null,
  heightCm: null,
  actualWeightG: null,
  chargeableWeightG: null,
  trackingNumber: undefined,
  carrierTrackingUrl: undefined,
  otherDirectCosts: null,
  notes: undefined,
  services: [],
  ...over,
});

const cadCents = (amount: string, fx: string) => new Decimal(amount).times(fx).times(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();

beforeAll(async () => {
  sql = testSql();
  session = await adminSession();
  const [route] = await sql`select id from shipping_routes where active = true order by name limit 1`;
  routeId = route!.id as string;
  for (const r of await sql`select product_id, actual_warehouse_weight_g from product_internal`) originalWeights.set(r.product_id as string, r.actual_warehouse_weight_g as number | null);
});

beforeEach(() => {
  mail.sent.length = 0;
});

afterAll(async () => {
  if (haulIds.length) {
    await sql`update hauls set status = 'arrived' where id = any(${haulIds})`;
    await sql`delete from haul_items where haul_id = any(${haulIds})`;
    await sql`delete from hauls where id = any(${haulIds})`;
  }
  const ids = orderNumbers.length ? (await sql`select i.id from order_items i join orders o on o.id = i.order_id where o.number = any(${orderNumbers})`).map((r) => r.id as string) : [];
  if (ids.length) {
    await sql`delete from warehouse_items where order_item_id = any(${ids})`;
    await sql`delete from purchasing_batch_items where order_item_id = any(${ids})`;
  }
  if (batchIds.length) {
    await sql`delete from purchasing_batch_items where batch_id = any(${batchIds})`;
    await sql`delete from supplier_orders where batch_id = any(${batchIds})`;
    await sql`delete from purchasing_batches where id = any(${batchIds})`;
  }
  const owners = orderNumbers.length ? (await sql`select distinct customer_id from orders where number = any(${orderNumbers})`).map((r) => r.customer_id as string) : [];
  await deleteOrdersByNumber(sql, orderNumbers);
  if (owners.length) await sql`delete from customers where id = any(${owners})`;
  for (const [productId, g] of originalWeights) await sql`update product_internal set actual_warehouse_weight_g = ${g} where product_id = ${productId}`;
  await sql`delete from pending_uploads where kind = 'warehouse'`;
  await sql.end();
});

// ── AC1: hauls 1-3 as fixtures; allocations sum exactly ─────────────────────

describe("M6 AC1 - handoff hauls 1-3 entered as fixtures", () => {
  let A: Paid;
  let B: Paid;
  let h1: string, h2: string, h3: string;
  const fx = HAULS.haul2.fxToCad; // 0.23983, used for all three hauls

  it("builds orders A and B, buys them in one batch and receives units with the fixture weights", async () => {
    A = await paid(await pickLines([["oversized-plain-tee", 3], ["fleece-pullover-hoodie", 2], ["minimal-leather-sneakers", 1]]));
    B = await paid(await pickLines([["oversized-plain-tee", 2], ["minimal-leather-sneakers", 2]]));
    const batch = await newBatch();
    const cost = (n: string) => (n.includes("tee") ? "40.00" : n.includes("hoodie") ? "90.00" : "120.00");
    const bought = await buy(batch.id, [...A.items, ...B.items].map((i) => ({ orderItemId: i.id, quantity: i.quantity })), { rate: "0.25", domestic: "0.00", cost });
    // Seed Supplier A (tee, hoodie) and Seed Supplier B (sneakers) -> two supplier orders, grouped automatically.
    expect(bought.supplierOrders).toHaveLength(2);
    expect(bought.supplierOrders.map((s) => s.lines.length).sort()).toEqual([2, 3]);

    const ua = await unitsOf(A.orderId);
    const ub = await unitsOf(B.orderId);
    expect(ua).toHaveLength(6);
    expect(ub).toHaveLength(4);
    const tees = (u: typeof ua) => u.filter((x) => x.name.includes("tee"));
    const hoodies = ua.filter((x) => x.name.includes("hoodie"));
    const sneakersA = ua.filter((x) => x.name.includes("sneakers"));
    const sneakersB = ub.filter((x) => x.name.includes("sneakers"));
    const w = HAULS.haul1.warehouseUnitsG; // 375, 900, 185, 125, 800, 1435
    // Haul 1: A tee x3 + B tee x2 + B sneaker #1; Haul 2: A hoodie x2; Haul 3: A sneaker + B sneaker #2.
    const plan: [string, number][] = [
      [tees(ua)[0]!.id, w[0]!], [tees(ua)[1]!.id, w[1]!], [tees(ua)[2]!.id, w[2]!],
      [tees(ub)[0]!.id, w[3]!], [tees(ub)[1]!.id, w[4]!], [sneakersB[0]!.id, w[5]!],
      [hoodies[0]!.id, HAULS.haul2.warehouseUnitsG[0]!], [hoodies[1]!.id, HAULS.haul2.warehouseUnitsG[1]!],
      [sneakersA[0]!.id, 1500], [sneakersB[1]!.id, 1727],
    ];
    for (const [id, g] of plan) await receive(id, g);
    expect(plan.slice(8).reduce((s, [, g]) => s + g, 0)).toBe(HAULS.haul3.warehouseTotalG);
    expect(await itemStatuses(A.orderId)).toEqual(["awaiting_consolidation", "awaiting_consolidation", "awaiting_consolidation"]);

    const create = async (ids: string[]) => {
      const h = await createHaul(session, { routeId, warehouseItemIds: ids });
      haulIds.push(h.id);
      return h.id;
    };
    h1 = await create(plan.slice(0, 6).map(([id]) => id));
    h2 = await create(plan.slice(6, 8).map(([id]) => id));
    h3 = await create(plan.slice(8).map(([id]) => id));
    expect(Number((await sql`select warehouse_weight_g from hauls where id = ${h1}`)[0]!.warehouse_weight_g)).toBe(HAULS.haul1.warehouseTotalG);
  });

  it("haul 1: total freight + services = ¥263.39, volumetric 4.875 kg, allocation sums exactly", async () => {
    const h = HAULS.haul1;
    await updateHaul(
      session,
      haulEdit(h1, {
        initialFreight: "212.00",
        refund: "0",
        actualFxToCadRate: fx,
        lengthCm: "39",
        widthCm: "30",
        heightCm: "25",
        actualWeightG: 5000,
        chargeableWeightG: 5000,
        trackingNumber: "H1-TRACK",
        services: h.servicesFen.map((f, i) => ({ name: `Service ${i + 1}`, amount: (f / 100).toFixed(2), currency: "CNY" })),
      }),
    );
    const g = (await getHaul(h1))!;
    expect(g.haul.volumetricWeightG).toBe(4875);
    expect(g.finalFreightMinor).toBe(21200);
    expect(g.alloc.servicesMinor).toBe(h.servicesTotalFen);
    expect(g.finalFreightMinor + g.alloc.servicesMinor).toBe(h.totalFen);
    expect(g.alloc.finalFreightCadCents).toBe(cadCents("212.00", fx));
    expect(g.alloc.servicesCadCents).toBe(cadCents("51.39", fx));
    // Two orders share the haul: each cost component sums exactly to its total (largest remainder).
    expect(g.allocation).toHaveLength(2);
    expect(g.allocation.reduce((s, o) => s + o.freightCents, 0)).toBe(g.alloc.finalFreightCadCents);
    expect(g.allocation.reduce((s, o) => s + o.servicesCents, 0)).toBe(g.alloc.servicesCadCents);
    expect(g.allocation.reduce((s, o) => s + o.weightG, 0)).toBe(h.warehouseTotalG);
    const aShare = g.allocation.find((o) => o.orderId === A.orderId)!;
    expect(aShare.weightG).toBe(375 + 900 + 185);
  });

  it("hauls 2 and 3: ¥452 and ¥376 final freight, per-kg figures and volumetric weights", async () => {
    const f2 = HAULS.haul2;
    await updateHaul(session, haulEdit(h2, { initialFreight: "528.00", refund: "76.00", actualFxToCadRate: fx, lengthCm: "38", widthCm: "35", heightCm: "27", actualWeightG: f2.finalG }));
    const g2 = (await getHaul(h2))!;
    expect(g2.finalFreightMinor).toBe(f2.finalFen);
    expect(g2.perKgNative).toBe(f2.perKgCnyApprox);
    expect(g2.perKgCad).toBe((f2.perKgCadCents / 100).toFixed(2));
    expect(g2.haul.volumetricWeightG).toBe(5985);
    expect(g2.alloc.units.reduce((s, u) => s + (u.weightG ?? 0), 0)).toBe(f2.warehouseTotalG);

    const f3 = HAULS.haul3;
    await updateHaul(session, haulEdit(h3, { initialFreight: "414.00", refund: "38.00", actualFxToCadRate: fx, lengthCm: "37", widthCm: "28", heightCm: "19", actualWeightG: f3.finalG }));
    const g3 = (await getHaul(h3))!;
    expect(g3.finalFreightMinor).toBe(f3.finalFen);
    expect(g3.perKgNative).toBe(f3.perKgCnyApprox);
    expect(g3.perKgCad).toBe((f3.perKgCadCents / 100).toFixed(2));
    expect(g3.alloc.units.reduce((s, u) => s + (u.weightG ?? 0), 0)).toBe(f3.warehouseTotalG);
    expect(g3.allocation.reduce((s, o) => s + o.freightCents, 0)).toBe(g3.alloc.finalFreightCadCents);
    // Hauls 2 + 3 combined: ¥828 final freight.
    expect(g2.finalFreightMinor + g3.finalFreightMinor).toBe(HAULS.combined23.finalFen);
    expect(f2.finalG + f3.finalG).toBe(HAULS.combined23.finalG);
  });

  it("ships, delivers and closes all three hauls; the orders' items follow", async () => {
    for (const h of [h1, h2, h3]) {
      await ship(h, "packing");
      await ship(h, "shipped");
    }
    expect(await itemStatuses(A.orderId)).toEqual(["in_transit", "in_transit", "in_transit"]);
    expect(await itemStatuses(B.orderId)).toEqual(["in_transit", "in_transit"]);
    await ship(h1, "in_transit");
    for (const h of [h1, h2, h3]) await ship(h, "arrived");
    expect(await itemStatuses(A.orderId)).toEqual(["arrived", "arrived", "arrived"]);
    for (const h of [h1, h2, h3]) await ship(h, "closed");
    const closed = await sql`select status, final_freight_cad_cents from hauls where id = any(${[h1, h2, h3]})`;
    expect(closed.every((r) => r.status === "closed" && r.final_freight_cad_cents !== null)).toBe(true);
  });

  it("a closed haul's costs are locked by the service and by the database", async () => {
    expect(await code(updateHaul(session, haulEdit(h1, { initialFreight: "1.00" })))).toBe("ILLEGAL_TRANSITION");
    await expect(sql`update hauls set initial_freight_minor = 1 where id = ${h1}`).rejects.toMatchObject({ code: "23001" });
    await expect(sql`insert into haul_services (haul_id, name, amount_minor, currency) values (${h1}, 'x', 1, 'CNY')`).rejects.toMatchObject({ code: "23001" });
    // Moving a unit out of a closed haul is refused too (the trigger checks the old haul as well as the new one).
    const [{ id: draft }] = await sql`insert into hauls (code, route_id, route_name, route_class) select ${`${PREFIX}-move-${uniq()}`}, id, name, route_class from shipping_routes where id = ${routeId} returning id`;
    haulIds.push(draft as string);
    await expect(sql`update haul_items set haul_id = ${draft as string} where haul_id = ${h1}`).rejects.toMatchObject({ code: "23001" });
    expect(await code(updateHaulUnits(session, { haulId: h1, action: "remove", warehouseItemIds: [randomUUID()] }))).toBe("ILLEGAL_TRANSITION");
  });

  it("AC4: completing stores actual profit; later batch edits do not change it until it is re-opened (audit-logged)", async () => {
    await admin.transitionOrder(session, { orderId: A.orderId, action: "mark_ready", sendEmail: false, allowIncomplete: false });
    await admin.transitionOrder(session, { orderId: B.orderId, action: "mark_ready", sendEmail: false, allowIncomplete: false });
    // All inputs are recorded, so no allowIncomplete is needed.
    await admin.transitionOrder(session, { orderId: A.orderId, action: "complete", sendEmail: false, allowIncomplete: false });
    await admin.transitionOrder(session, { orderId: B.orderId, action: "complete", sendEmail: false, allowIncomplete: false });

    const a = await orderRow(A.number);
    const b = await orderRow(B.number);
    expect(a.status).toBe("completed");
    // Acquisition at rate 0.25 CAD per CNY: A = tee 3x¥40 + hoodie 2x¥90 + sneaker 1x¥120; B = tee 2x¥40 + sneaker 2x¥120.
    expect(a.actualAcquisitionCents).toBe(((3 * 4000 + 2 * 9000 + 12000) * 25) / 100);
    expect(b.actualAcquisitionCents).toBe(((2 * 4000 + 2 * 12000) * 25) / 100);
    expect(a.actualRevenueCents).toBe(a.quotedTotalCents);
    expect(a.actualGrossProfitCents).toBe(a.actualRevenueCents! - a.actualAcquisitionCents! - a.actualFreightCents! - a.actualServicesCents! - a.actualOtherCostsCents!);
    // Freight and services of the three hauls are shared by exactly these two orders.
    const hauls = await Promise.all([h1, h2, h3].map(async (h) => (await getHaul(h))!.alloc));
    expect(a.actualFreightCents! + b.actualFreightCents!).toBe(hauls.reduce((s, h) => s + h.finalFreightCadCents!, 0));
    expect(a.actualServicesCents! + b.actualServicesCents!).toBe(hauls.reduce((s, h) => s + h.servicesCadCents!, 0));
    const ev = (await db.select().from(schema.orderEvents).where(eq(schema.orderEvents.orderId, A.orderId))).find((e) => e.toStatus === "completed")!;
    expect(ev.data).toMatchObject({ incomplete: false, missing: [] });

    // A later rate correction does not touch the frozen figures.
    const batch = (await db.select().from(schema.purchasingBatches).where(eq(schema.purchasingBatches.id, batchIds[0]!)))[0]!;
    await updateBatch(session, { id: batch.id, actualCnyToCadRate: "0.30" });
    expect((await orderRow(A.number)).actualAcquisitionCents).toBe(a.actualAcquisitionCents);

    // Re-opening recomputes and is audit-logged with before and after.
    await reopenOrderProfit(session, { orderId: A.orderId, reason: "Rate corrected after the bank statement" });
    const reopened = await orderRow(A.number);
    expect(reopened.actualAcquisitionCents).toBe(((3 * 4000 + 2 * 9000 + 12000) * 30) / 100);
    const audit = await sql`select before, after from audit_logs where action = 'order.reopen_profit' and entity_id = ${A.orderId}`;
    expect(audit).toHaveLength(1);
    expect((audit[0]!.before as { actualAcquisitionCents: number }).actualAcquisitionCents).toBe(a.actualAcquisitionCents);
    expect(await code(reopenOrderProfit(session, { orderId: A.orderId, reason: "" }))).toBe("VALIDATION");
  });
});

// ── AC2 + AC3: an order split across two batches and two hauls ──────────────

describe("M6 AC2/AC3 - one order across two batches and two hauls", () => {
  it("shows correct item statuses and progress lines at every step; batches and hauls stay independent", async () => {
    const C = await paid(await pickLines([["oversized-plain-tee", 2], ["fleece-pullover-hoodie", 1], ["minimal-leather-sneakers", 1]]));
    const [tee, hoodie, sneakers] = C.items;
    const page = async () => {
      const p = (await getOrderPage(C.number, C.token))!;
      return { label: p.order.displayLabel, lines: p.order.progressLines, events: p.order.events.map((e) => e.message), shipments: p.order.shipments };
    };
    expect((await page()).label).toBe("Paid — awaiting purchasing batch");

    // Batch X: 1 of the 2 tees and the hoodie. The tee is only half covered, so only the hoodie is purchased.
    const X = await newBatch();
    const cost = () => "50.00";
    await buy(X.id, [{ orderItemId: tee!.id, quantity: 1 }, { orderItemId: hoodie!.id, quantity: 1 }], { rate: "0.24", domestic: "5.00", cost });
    expect(await itemStatuses(C.orderId)).toEqual(["queued", "purchased", "queued"]);
    expect((await page()).lines).toEqual(["1 of 3 items have been purchased."]);
    // The remaining tee and the sneakers go to batch Y.
    const Y = await newBatch();
    await buy(Y.id, [{ orderItemId: tee!.id, quantity: 1 }, { orderItemId: sneakers!.id, quantity: 1 }], { rate: "0.24", domestic: "5.00", cost });
    expect(await itemStatuses(C.orderId)).toEqual(["purchased", "purchased", "purchased"]);
    expect((await page()).label).toBe("Purchased");
    expect(mail.sent.some((m) => m.subject.includes("Update on order") && m.text.includes("placed your order"))).toBe(true);

    const units = await unitsOf(C.orderId);
    expect(units.map((u) => `${u.name}#${u.unit_index}`)).toEqual(["Oversized plain tee#1", "Oversized plain tee#2", "Fleece pullover hoodie#1", "Minimal leather sneakers#1"]);
    const [tee1, tee2, hood1, sneak1] = units;
    // Warehouse: hoodie and sneakers first -> 2 of 3 items at the warehouse.
    await receive(hood1!.id, 830);
    await receive(sneak1!.id, 1320);
    let p = await page();
    expect(p.label).toBe("Purchased");
    expect(p.lines).toEqual(["2 of 3 items have arrived at the China warehouse."]);
    expect(p.events).toContain("2 of 3 items have arrived at the China warehouse.");
    // One tee unit arrives, the second is still on its way: the tee is not at the warehouse yet.
    await receive(tee1!.id, 365);
    expect((await itemStatuses(C.orderId))[0]).toBe("purchased");
    await receive(tee2!.id, 365);
    expect(await itemStatuses(C.orderId)).toEqual(["awaiting_consolidation", "awaiting_consolidation", "awaiting_consolidation"]);

    // Hauls cut across the batches: P = tee#1 (batch X) + sneakers (batch Y); Q = tee#2 (batch Y) + hoodie (batch X).
    expect([tee1!.batch_id, tee2!.batch_id, hood1!.batch_id, sneak1!.batch_id]).toEqual([X.id, Y.id, X.id, Y.id]);
    const P = (await createHaul(session, { routeId, warehouseItemIds: [tee1!.id, sneak1!.id] })).id;
    const Q = (await createHaul(session, { routeId, warehouseItemIds: [tee2!.id, hood1!.id] })).id;
    haulIds.push(P, Q);
    const mixed = await sql`select h.id as haul, b.batch_id from haul_items hi join hauls h on h.id = hi.haul_id join warehouse_items w on w.id = hi.warehouse_item_id join purchasing_batch_items b on b.id = w.purchasing_batch_item_id where h.id = any(${[P, Q]})`;
    for (const h of [P, Q]) expect(new Set(mixed.filter((r) => r.haul === h).map((r) => r.batch_id as string))).toEqual(new Set([X.id, Y.id]));

    await updateHaul(session, haulEdit(P, { initialFreight: "100.00", actualFxToCadRate: "0.24", trackingNumber: "TRACK-P-1" }));
    await ship(P, "packing");
    expect((await page()).shipments).toEqual([]); // no tracking number before shipping (D-P3)
    await ship(P, "shipped", true);
    expect(await itemStatuses(C.orderId)).toEqual(["awaiting_consolidation", "awaiting_consolidation", "in_transit"]);
    p = await page();
    expect(p.label).toBe("Waiting for Consolidation");
    expect(p.lines).toEqual(["1 of 3 items are in international transit."]);
    expect(p.shipments).toEqual([{ trackingNumber: "TRACK-P-1", carrierTrackingUrl: null }]);
    expect(p.events.some((m) => m.startsWith("Your parcel has shipped (tracking number TRACK-P-1)."))).toBe(true);
    const shippedMail = mail.sent.find((m) => m.subject.includes("have shipped"));
    expect(shippedMail?.text).toContain("Tracking number: TRACK-P-1");

    await ship(Q, "packing");
    await ship(Q, "shipped");
    expect((await page()).label).toBe("International Transit");
    expect(await itemStatuses(C.orderId)).toEqual(["in_transit", "in_transit", "in_transit"]);

    await ship(P, "arrived");
    p = await page();
    expect(await itemStatuses(C.orderId)).toEqual(["in_transit", "in_transit", "arrived"]);
    expect(p.lines).toEqual(["1 of 3 items have arrived."]);
    await ship(Q, "arrived");
    expect(await itemStatuses(C.orderId)).toEqual(["arrived", "arrived", "arrived"]);

    // mark_ready sends order_ready with the pickup note; complete sends the review request with the private link.
    await admin.transitionOrder(session, { orderId: C.orderId, action: "mark_ready", sendEmail: true, allowIncomplete: false });
    const ready = mail.sent.find((m) => m.subject.includes("is ready"));
    expect(ready).toBeTruthy();
    expect(ready!.text).toContain("t=");
    mail.sent.length = 0;
    // Unclosed hauls make the figures incomplete: refused without confirmation, accepted with it.
    expect(await code(admin.transitionOrder(session, { orderId: C.orderId, action: "complete", sendEmail: true, allowIncomplete: false }))).toBe("CONFLICT");
    await admin.transitionOrder(session, { orderId: C.orderId, action: "complete", sendEmail: true, allowIncomplete: true });
    const review = mail.sent.find((m) => m.subject.startsWith("How did order"));
    expect(review?.text).toContain(`/order/${C.number}?t=`);
  });

  it("refuses to ship an empty haul, to reorder a supplier order backwards, and to add units to a shipped haul", async () => {
    const D = await paid(await pickLines([["oversized-plain-tee", 1]]));
    const b = await newBatch();
    const bought = await buy(b.id, [{ orderItemId: D.items[0]!.id, quantity: 1 }], { rate: "0.25", cost: () => "30.00" });
    const so = bought.supplierOrders[0]!.so;
    expect(await code(updateSupplierOrder(session, { id: so.id, platformOrderRef: undefined, actualGoodsCny: null, actualDomesticFreightCny: null, allocationMethod: "proportional", status: "pending", itemCosts: [] }))).toBe("ILLEGAL_TRANSITION");
    const [u] = await unitsOf(D.orderId);
    await receive(u!.id, 400);
    const h = (await createHaul(session, { routeId, warehouseItemIds: [u!.id] })).id;
    haulIds.push(h);
    await updateHaulUnits(session, { haulId: h, action: "remove", warehouseItemIds: [u!.id] });
    expect(await code(ship(h, "packing").then(() => ship(h, "shipped")))).toBe("ILLEGAL_TRANSITION");
    expect((await unitsOf(D.orderId))[0]!.status).toBe("ready");
    await updateHaulUnits(session, { haulId: h, action: "add", warehouseItemIds: [u!.id] });
    await ship(h, "shipped");
    expect(await code(updateHaulUnits(session, { haulId: h, action: "remove", warehouseItemIds: [u!.id] }))).toBe("ILLEGAL_TRANSITION");
    expect(await code(ship(h, "draft"))).toBe("ILLEGAL_TRANSITION");
  });
});

// ── AC5: missing actual inputs are listed, never estimated ──────────────────

describe("M6 AC5 - incomplete actual profit", () => {
  it("lists the missing inputs, refuses to complete silently, and stores figures flagged incomplete when confirmed", async () => {
    const E = await paid(await pickLines([["oversized-plain-tee", 1]]));
    const b = await newBatch();
    // Unit cost known, but no batch rate and no domestic freight.
    await buy(b.id, [{ orderItemId: E.items[0]!.id, quantity: 1 }], { cost: () => "30.00" });
    const [u] = await unitsOf(E.orderId);
    await receive(u!.id, 360);
    const h = (await createHaul(session, { routeId, warehouseItemIds: [u!.id] })).id;
    haulIds.push(h);
    await updateHaul(session, haulEdit(h, { initialFreight: "50.00" })); // no FX rate
    await ship(h, "packing");
    await ship(h, "shipped");
    await ship(h, "arrived");
    await admin.transitionOrder(session, { orderId: E.orderId, action: "mark_ready", sendEmail: false, allowIncomplete: false });

    const live = await computeOrderActual(db, E.orderId);
    expect(live.incomplete).toBe(true);
    const labels = live.missing.map((m) => m.label).join(" | ");
    expect(labels).toContain("actual CNY to CAD rate");
    expect(labels).toContain("allocated domestic freight");
    expect(labels).toContain("international freight");
    expect(labels).toContain("is not closed");
    // The incomplete purchasing line contributes nothing: nothing is substituted with the estimate.
    expect(live.profit.acquisitionCents).toBe(0);
    const view = await getOrderFulfillment({ id: E.orderId, status: "ready" }, E.items.map((i) => i.id));
    expect(view.profit.incomplete).toBe(true);
    expect(view.profit.missing.length).toBeGreaterThanOrEqual(4);

    const refused = await admin.transitionOrder(session, { orderId: E.orderId, action: "complete", sendEmail: false, allowIncomplete: false }).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(DomainError);
    expect((refused as DomainError).message).toContain("incomplete");
    expect((await orderRow(E.number)).status).toBe("ready");

    await admin.transitionOrder(session, { orderId: E.orderId, action: "complete", sendEmail: false, allowIncomplete: true });
    const done = await orderRow(E.number);
    expect(done.status).toBe("completed");
    const ev = (await db.select().from(schema.orderEvents).where(eq(schema.orderEvents.orderId, E.orderId))).find((x) => x.toStatus === "completed")!;
    expect(ev.data).toMatchObject({ incomplete: true });
    expect((ev.data as { missing: string[] }).missing.length).toBeGreaterThanOrEqual(4);
    // Fixing the data afterwards changes nothing until the profit is re-opened.
    await updateBatch(session, { id: b.id, actualCnyToCadRate: "0.25" });
    expect((await orderRow(E.number)).actualAcquisitionCents).toBe(done.actualAcquisitionCents);
  });

  it("an order with no purchasing lines and no haul allocation completes as incomplete with nothing frozen", async () => {
    const F = await paid(await pickLines([["oversized-plain-tee", 1]]));
    const live = await computeOrderActual(db, F.orderId);
    expect(live.recorded).toBe(false);
    expect(live.missing.map((m) => m.code)).toEqual(expect.arrayContaining(["noPurchasingLines", "noHaulAllocations"]));
    await sql`update order_items set fulfillment_status = 'arrived' where order_id = ${F.orderId}`;
    await admin.transitionOrder(session, { orderId: F.orderId, action: "mark_ready", sendEmail: false, allowIncomplete: false });
    expect(await code(admin.transitionOrder(session, { orderId: F.orderId, action: "complete", sendEmail: false, allowIncomplete: false }))).toBe("CONFLICT");
    await admin.transitionOrder(session, { orderId: F.orderId, action: "complete", sendEmail: false, allowIncomplete: true });
    const o = await orderRow(F.number);
    expect(o.actualGrossProfitCents).toBeNull();
    expect(o.actualAcquisitionCents).toBeNull();
  });
});

// ── Batches: grouping, quantities, allocation, state rules ──────────────────

describe("purchasing batches", () => {
  it("groups by primary supplier, enforces quantities and rules, allocates domestic freight exactly", async () => {
    const G = await paid(await pickLines([["oversized-plain-tee", 2], ["fleece-pullover-hoodie", 1], ["minimal-leather-sneakers", 1]]));
    const [tee, hoodie, sneakers] = G.items;
    const batch = await newBatch();

    // Quantity above the unbatched amount, unknown items and items of unpaid orders are rejected.
    expect(await code(addItemsToBatch(session, { batchId: batch.id, items: [{ orderItemId: tee!.id, quantity: 3 }] }))).toBe("VALIDATION");
    const unpaid = await submitOrderRaw(await pickLines([["oversized-plain-tee", 1]]), contact());
    orderNumbers.push(unpaid.number);
    const unpaidItems = await orderItemsOf((await orderRow(unpaid.number)).id);
    expect(await code(addItemsToBatch(session, { batchId: batch.id, items: [{ orderItemId: unpaidItems[0]!.id, quantity: 1 }] }))).toBe("VALIDATION");
    expect(await code(transitionBatch(session, { id: batch.id, to: "purchasing" }))).toBe("ILLEGAL_TRANSITION"); // empty batch
    expect(await code(transitionBatch(session, { id: batch.id, to: "closed" }))).toBe("ILLEGAL_TRANSITION");

    await addItemsToBatch(session, { batchId: batch.id, items: [{ orderItemId: tee!.id, quantity: 1 }, { orderItemId: hoodie!.id, quantity: 1 }, { orderItemId: sneakers!.id, quantity: 1 }] });
    expect(await code(addItemsToBatch(session, { batchId: batch.id, items: [{ orderItemId: tee!.id, quantity: 2 }] }))).toBe("VALIDATION"); // only 1 left
    await addItemsToBatch(session, { batchId: batch.id, items: [{ orderItemId: tee!.id, quantity: 1 }] });

    let data = (await getBatch(batch.id))!;
    expect(data.supplierOrders).toHaveLength(2); // Seed Supplier A (tee, hoodie), Seed Supplier B (sneakers)
    const aSo = data.supplierOrders.find((s) => s.lines.length === 3)!;
    const bSo = data.supplierOrders.find((s) => s.lines.length === 1)!;

    // Regroup the sneakers under supplier A, then remove one tee line and add it back (an unordered line may leave).
    const sneakersLine = bSo.lines[0]!.line;
    await moveBatchItem(session, { batchItemId: sneakersLine.id, supplierId: aSo.so.supplierId });
    data = (await getBatch(batch.id))!;
    expect(data.supplierOrders).toHaveLength(1); // the emptied supplier order is dropped
    const teeLines = data.supplierOrders[0]!.lines.filter((l) => l.productName.includes("tee"));
    await removeBatchItem(session, { batchItemId: teeLines[1]!.line.id });
    expect((await getBatch(batch.id))!.supplierOrders[0]!.lines).toHaveLength(3);
    await addItemsToBatch(session, { batchId: batch.id, items: [{ orderItemId: tee!.id, quantity: 1 }] });
    data = (await getBatch(batch.id))!;
    const so = data.supplierOrders[0]!;
    expect(so.lines).toHaveLength(4);

    // Ordering needs the batch to be purchasing.
    const save = (over: Record<string, unknown>) =>
      updateSupplierOrder(session, {
        id: so.so.id,
        platformOrderRef: "REF-1",
        actualGoodsCny: null,
        actualDomesticFreightCny: "10.00",
        allocationMethod: "equal",
        status: "pending",
        itemCosts: so.lines.map((l) => ({ batchItemId: l.line.id, actualUnitCostCny: l.productName.includes("tee") ? "30.00" : l.productName.includes("hoodie") ? "90.00" : "120.00" })),
        ...over,
      } as never);
    expect(await code(save({ status: "ordered" }))).toBe("ILLEGAL_TRANSITION");
    await save({});
    const alloc = async () => (await getBatch(batch.id))!.supplierOrders[0]!.lines.map((l) => l.line.allocatedDomesticFen!);
    // Equal per unit: 4 units, ¥10.00 -> 250 each; sum exact.
    expect(await alloc()).toEqual([250, 250, 250, 250]);
    // Proportional to cost: tees 3000 + 3000, hoodie 9000, sneakers 12000 = 27000 -> 111.11, 111.11, 333.33, 444.44 (largest remainder).
    await save({ allocationMethod: "proportional", actualDomesticFreightCny: "10.00" });
    const prop = await alloc();
    expect(prop.reduce((s, v) => s + v, 0)).toBe(1000);
    expect([...prop].sort((a, b) => a - b)).toEqual([111, 111, 333, 445]);
    // Unknown cost -> proportional allocation stays empty rather than guessing.
    await save({ allocationMethod: "proportional", itemCosts: [{ batchItemId: so.lines[0]!.line.id, actualUnitCostCny: null }] });
    expect((await getBatch(batch.id))!.supplierOrders[0]!.lines[0]!.line.allocatedDomesticFen).toBeNull();

    // Placing the order moves items to purchased and creates one unit per piece; ordered lines can no longer leave.
    await transitionBatch(session, { id: batch.id, to: "purchasing" });
    await save({ status: "ordered" });
    expect(await unitsOf(G.orderId)).toHaveLength(4);
    expect(await itemStatuses(G.orderId)).toEqual(["purchased", "purchased", "purchased"]);
    expect(await code(removeBatchItem(session, { batchItemId: so.lines[0]!.line.id }))).toBe("ILLEGAL_TRANSITION");
    expect(await code(transitionBatch(session, { id: batch.id, to: "open" }))).toBe("ILLEGAL_TRANSITION");
    expect(await code(addItemsToBatch(session, { batchId: batch.id, items: [{ orderItemId: sneakers!.id, quantity: 1 }] }))).toBe("ILLEGAL_TRANSITION"); // batch no longer open
    await transitionBatch(session, { id: batch.id, to: "purchased" });
    expect(await code(transitionBatch(session, { id: batch.id, to: "purchasing" }))).toBe("ILLEGAL_TRANSITION");

    // seller_processing then received follow the supplier order.
    await save({ status: "shipped_domestic" });
    expect(await itemStatuses(G.orderId)).toEqual(["seller_processing", "seller_processing", "seller_processing"]);
    expect(await code(save({ status: "ordered" }))).toBe("ILLEGAL_TRANSITION");
    await save({ status: "received" });
    await transitionBatch(session, { id: batch.id, to: "closed" });
    expect((await getBatch(batch.id))!.batch.status).toBe("closed");
    expect(await code(save({ status: "received", actualDomesticFreightCny: "12.00" }))).toBe("ILLEGAL_TRANSITION"); // closed batch: costs are final
  });

  it("cancelling an order item takes its not-yet-ordered lines out of the batch and the profit lines", async () => {
    const H = await paid(await pickLines([["oversized-plain-tee", 1], ["minimal-leather-sneakers", 1]]));
    const batch = await newBatch();
    await addItemsToBatch(session, { batchId: batch.id, items: H.items.map((i) => ({ orderItemId: i.id, quantity: 1 })) });
    await admin.cancelItem(session, { orderItemId: H.items[1]!.id, reason: "Unavailable" });
    const data = (await getBatch(batch.id))!;
    expect(data.supplierOrders.flatMap((s) => s.lines)).toHaveLength(1);
    expect((await computeOrderActual(db, H.orderId)).lineCount).toBe(1);
  });
});

// ── Warehouse ───────────────────────────────────────────────────────────────

describe("warehouse receiving", () => {
  it("records weight, QC and private photos; a QC issue blocks consolidation; the latest weight feeds the product", async () => {
    const W = await paid(await pickLines([["oversized-plain-tee", 2]]));
    const batch = await newBatch();
    await buy(batch.id, [{ orderItemId: W.items[0]!.id, quantity: 2 }], { rate: "0.25", cost: () => "30.00" });
    const [u1, u2] = await unitsOf(W.orderId);
    expect([u1!.status, u2!.status]).toEqual(["awaiting_arrival", "awaiting_arrival"]);

    const png = await sharp({ create: { width: 320, height: 240, channels: 3, background: "#48c" } }).png().toBuffer();
    const photo = await storeWarehousePhoto(session, new Uint8Array(png));
    expect(photo.key).toMatch(/^warehouse\/[0-9a-f-]{36}$/);
    // Wrong-kind upload ids are refused; the real one is single use.
    const [review] = await sql`insert into pending_uploads (storage_key, kind, width, height, expires_at) values (${`review/${randomUUID()}`}, 'review', 10, 10, now() + interval '1 hour') returning id`;
    expect(await code(receive(u1!.id, 366, "arrived", { photoUploadIds: [review!.id as string] }))).toBe("NOT_FOUND");
    await receive(u1!.id, 366, "arrived", { photoUploadIds: [photo.uploadId], qcNotes: "Box dented" });
    expect(await code(receive(u2!.id, 366, "arrived", { photoUploadIds: [photo.uploadId] }))).toBe("NOT_FOUND");
    const [row] = await sql`select photo_keys, arrived_at, box_removed, weight_g from warehouse_items where id = ${u1!.id}`;
    expect(row!.photo_keys).toEqual([photo.key]);
    expect(row!.arrived_at).not.toBeNull();
    expect(row!.weight_g).toBe(366);
    const [pi] = await sql`select actual_warehouse_weight_g from product_internal where product_id = ${W.items[0]!.productId}`;
    expect(pi!.actual_warehouse_weight_g).toBe(366);
    // Quality issue needs notes.
    expect(await code(receive(u2!.id, 370, "qc_issue"))).toBe("VALIDATION");
    await receive(u2!.id, 370, "qc_issue", { qcNotes: "Stitching undone" });
    expect(await itemStatuses(W.orderId)).toEqual(["at_warehouse"]);
    const dash = await getFulfillmentDashboardCounts();
    expect(dash.qcIssues).toBeGreaterThanOrEqual(1);

    // Resolve: both ready -> awaiting consolidation; a later issue moves the item back (allowed correction).
    await setUnitStatus(session, { warehouseItemId: u2!.id, status: "ready", note: "Re-stitched" });
    await receive(u1!.id, 366, "ready");
    expect(await itemStatuses(W.orderId)).toEqual(["awaiting_consolidation"]);
    await receive(u1!.id, 366, "qc_issue", { qcNotes: "Stain found on second look" });
    expect(await itemStatuses(W.orderId)).toEqual(["at_warehouse"]);
    // Units that are not ready cannot join a haul.
    expect(await code(createHaul(session, { routeId, warehouseItemIds: [u1!.id, u2!.id] }))).toBe("ILLEGAL_TRANSITION");
    await setUnitStatus(session, { warehouseItemId: u1!.id, status: "returned", note: "Sent back" });
    expect((await unitsOf(W.orderId))[0]!.status).toBe("returned");
  });
});

describe("dashboard counts", () => {
  it("counts equal direct SQL", async () => {
    const d = await getFulfillmentDashboardCounts();
    const [r] = await sql`
      select
        (select count(*)::int from warehouse_items where status = 'qc_issue') as qc,
        (select count(*)::int from order_items where fulfillment_status = 'awaiting_consolidation') as cons,
        (select count(*)::int from purchasing_batches where status in ('open','purchasing')) as open_batches`;
    expect(d.qcIssues).toBe(r!.qc);
    expect(d.consolidationItems).toBe(r!.cons);
    expect(d.openBatches).toBe(r!.open_batches);
  });
});

describe("dashboard fulfillment cards (M7 AC2)", () => {
  it("every purchasing, warehouse and haul card equals an independent count over raw rows, each non-zero", async () => {
    const day = 86_400_000;
    // U: paid and not batched, paid 4 days ago -> "paid items not yet in a batch" with an age hint.
    const U = await paid(await pickLines([["oversized-plain-tee", 1], ["fleece-pullover-hoodie", 1]]));
    await sql`update orders set paid_at = now() - interval '4 days' where id = ${U.orderId}`;

    // W: bought with no domestic freight entered -> a supplier order missing costs; units: ready, qc issue, ready.
    const W = await paid(await pickLines([["oversized-plain-tee", 2], ["minimal-leather-sneakers", 1]]));
    const batch = await newBatch();
    await buy(batch.id, W.items.map((i) => ({ orderItemId: i.id, quantity: i.quantity })), { rate: "0.25", cost: () => "30.00" });
    await sql`update purchasing_batches set opened_at = now() - interval '9 days' where id = ${batch.id}`;
    const [tee1, tee2, sneak] = await unitsOf(W.orderId);
    await receive(tee1!.id, 410);
    await receive(tee2!.id, 395, "qc_issue", { qcNotes: "Seam open" });
    await receive(sneak!.id, 1290);

    // S: a haul shipped 25 days ago with no arrival.
    const S = await paid(await pickLines([["oversized-plain-tee", 1]]));
    const batchS = await newBatch();
    await buy(batchS.id, S.items.map((i) => ({ orderItemId: i.id, quantity: i.quantity })), { rate: "0.25", domestic: "1.00", cost: () => "30.00" });
    const [sTee] = await unitsOf(S.orderId);
    await receive(sTee!.id, 380);
    const haul = (await createHaul(session, { routeId, warehouseItemIds: [sTee!.id] })).id;
    haulIds.push(haul);
    await ship(haul, "packing");
    await ship(haul, "shipped");
    await sql`update hauls set shipped_at = now() - interval '25 days' where id = ${haul}`;

    // Independent expectations from raw rows (JS aggregation, no shared SQL with the service).
    const [{ db_now }] = (await sql`select now() as db_now`) as unknown as { db_now: Date }[];
    const nowMs = db_now.getTime();
    const paidQueued = await sql`select oi.id, oi.quantity, o.paid_at from order_items oi join orders o on o.id = oi.order_id where o.status = 'paid' and oi.fulfillment_status = 'queued'`;
    const batchedQty = new Map<string, number>();
    for (const r of await sql`select order_item_id, quantity, status from purchasing_batch_items`) {
      if (r.status !== "cancelled") batchedQty.set(r.order_item_id as string, (batchedQty.get(r.order_item_id as string) ?? 0) + Number(r.quantity));
    }
    const unbatched = paidQueued.filter((r) => Number(r.quantity) > (batchedQty.get(r.id as string) ?? 0));
    const oldestPaid = Math.min(...unbatched.map((r) => (r.paid_at as Date).getTime()));
    const openBatches = (await sql`select opened_at from purchasing_batches where status = 'open' or status = 'purchasing'`) as unknown as { opened_at: Date }[];
    const liveLines = new Map<string, number>();
    for (const r of await sql`select supplier_order_id, status from purchasing_batch_items where supplier_order_id is not null`) {
      if (r.status !== "cancelled") liveLines.set(r.supplier_order_id as string, (liveLines.get(r.supplier_order_id as string) ?? 0) + 1);
    }
    const supplierOrders = await sql`select id, status, actual_goods_fen, actual_domestic_freight_fen from supplier_orders`;
    const missing = supplierOrders.filter((s) => s.status !== "pending" && (liveLines.get(s.id as string) ?? 0) > 0 && (s.actual_goods_fen === null || s.actual_domestic_freight_fen === null));
    const units = await sql`select status, weight_g from warehouse_items`;
    const hauls = await sql`select status, arrived_at, shipped_at from hauls`;

    const expected = {
      unbatchedItems: unbatched.length,
      unbatchedOldestDays: Math.floor((nowMs - oldestPaid) / day),
      openBatches: openBatches.length,
      openBatchAgeDays: Math.floor((nowMs - Math.min(...openBatches.map((b) => b.opened_at.getTime()))) / day),
      supplierOrdersMissingCosts: missing.length,
      qcIssues: units.filter((u) => u.status === "qc_issue").length,
      consolidationItems: (await sql`select fulfillment_status from order_items`).filter((i) => i.fulfillment_status === "awaiting_consolidation").length,
      consolidationWeightG: units.filter((u) => u.status === "ready").reduce((sum, u) => sum + Number(u.weight_g ?? 0), 0),
      staleHauls: hauls.filter((h) => (h.status === "shipped" || h.status === "in_transit") && h.arrived_at === null && h.shipped_at !== null && nowMs - (h.shipped_at as Date).getTime() > 21 * day).length,
    };

    expect(await getFulfillmentDashboardCounts()).toEqual(expected);
    // Each card is non-zero (the age hints at least as large as the rows we aged).
    for (const [k, v] of Object.entries(expected)) expect(v, k).toBeGreaterThan(0);
    expect(expected.unbatchedOldestDays).toBeGreaterThanOrEqual(4);
    expect(expected.openBatchAgeDays).toBeGreaterThanOrEqual(9);
  });
});

describe("existing completion helper still works", () => {
  it("simulated arrival completes with incomplete figures (no purchasing data)", async () => {
    const o = await submitOrderRaw(await pickLines([["oversized-plain-tee", 1]]), contact());
    orderNumbers.push(o.number);
    const done = await completeOrder(session, sql, o.number);
    expect((await orderRow(o.number)).status).toBe("completed");
    expect(done.orderId).toBeTruthy();
  });
});
