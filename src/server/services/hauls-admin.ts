import "server-only";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { AdminSession } from "@/contracts/admin";
import type { CostCurrency, HaulStatus } from "@/contracts/enums";
import { CreateHaulInput, HaulTransitionInput, HaulUnitsInput, HaulUpdateInput } from "@/contracts/inputs";
import { cents, decimalString, rate, type Rate } from "@/contracts/money";
import { DomainError } from "@/contracts/results";
import { db, schema } from "@/db/client";
import { usdQuoteToCad, volumetricWeight } from "@/domain";
import { D, str } from "@/domain/money";
import { assertActiveAdmin, cadTextToCents, cnyTextToFen, InputError, isUniqueViolation, parseInput } from "./common";
import { haulShippedPayload, progressText, recordProgressEvent, syncOrders, type OrderProgress } from "./fulfillment-sync";
import { sendOrderEmail } from "./order-email";
import { recordOrderEvent, writeAdminAudit } from "./order-log";
import { computeHaulAllocation } from "./order-profit";
import { loadSettingsVersion, type Executor } from "./pricing";

// International hauls (ORDER_LIFECYCLE §7, SHIPPING_ENGINE §6, ADMIN.md). A haul is built from ready warehouse units and is
// independent of purchasing batches (LOCKED): nothing here reads a unit's batch. Status changes propagate to the units,
// the order items (through fulfillment-sync) and a customer-visible event per linked order, in one transaction with the
// audit entry; emails follow after commit. Closing a haul locks its costs (also enforced by a DB trigger).

const { hauls, haulItems, haulServices, warehouseItems, orderItems, shippingRoutes } = schema;
type Haul = typeof hauls.$inferSelect;

async function lockHaul(tx: Executor, id: string): Promise<Haul> {
  const [h] = await tx.select().from(hauls).where(eq(hauls.id, id)).for("update");
  if (!h) throw new DomainError("NOT_FOUND", "Haul not found.");
  return h;
}

const haulPick = (h: Haul) => ({
  code: h.code,
  status: h.status,
  routeName: h.routeName,
  costCurrency: h.costCurrency,
  initialFreightMinor: h.initialFreightMinor,
  refundMinor: h.refundMinor,
  actualFxToCadRate: h.actualFxToCadRate,
  finalFreightCadCents: h.finalFreightCadCents,
  otherDirectCostsCents: h.otherDirectCostsCents,
  trackingNumber: h.trackingNumber,
});

async function refreshWarehouseWeight(tx: Executor, haulId: string): Promise<number> {
  const [row] = await tx
    .select({ total: sql<string>`coalesce(sum(${warehouseItems.weightG}), 0)::text` })
    .from(haulItems)
    .innerJoin(warehouseItems, eq(warehouseItems.id, haulItems.warehouseItemId))
    .where(eq(haulItems.haulId, haulId));
  const total = Number(row?.total ?? 0);
  await tx.update(hauls).set({ warehouseWeightG: total, updatedAt: new Date() }).where(eq(hauls.id, haulId));
  return total;
}

async function nextHaulCode(tx: Executor, now: Date): Promise<string> {
  const prefix = `H-${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-`;
  const used = new Set((await tx.select({ code: hauls.code }).from(hauls).where(sql`${hauls.code} like ${`${prefix}%`}`)).map((r) => r.code));
  for (let i = 0; i < 26; i++) {
    const code = `${prefix}${String.fromCharCode(65 + i)}`;
    if (!used.has(code)) return code;
  }
  for (let n = 27; ; n++) if (!used.has(`${prefix}${n}`)) return `${prefix}${n}`;
}

/** Locks the units (id order) and checks they can join a haul: ready, not already in one, item still active. */
async function loadReadyUnits(tx: Executor, ids: readonly string[]) {
  const unique = [...new Set(ids)].sort();
  const units = await tx.select().from(warehouseItems).where(inArray(warehouseItems.id, unique)).orderBy(asc(warehouseItems.id)).for("update");
  if (units.length !== unique.length) throw new InputError("Please correct the highlighted fields.", { warehouseItemIds: ["Unknown warehouse unit."] });
  const taken = await tx.select({ id: haulItems.warehouseItemId }).from(haulItems).where(inArray(haulItems.warehouseItemId, unique));
  if (taken.length > 0) throw new DomainError("CONFLICT", "A unit is already in a haul. Remove it from that haul first.");
  const items = await tx.select({ id: orderItems.id, status: orderItems.fulfillmentStatus, name: orderItems.productName }).from(orderItems).where(inArray(orderItems.id, [...new Set(units.map((u) => u.orderItemId))]));
  const byItem = new Map(items.map((i) => [i.id, i]));
  for (const u of units) {
    if (u.status !== "ready") throw new DomainError("ILLEGAL_TRANSITION", `Only units that are ready for consolidation can join a haul (a unit is ${u.status.replace(/_/g, " ")}).`);
    const item = byItem.get(u.orderItemId);
    if (!item || item.status === "cancelled" || item.status === "refunded") throw new DomainError("ILLEGAL_TRANSITION", "A unit belongs to a cancelled item.");
    if (u.weightG === null) throw new DomainError("CONFLICT", "A unit has no recorded weight.");
  }
  return units;
}

