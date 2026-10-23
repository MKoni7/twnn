import "server-only";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { AdminSession } from "@/contracts/admin";
import { EngineError, type ActualProfitResult, type HaulOrderAllocation } from "@/contracts/engine";
import type { CostCurrency } from "@/contracts/enums";
import { cents, fen, grams, rate } from "@/contracts/money";
import { DomainError } from "@/contracts/results";
import { db, schema } from "@/db/client";
import { actualProfit, allocateHaulCosts, haulFinalFreight } from "@/domain";
import { assertActiveAdmin, InputError, parseInput } from "./common";
import { ReopenOrderProfitInput } from "./fulfillment-inputs";
import { recordOrderEvent, writeAdminAudit } from "./order-log";
import type { Executor } from "./pricing";

// Order-level profit from purchasing batches and hauls (PRICING_ENGINE §8, SHIPPING_ENGINE §6, D-P13, D-10).
// All arithmetic is the engine's; this module only gathers the recorded actuals. Nothing is ever estimated: a
// missing input is listed. An order with no purchasing lines or no haul allocations is incomplete (D-P13).

type HaulRow = typeof schema.hauls.$inferSelect;

export type HaulUnitView = { unitId: string; orderId: string; orderNumber: number; orderItemId: string; productName: string; unitIndex: number; weightG: number | null };

export type HaulAllocationView = {
  haul: HaulRow;
  /** CAD cents; null while the FX rate is missing. */
  finalFreightCadCents: number | null;
  servicesCadCents: number | null;
  servicesMinor: number;
  units: HaulUnitView[];
  totalWeightG: number;
  /** One row per order; empty when nothing can be allocated (no units or no weight). */
  orders: HaulOrderAllocation[];
  issues: string[];
};

/** Live allocation of one haul's costs over its units' warehouse weights (D-11). Used for previews and profit. */
export async function computeHaulAllocation(ex: Executor, haulId: string): Promise<HaulAllocationView> {
  const [haul] = await ex.select().from(schema.hauls).where(eq(schema.hauls.id, haulId));
  if (!haul) throw new DomainError("NOT_FOUND", "Haul not found.");
  const services = await ex.select().from(schema.haulServices).where(eq(schema.haulServices.haulId, haulId));
  const units = await ex
    .select({
      unitId: schema.warehouseItems.id,
      orderId: schema.orders.id,
      orderNumber: schema.orders.number,
      orderItemId: schema.orderItems.id,
      productName: schema.orderItems.productName,
      unitIndex: schema.warehouseItems.unitIndex,
      weightG: schema.warehouseItems.weightG,
    })
    .from(schema.haulItems)
    .innerJoin(schema.warehouseItems, eq(schema.warehouseItems.id, schema.haulItems.warehouseItemId))
    .innerJoin(schema.orderItems, eq(schema.orderItems.id, schema.warehouseItems.orderItemId))
    .innerJoin(schema.orders, eq(schema.orders.id, schema.orderItems.orderId))
    .where(eq(schema.haulItems.haulId, haulId))
    .orderBy(asc(schema.haulItems.addedAt), asc(schema.warehouseItems.id));

  const issues: string[] = [];
  const currency = haul.costCurrency as CostCurrency;
  const fx = haul.actualFxToCadRate === null ? null : rate(haul.actualFxToCadRate);
  const initial = haul.initialFreightMinor;
  const refund = haul.refundMinor;
  if (refund > initial) throw new InputError("Please correct the highlighted fields.", { refund: ["The refund cannot exceed the initial freight."] });
  const freight = haulFinalFreight({ currency, initialMinor: initial, refundMinor: refund, fxToCad: fx });
  const servicesMinor = services.reduce((s, r) => s + r.amountMinor, 0);
  const servicesCad = servicesMinor === 0 ? 0 : haulFinalFreight({ currency, initialMinor: servicesMinor, refundMinor: 0, fxToCad: fx }).finalCadCents;
  if (fx === null) issues.push("The actual FX rate is not entered.");

  const weighted = units.map((u) => ({ orderId: u.orderId, warehouseWeightG: grams(u.weightG ?? 0) }));
  const totalWeightG = weighted.reduce((s, u) => s + u.warehouseWeightG, 0);
  let orders: HaulOrderAllocation[] = [];
  if (totalWeightG > 0) {
    try {
      orders = allocateHaulCosts({
        finalFreightCadCents: cents(freight.finalCadCents ?? 0),
        servicesCadCents: cents(servicesCad ?? 0),
        otherDirectCostsCents: cents(haul.otherDirectCostsCents),
        units: weighted,
      }).orders;
    } catch (e) {
      if (!(e instanceof EngineError)) throw e;
      issues.push(e.message);
    }
  } else {
    issues.push(units.length === 0 ? "The haul has no units." : "The haul's units have no recorded weight.");
  }
  return { haul, finalFreightCadCents: freight.finalCadCents, servicesCadCents: servicesCad, servicesMinor, units, totalWeightG, orders, issues };
}

export type MissingInput = { code: string; label: string };