export async function createHaul(admin: AdminSession, raw: unknown): Promise<{ id: string; code: string }> {
  const input = parseInput(CreateHaulInput, raw);
  try {
    return await db.transaction(async (tx) => {
      await assertActiveAdmin(tx, admin);
      const [route] = await tx.select().from(shippingRoutes).where(eq(shippingRoutes.id, input.routeId));
      if (!route || !route.active) throw new InputError("Please correct the highlighted fields.", { routeId: ["Choose an active shipping route."] });
      const units = await loadReadyUnits(tx, input.warehouseItemIds);
      const code = input.code ?? (await nextHaulCode(tx, new Date()));
      const [haul] = await tx
        .insert(hauls)
        .values({ code, routeId: route.id, routeName: route.name, routeClass: route.routeClass })
        .returning();
      await tx.insert(haulItems).values(units.map((u) => ({ haulId: haul!.id, warehouseItemId: u.id })));
      await tx.update(warehouseItems).set({ status: "in_haul", updatedAt: new Date() }).where(inArray(warehouseItems.id, units.map((u) => u.id)));
      await refreshWarehouseWeight(tx, haul!.id);
      await writeAdminAudit(tx, admin, { action: "haul.created", entityType: "haul", entityId: haul!.id, after: { code, route: route.name, routeClass: route.routeClass, units: units.length } });
      return { id: haul!.id, code };
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new InputError("Please correct the highlighted fields.", { code: ["That haul code is already used."] });
    throw e;
  }
}

export async function updateHaulUnits(admin: AdminSession, raw: unknown): Promise<{ units: number }> {
  const input = parseInput(HaulUnitsInput, raw);
  return db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const haul = await lockHaul(tx, input.haulId);
    if (haul.status !== "draft" && haul.status !== "packing") throw new DomainError("ILLEGAL_TRANSITION", `Units can only change while the haul is draft or packing (it is ${haul.status}).`);
    if (input.action === "add") {
      const units = await loadReadyUnits(tx, input.warehouseItemIds);
      await tx.insert(haulItems).values(units.map((u) => ({ haulId: haul.id, warehouseItemId: u.id })));
      await tx.update(warehouseItems).set({ status: "in_haul", updatedAt: new Date() }).where(inArray(warehouseItems.id, units.map((u) => u.id)));
    } else {
      const ids = [...new Set(input.warehouseItemIds)].sort();
      const mine = await tx.select({ unitId: haulItems.warehouseItemId }).from(haulItems).where(and(eq(haulItems.haulId, haul.id), inArray(haulItems.warehouseItemId, ids)));
      if (mine.length !== ids.length) throw new InputError("Please correct the highlighted fields.", { warehouseItemIds: ["A unit is not part of this haul."] });
      await tx.delete(haulItems).where(and(eq(haulItems.haulId, haul.id), inArray(haulItems.warehouseItemId, ids)));
      await tx.update(warehouseItems).set({ status: "ready", updatedAt: new Date() }).where(inArray(warehouseItems.id, ids));
    }
    const total = await refreshWarehouseWeight(tx, haul.id);
    const [countRow] = await tx.select({ n: sql<number>`count(*)::int` }).from(haulItems).where(eq(haulItems.haulId, haul.id));
    const n = countRow?.n ?? 0;
    await writeAdminAudit(tx, admin, { action: input.action === "add" ? "haul.units_added" : "haul.units_removed", entityType: "haul", entityId: haul.id, after: { units: input.warehouseItemIds.length, haulUnits: n, warehouseWeightG: total } });
    return { units: n };
  });
}

/** CNY->CAD rate to record: explicit, or for USD market x bank multiplier from the current settings (PRICING_ENGINE §1). */
function resolveFx(currency: CostCurrency, explicit: string | null, settings: { fx: { usdCadMarketRate: number; bankFxMultiplier: number } }): Rate | null {
  if (explicit !== null) return rate(explicit);
  if (currency === "CNY") return null;
  const eff = usdQuoteToCad({ usdCents: cents(10000), usdCadMarketRate: rate(settings.fx.usdCadMarketRate), bankFxMultiplier: rate(settings.fx.bankFxMultiplier) }).effectiveRate;
  return rate(str(new D(eff).toDecimalPlaces(6)));
}

export async function updateHaul(admin: AdminSession, raw: unknown): Promise<{ fxToCad: string | null }> {
  const input = parseInput(HaulUpdateInput, raw);
  return db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const haul = await lockHaul(tx, input.id);
    if (haul.status === "closed") throw new DomainError("ILLEGAL_TRANSITION", "A closed haul is locked. Re-open it to edit its costs.");
    const settings = await loadSettingsVersion(tx);
    for (const [idx, s] of input.services.entries()) {
      if (s.currency !== input.costCurrency) throw new InputError("Please correct the highlighted fields.", { [`services.${idx}`]: ["Service amounts must be in the haul's currency."] });
    }
    const initial = input.initialFreight === null ? 0 : cnyTextToFen(input.initialFreight);
    const refund = input.refund === null ? 0 : cnyTextToFen(input.refund);
    if (refund > initial) throw new InputError("Please correct the highlighted fields.", { refund: ["The refund cannot exceed the initial freight."] });
    const fx = resolveFx(input.costCurrency, input.actualFxToCadRate, settings.data);

    const volumetric =
      input.lengthCm !== null && input.widthCm !== null && input.heightCm !== null
        ? volumetricWeight({
            lengthCm: decimalString(input.lengthCm),
            widthCm: decimalString(input.widthCm),
            heightCm: decimalString(input.heightCm),
            divisor: settings.data.shipping.volumetricDivisor,
          }).volumetricG
        : null;
    const now = new Date();
    await tx
      .update(hauls)
      .set({
        costCurrency: input.costCurrency,
        initialFreightMinor: initial,
        refundMinor: refund,
        actualFxToCadRate: fx,
        lengthCm: input.lengthCm,
        widthCm: input.widthCm,
        heightCm: input.heightCm,
        volumetricWeightG: volumetric,
        actualWeightG: input.actualWeightG,
        chargeableWeightG: input.chargeableWeightG,
        trackingNumber: input.trackingNumber ?? null,
        carrierTrackingUrl: input.carrierTrackingUrl || null,
        otherDirectCostsCents: input.otherDirectCosts === null ? 0 : cadTextToCents(input.otherDirectCosts),
        notes: input.notes ?? null,
        updatedAt: now,
      })
      .where(eq(hauls.id, haul.id));
    await tx.delete(haulServices).where(eq(haulServices.haulId, haul.id));
    if (input.services.length > 0) {
      await tx.insert(haulServices).values(input.services.map((s) => ({ haulId: haul.id, name: s.name, amountMinor: cnyTextToFen(s.amount), currency: s.currency })));
    }
    await refreshWarehouseWeight(tx, haul.id);
    await writeAdminAudit(tx, admin, {
      action: "haul.updated",
      entityType: "haul",
      entityId: haul.id,
      before: haulPick(haul),
      after: {
        costCurrency: input.costCurrency,
        initialFreightMinor: initial,
        refundMinor: refund,
        actualFxToCadRate: fx,
        otherDirectCostsCents: input.otherDirectCosts === null ? 0 : cadTextToCents(input.otherDirectCosts),
        trackingNumber: input.trackingNumber ?? null,
        services: input.services.map((s) => ({ name: s.name, amountMinor: cnyTextToFen(s.amount) })),
        volumetricWeightG: volumetric,
      },
    });
    return { fxToCad: fx };
  });
}

// ── Transitions ─────────────────────────────────────────────────────────────

const HAUL_FLOW: Record<HaulStatus, readonly HaulStatus[]> = {
  draft: ["packing"],
  packing: ["draft", "shipped"],
  shipped: ["in_transit", "arrived"],
  in_transit: ["arrived"],
  arrived: ["closed"],
  closed: ["arrived"], // re-open (audit-logged)
};

type MailJob = { orderId: string; kind: "shipped" | "arrived"; progress: OrderProgress };