export type OrderActual = {
  profit: ActualProfitResult;
  /** False when there are neither purchasing lines nor haul allocations: nothing to freeze, columns stay null. */
  recorded: boolean;
  incomplete: boolean;
  missing: MissingInput[];
  lineCount: number;
  haulCount: number;
};

const LINE_FIELD: Record<string, string> = {
  actualUnitCostFen: "actual unit cost",
  allocatedDomesticFen: "allocated domestic freight (enter the supplier order's actual domestic freight)",
  batchCnyToCadRate: "the batch's actual CNY to CAD rate",
};
const HAUL_FIELD: Record<string, string> = {
  freightCents: "international freight (enter the haul's FX rate)",
  servicesCents: "value-added services (enter the haul's FX rate)",
  otherCents: "other haul costs",
};

/** Gathers the order's recorded actuals and runs the engine's actualProfit (PRICING_ENGINE §8). */
export async function computeOrderActual(ex: Executor, orderId: string): Promise<OrderActual> {
  const [paid] = await ex.select({ total: sql<string>`coalesce(sum(${schema.payments.amountCents}), 0)::text` }).from(schema.payments).where(eq(schema.payments.orderId, orderId));
  const [refunds] = await ex
    .select({ total: sql<string>`coalesce(sum(${schema.orderAdjustments.amountCents}), 0)::text` })
    .from(schema.orderAdjustments)
    .where(and(eq(schema.orderAdjustments.orderId, orderId), eq(schema.orderAdjustments.kind, "refund"), isNull(schema.orderAdjustments.quoteRevision)));
  const revenueCents = Number(paid?.total ?? 0) + Number(refunds?.total ?? 0);

  const lines = await ex
    .select({
      id: schema.purchasingBatchItems.id,
      quantity: schema.purchasingBatchItems.quantity,
      actualUnitCostFen: schema.purchasingBatchItems.actualUnitCostFen,
      allocatedDomesticFen: schema.purchasingBatchItems.allocatedDomesticFen,
      batchRate: schema.purchasingBatches.actualCnyToCadRate,
      batchCode: schema.purchasingBatches.code,
      productName: schema.orderItems.productName,
    })
    .from(schema.purchasingBatchItems)
    .innerJoin(schema.orderItems, eq(schema.orderItems.id, schema.purchasingBatchItems.orderItemId))
    .innerJoin(schema.purchasingBatches, eq(schema.purchasingBatches.id, schema.purchasingBatchItems.batchId))
    .where(and(eq(schema.orderItems.orderId, orderId), ne(schema.purchasingBatchItems.status, "cancelled")))
    .orderBy(asc(schema.orderItems.lineNo), asc(schema.purchasingBatchItems.createdAt), asc(schema.purchasingBatchItems.id));

  const haulIds = (
    await ex
      .selectDistinct({ haulId: schema.haulItems.haulId })
      .from(schema.haulItems)
      .innerJoin(schema.warehouseItems, eq(schema.warehouseItems.id, schema.haulItems.warehouseItemId))
      .innerJoin(schema.orderItems, eq(schema.orderItems.id, schema.warehouseItems.orderItemId))
      .where(eq(schema.orderItems.orderId, orderId))
  )
    .map((r) => r.haulId)
    .sort();
  const hauls: HaulAllocationView[] = [];
  for (const id of haulIds) hauls.push(await computeHaulAllocation(ex, id));

  const haulAllocations = hauls.flatMap((h) => {
    const mine = h.orders.find((o) => o.orderId === orderId);
    if (!mine) return [];
    return [
      {
        haulId: h.haul.id,
        freightCents: h.finalFreightCadCents === null ? null : cents(mine.freightCents),
        servicesCents: h.servicesCadCents === null ? null : cents(mine.servicesCents),
        otherCents: cents(mine.otherCents),
      },
    ];
  });

  const profit = actualProfit({
    revenueCents: cents(revenueCents),
    purchasingLines: lines.map((l) => ({
      key: l.id,
      quantity: l.quantity,
      actualUnitCostFen: l.actualUnitCostFen === null ? null : fen(l.actualUnitCostFen),
      allocatedDomesticFen: l.allocatedDomesticFen === null ? null : fen(l.allocatedDomesticFen),
      batchCnyToCadRate: l.batchRate === null ? null : rate(l.batchRate),
    })),
    haulAllocations,
    orderOtherDirectCostsCents: cents(0),
  });

  const lineById = new Map(lines.map((l) => [l.id, l]));
  const haulById = new Map(hauls.map((h) => [h.haul.id, h]));
  const missing: MissingInput[] = profit.missing.map((code) => {
    const [kind, id, field] = code.split(".");
    if (kind === "purchasingLines" && id && field) {
      const l = lineById.get(id);
      return { code, label: `${l ? `${l.productName} (batch ${l.batchCode})` : "A purchasing line"}: ${LINE_FIELD[field] ?? field}` };
    }
    if (kind === "haulAllocations" && id && field) {
      const h = haulById.get(id);
      return { code, label: `Haul ${h?.haul.code ?? ""}: ${HAUL_FIELD[field] ?? field}`.replace("  ", " ") };
    }
    return { code, label: code };
  });
  if (lines.length === 0) missing.push({ code: "noPurchasingLines", label: "No purchasing batch lines are recorded for this order." });
  if (haulAllocations.length === 0) missing.push({ code: "noHaulAllocations", label: "No haul allocation is recorded (none of the order's units are in a haul)." });
  for (const h of hauls) {
    if (h.haul.status !== "closed" && h.orders.some((o) => o.orderId === orderId)) {
      missing.push({ code: `haulOpen.${h.haul.id}`, label: `Haul ${h.haul.code} is not closed, so its costs are not final.` });
    }
  }
  return {
    profit,
    recorded: lines.length > 0 || haulAllocations.length > 0,
    incomplete: missing.length > 0,
    missing,
    lineCount: lines.length,
    haulCount: haulAllocations.length,
  };
}