export async function transitionHaul(admin: AdminSession, raw: unknown): Promise<{ status: HaulStatus; orders: number }> {
  const input = parseInput(HaulTransitionInput, raw);
  const result = await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const haul = await lockHaul(tx, input.id);
    const from = haul.status as HaulStatus;
    const to = input.to;
    if (!HAUL_FLOW[from].includes(to)) throw new DomainError("ILLEGAL_TRANSITION", `A haul can't go from ${from.replace(/_/g, " ")} to ${to.replace(/_/g, " ")}.`);

    const units = await tx
      .select({ unitId: warehouseItems.id, status: warehouseItems.status, orderId: orderItems.orderId, orderItemId: orderItems.id })
      .from(haulItems)
      .innerJoin(warehouseItems, eq(warehouseItems.id, haulItems.warehouseItemId))
      .innerJoin(orderItems, eq(orderItems.id, warehouseItems.orderItemId))
      .where(eq(haulItems.haulId, haul.id))
      .orderBy(asc(warehouseItems.id));
    const orderIds = [...new Set(units.map((u) => u.orderId))];
    const now = new Date();
    const set: Partial<typeof hauls.$inferInsert> = { status: to, updatedAt: now };
    let progress: OrderProgress[] = [];
    const mails: MailJob[] = [];
    let auditAction = "haul.transitioned";
    let extra: Record<string, unknown> = {};

    if (to === "shipped") {
      if (units.length === 0) throw new DomainError("ILLEGAL_TRANSITION", "A haul needs at least one unit before it can ship.");
      set.shippedAt = haul.shippedAt ?? now;
      await tx.update(hauls).set(set).where(eq(hauls.id, haul.id));
      await tx.update(warehouseItems).set({ status: "shipped", updatedAt: now }).where(inArray(warehouseItems.id, units.map((u) => u.unitId)));
      progress = await syncOrders(tx, admin, orderIds);
      const lead = `Your parcel has shipped${haul.trackingNumber ? ` (tracking number ${haul.trackingNumber})` : ""}.`;
      for (const p of progress) {
        if (p.orderStatus !== "paid" && p.orderStatus !== "ready") continue;
        await recordProgressEvent(tx, admin, p, lead, { haulId: haul.id, haulCode: haul.code });
        mails.push({ orderId: p.orderId, kind: "shipped", progress: p });
      }
    } else if (to === "arrived" && from !== "closed") {
      set.arrivedAt = haul.arrivedAt ?? now;
      await tx.update(hauls).set(set).where(eq(hauls.id, haul.id));
      progress = await syncOrders(tx, admin, orderIds);
      for (const p of progress) {
        if (p.orderStatus !== "paid" && p.orderStatus !== "ready") continue;
        await recordProgressEvent(tx, admin, p, "Your parcel has arrived.", { haulId: haul.id, haulCode: haul.code });
        mails.push({ orderId: p.orderId, kind: "arrived", progress: p });
      }
    } else if (to === "arrived") {
      // Re-open a closed haul: costs become editable again; the stored final CAD figure is cleared until it is re-closed.
      await tx.update(hauls).set({ ...set, finalFreightCadCents: null }).where(eq(hauls.id, haul.id));
      auditAction = "haul.reopened";
    } else if (to === "closed") {
      const alloc = await computeHaulAllocation(tx, haul.id);
      if (alloc.finalFreightCadCents === null) throw new DomainError("CONFLICT", "Enter the actual FX rate before closing the haul, so its freight can be converted to CAD.");
      if (alloc.orders.length === 0) throw new DomainError("CONFLICT", "The haul has no weighted units to allocate its costs over.");
      await tx.update(hauls).set({ ...set, finalFreightCadCents: alloc.finalFreightCadCents }).where(eq(hauls.id, haul.id));
      auditAction = "haul.closed";
      extra = {
        finalFreightCadCents: alloc.finalFreightCadCents,
        servicesCadCents: alloc.servicesCadCents,
        otherDirectCostsCents: haul.otherDirectCostsCents,
        allocation: alloc.orders.map((o) => ({ orderId: o.orderId, weightG: o.weightG, share: o.share, freightCents: o.freightCents, servicesCents: o.servicesCents, otherCents: o.otherCents })),
      };
      for (const o of alloc.orders) {
        await recordOrderEvent(tx, {
          orderId: o.orderId,
          type: "note",
          message: `Haul ${haul.code} closed: freight ${o.freightCents} c, services ${o.servicesCents} c, other ${o.otherCents} c allocated (CAD cents).`,
          customerVisible: false,
          actor: "admin",
          adminId: admin.adminId,
          data: { haulId: haul.id, ...o },
        });
      }
    } else {
      await tx.update(hauls).set(set).where(eq(hauls.id, haul.id));
    }

    await writeAdminAudit(tx, admin, { action: auditAction, entityType: "haul", entityId: haul.id, before: { status: from }, after: { status: to, ...extra } });
    return { status: to, orders: orderIds.length, mails, haulId: haul.id };
  });

  if (input.sendEmail) {
    for (const job of result.mails) {
      if (job.kind === "shipped") {
        const payload = await haulShippedPayload(job.orderId, result.haulId);
        await sendOrderEmail({ orderId: job.orderId, template: "haul_shipped", keyPart: result.haulId, ...payload });
      } else {
        await sendOrderEmail({
          orderId: job.orderId,
          template: "status_update",
          keyPart: `haul-arrived-${result.haulId}`,
          heading: "Your parcel has arrived",
          message: progressText(job.progress.orderStatus, job.progress.after),
        });
      }
    }
  }
  return { status: result.status, orders: result.orders };
}

// ── Read side ───────────────────────────────────────────────────────────────

export const STALE_HAUL_DAYS = 21; // D-P6

export async function listRouteOptions() {
  return db.select({ id: shippingRoutes.id, name: shippingRoutes.name, routeClass: shippingRoutes.routeClass }).from(shippingRoutes).where(eq(shippingRoutes.active, true)).orderBy(asc(shippingRoutes.name));
}

export async function listHauls() {
  const rows = await db
    .select({
      id: hauls.id,
      code: hauls.code,
      routeName: hauls.routeName,
      routeClass: hauls.routeClass,
      status: hauls.status,
      trackingNumber: hauls.trackingNumber,
      shippedAt: hauls.shippedAt,
      arrivedAt: hauls.arrivedAt,
      warehouseWeightG: hauls.warehouseWeightG,
      createdAt: hauls.createdAt,
      unitCount: sql<number>`(select count(*)::int from haul_items hi where hi.haul_id = "hauls"."id")`,
      orderCount: sql<number>`(select count(distinct oi.order_id)::int from haul_items hi join warehouse_items w on w.id = hi.warehouse_item_id join order_items oi on oi.id = w.order_item_id where hi.haul_id = "hauls"."id")`,
      daysSinceShipped: sql<number | null>`case when ${hauls.shippedAt} is null then null else floor(extract(epoch from (now() - ${hauls.shippedAt})) / 86400)::int end`,
    })
    .from(hauls)
    .orderBy(desc(hauls.createdAt));
  return rows.map((r) => ({ ...r, stale: (r.status === "shipped" || r.status === "in_transit") && r.arrivedAt === null && (r.daysSinceShipped ?? 0) > STALE_HAUL_DAYS }));
}

/** Final cost per kg of final parcel weight (handoff §29-32 reference figure). Display only; allocation uses unit weights. */
export function perKg(minorOrCents: number | null, weightG: number | null): string | null {
  if (minorOrCents === null || !weightG) return null;
  return new D(minorOrCents).div(100).div(new D(weightG).div(1000)).toFixed(2);
}

export async function getHaul(id: string) {
  const [haul] = await db.select().from(hauls).where(eq(hauls.id, id));
  if (!haul) return null;
  const [alloc, services, routes] = await Promise.all([
    computeHaulAllocation(db, id),
    db.select().from(haulServices).where(eq(haulServices.haulId, id)).orderBy(asc(haulServices.createdAt), asc(haulServices.id)),
    db.select({ id: shippingRoutes.id, name: shippingRoutes.name }).from(shippingRoutes).where(eq(shippingRoutes.active, true)).orderBy(asc(shippingRoutes.name)),
  ]);
  const finalFreightMinor = haul.finalFreightMinor ?? haul.initialFreightMinor - haul.refundMinor;
  const numberByOrder = new Map(alloc.units.map((u) => [u.orderId, u.orderNumber]));
  return {
    haul,
    services,
    routes,
    alloc,
    finalFreightMinor,
    allocation: alloc.orders.map((o) => ({ ...o, orderNumber: numberByOrder.get(o.orderId) ?? 0 })),
    stale: (haul.status === "shipped" || haul.status === "in_transit") && haul.arrivedAt === null && haul.shippedAt !== null && Date.now() - haul.shippedAt.getTime() > STALE_HAUL_DAYS * 86400_000,
    perKgNative: perKg(finalFreightMinor, haul.actualWeightG),
    perKgCad: perKg(alloc.finalFreightCadCents, haul.actualWeightG),
  };
}
export type AdminHaul = NonNullable<Awaited<ReturnType<typeof getHaul>>>;