/** actual_* column values for an order row (null when nothing was recorded). */
export function actualColumns(a: OrderActual) {
  if (!a.recorded) {
    return { actualRevenueCents: null, actualAcquisitionCents: null, actualFreightCents: null, actualServicesCents: null, actualOtherCostsCents: null, actualGrossProfitCents: null };
  }
  const p = a.profit;
  return {
    actualRevenueCents: p.revenueCents as number,
    actualAcquisitionCents: p.acquisitionCents as number,
    actualFreightCents: p.freightCents as number,
    actualServicesCents: p.servicesCents as number,
    actualOtherCostsCents: p.otherCostsCents as number,
    actualGrossProfitCents: p.grossProfitCents as number,
  };
}

/** Event/audit payload for the frozen figures. */
export function actualEventData(a: OrderActual) {
  return {
    actualProfit: a.recorded
      ? {
          revenueCents: a.profit.revenueCents,
          acquisitionCents: a.profit.acquisitionCents,
          freightCents: a.profit.freightCents,
          servicesCents: a.profit.servicesCents,
          otherCostsCents: a.profit.otherCostsCents,
          grossProfitCents: a.profit.grossProfitCents,
        }
      : null,
    incomplete: a.incomplete,
    missing: a.missing.map((m) => m.label),
  };
}

const COLUMNS = ["actualRevenueCents", "actualAcquisitionCents", "actualFreightCents", "actualServicesCents", "actualOtherCostsCents", "actualGrossProfitCents"] as const;

/**
 * DATABASE.md snapshot rule 3: later batch/haul edits never change a completed order. An admin may explicitly
 * re-open the order's profit; the figures are recomputed from the current records and re-frozen, and the
 * previous and new values are audit-logged (`order.reopen_profit`). (Completed is terminal, so the recompute
 * happens at the re-open rather than at a later completion.)
 */
export async function reopenOrderProfit(admin: AdminSession, raw: unknown): Promise<{ incomplete: boolean }> {
  const input = parseInput(ReopenOrderProfitInput, raw);
  return db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const [order] = await tx.select().from(schema.orders).where(eq(schema.orders.id, input.orderId)).for("update");
    if (!order) throw new DomainError("NOT_FOUND", "Order not found.");
    if (order.status !== "completed") throw new DomainError("ILLEGAL_TRANSITION", "Only a completed order has frozen profit figures to re-open.");
    const actual = await computeOrderActual(tx, order.id);
    await tx
      .update(schema.orders)
      .set({ ...actualColumns(actual), updatedAt: new Date() })
      .where(eq(schema.orders.id, order.id));
    const before = Object.fromEntries(COLUMNS.map((c) => [c, order[c]]));
    const data = actualEventData(actual);
    await recordOrderEvent(tx, {
      orderId: order.id,
      type: "note",
      message: "Actual profit was re-opened and recomputed.",
      customerVisible: false,
      actor: "admin",
      adminId: admin.adminId,
      data: { ...data, reason: input.reason },
    });
    await writeAdminAudit(tx, admin, { action: "order.reopen_profit", entityType: "order", entityId: order.id, before, after: { ...data, reason: input.reason } });
    return { incomplete: actual.incomplete };
  });
}

/** Haul ids per order, for the order page (which hauls carry which items). */
export async function haulsForOrderItems(ex: Executor, orderItemIds: string[]) {
  if (orderItemIds.length === 0) return [];
  return ex
    .select({
      orderItemId: schema.warehouseItems.orderItemId,
      unitIndex: schema.warehouseItems.unitIndex,
      unitStatus: schema.warehouseItems.status,
      weightG: schema.warehouseItems.weightG,
      haulId: schema.hauls.id,
      haulCode: schema.hauls.code,
      haulStatus: schema.hauls.status,
    })
    .from(schema.warehouseItems)
    .leftJoin(schema.haulItems, eq(schema.haulItems.warehouseItemId, schema.warehouseItems.id))
    .leftJoin(schema.hauls, eq(schema.hauls.id, schema.haulItems.haulId))
    .where(inArray(schema.warehouseItems.orderItemId, orderItemIds))
    .orderBy(asc(schema.warehouseItems.orderItemId), asc(schema.warehouseItems.unitIndex));
}
