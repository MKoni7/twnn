import "server-only";
import { asc, eq, inArray } from "drizzle-orm";
import type { AdminSession } from "@/contracts/admin";
import type { WarehouseItemStatus } from "@/contracts/enums";
import { ReceiveUnitInput } from "@/contracts/inputs";
import { DomainError } from "@/contracts/results";
import { db, schema } from "@/db/client";
import { assertActiveAdmin, InputError, parseInput, writeAudit } from "./common";
import { SetUnitStatusInput } from "./fulfillment-inputs";
import { recordChangedProgress, sendProgressEmails, syncOrders } from "./fulfillment-sync";
import { recordOrderEvent } from "./order-log";
import type { Executor } from "./pricing";
import { takePendingUploads } from "./uploads";

// China warehouse (ORDER_LIFECYCLE §6, ADMIN.md): one row per physical unit. Receiving records weight, QC and
// private photos; qc_issue units block their item from consolidation until resolved. Item status follows from
// fulfillment-sync (at_warehouse when all units arrived; awaiting_consolidation when all are ready and none has
// an issue). The latest observed unit weight is written back to product_internal.actual_warehouse_weight_g.

const { warehouseItems, purchasingBatchItems, orderItems, orders, productInternal, purchasingBatches, supplierOrders, suppliers } = schema;

const RECEIVABLE: readonly WarehouseItemStatus[] = ["awaiting_arrival", "arrived", "qc_issue", "ready"];
const LANDED = new Set<string>(["arrived", "qc_issue", "ready", "in_haul", "shipped"]);
/** Total photos kept per unit across repeated receipts (each receipt adds at most 6). */
const MAX_UNIT_PHOTOS = 12;

/** A batch line is `received` once all of its units have landed in the warehouse. */
async function refreshBatchLineReceipt(tx: Executor, batchItemId: string | null): Promise<void> {
  if (!batchItemId) return;
  const units = await tx.select({ status: warehouseItems.status }).from(warehouseItems).where(eq(warehouseItems.purchasingBatchItemId, batchItemId));
  const allLanded = units.length > 0 && units.every((u) => LANDED.has(u.status));
  const [line] = await tx.select({ status: purchasingBatchItems.status }).from(purchasingBatchItems).where(eq(purchasingBatchItems.id, batchItemId));
  if (!line || line.status === "cancelled" || line.status === "queued") return;
  if (allLanded && line.status !== "received") await tx.update(purchasingBatchItems).set({ status: "received" }).where(eq(purchasingBatchItems.id, batchItemId));
}

export async function receiveUnit(admin: AdminSession, raw: unknown): Promise<{ status: WarehouseItemStatus }> {
  const input = parseInput(ReceiveUnitInput, raw);
  const result = await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const [unit] = await tx.select().from(warehouseItems).where(eq(warehouseItems.id, input.warehouseItemId)).for("update");
    if (!unit) throw new DomainError("NOT_FOUND", "Warehouse unit not found.");
    const from = unit.status as WarehouseItemStatus;
    if (!RECEIVABLE.includes(from)) throw new DomainError("ILLEGAL_TRANSITION", `This unit is ${from.replace(/_/g, " ")} and can't be received or edited.`);
    const [item] = await tx.select().from(orderItems).where(eq(orderItems.id, unit.orderItemId));
    if (!item) throw new DomainError("NOT_FOUND", "Order item not found.");
    if (item.fulfillmentStatus === "cancelled" || item.fulfillmentStatus === "refunded") {
      throw new DomainError("ILLEGAL_TRANSITION", "This item was cancelled. Record it as returned instead of receiving it.");
    }
    if (input.qcStatus === "qc_issue" && !input.qcNotes) throw new InputError("Please correct the highlighted fields.", { qcNotes: ["Describe the quality issue."] });

    const photos = await takePendingUploads(tx, input.photoUploadIds, "warehouse");
    const now = new Date();
    const photoKeys = [...unit.photoKeys, ...photos.map((p) => p.storageKey)];
    if (photoKeys.length > MAX_UNIT_PHOTOS) throw new InputError(`A unit can hold at most ${MAX_UNIT_PHOTOS} photos.`);
    await tx
      .update(warehouseItems)
      .set({
        status: input.qcStatus,
        arrivedAt: unit.arrivedAt ?? now,
        weightG: input.weightG,
        qcNotes: input.qcNotes ?? unit.qcNotes,
        boxRemoved: input.boxRemoved,
        photoKeys,
        updatedAt: now,
      })
      .where(eq(warehouseItems.id, unit.id));
    // Latest observed warehouse weight feeds future weight resolution (SHIPPING_ENGINE §2).
    await tx.update(productInternal).set({ actualWarehouseWeightG: input.weightG, updatedAt: now }).where(eq(productInternal.productId, item.productId));
    await refreshBatchLineReceipt(tx, unit.purchasingBatchItemId);

    await recordOrderEvent(tx, {
      orderId: item.orderId,
      orderItemId: item.id,
      type: "note",
      message: `${item.productName} unit ${unit.unitIndex} of ${item.quantity} received at the warehouse (${input.weightG} g, ${input.qcStatus.replace(/_/g, " ")}).`,
      customerVisible: false,
      actor: "admin",
      adminId: admin.adminId,
      data: { unitId: unit.id, weightG: input.weightG, qcStatus: input.qcStatus, boxRemoved: input.boxRemoved, photos: photos.length },
    });
    const progress = await syncOrders(tx, admin, [item.orderId], new Set([item.id]));
    await recordChangedProgress(tx, admin, progress);
    await writeAudit(tx, admin, {
      action: "warehouse.unit_received",
      entityType: "warehouse_item",
      entityId: unit.id,
      before: { status: from, weightG: unit.weightG, qcNotes: unit.qcNotes, boxRemoved: unit.boxRemoved, photoCount: unit.photoKeys.length },
      after: { status: input.qcStatus, weightG: input.weightG, qcNotes: input.qcNotes ?? unit.qcNotes, boxRemoved: input.boxRemoved, photoCount: photoKeys.length },
    });
    return { status: input.qcStatus as WarehouseItemStatus, progress };
  });
  await sendProgressEmails(result.progress);
  return { status: result.status };
}

/** QC handling without automation: set a unit ready / qc_issue / returned with a note. */
export async function setUnitStatus(admin: AdminSession, raw: unknown): Promise<{ status: WarehouseItemStatus }> {
  const input = parseInput(SetUnitStatusInput, raw);
  const result = await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const [unit] = await tx.select().from(warehouseItems).where(eq(warehouseItems.id, input.warehouseItemId)).for("update");
    if (!unit) throw new DomainError("NOT_FOUND", "Warehouse unit not found.");
    const from = unit.status as WarehouseItemStatus;
    const settable: WarehouseItemStatus[] = input.status === "returned" ? ["awaiting_arrival", "arrived", "qc_issue", "ready"] : ["arrived", "qc_issue", "ready"];
    if (!settable.includes(from)) {
      throw new DomainError("ILLEGAL_TRANSITION", `A unit that is ${from.replace(/_/g, " ")} can't be changed here. Receive it first, or remove it from its haul.`);
    }
    if (input.status === "ready" && unit.weightG === null) throw new InputError("Please correct the highlighted fields.", { status: ["Record the unit's weight (receive it) before marking it ready."] });
    const [item] = await tx.select().from(orderItems).where(eq(orderItems.id, unit.orderItemId));
    if (!item) throw new DomainError("NOT_FOUND", "Order item not found.");
    const note = `${new Date().toISOString().slice(0, 10)}: ${input.note}`;
    await tx
      .update(warehouseItems)
      .set({ status: input.status, qcNotes: unit.qcNotes ? `${unit.qcNotes}\n${note}` : note, updatedAt: new Date() })
      .where(eq(warehouseItems.id, unit.id));
    await recordOrderEvent(tx, {
      orderId: item.orderId,
      orderItemId: item.id,
      type: "note",
      message: `${item.productName} unit ${unit.unitIndex}: ${from.replace(/_/g, " ")} to ${input.status.replace(/_/g, " ")}.`,
      customerVisible: false,
      actor: "admin",
      adminId: admin.adminId,
      data: { unitId: unit.id, note: input.note },
    });
    const progress = await syncOrders(tx, admin, [item.orderId], new Set([item.id]));
    await recordChangedProgress(tx, admin, progress);
    await writeAudit(tx, admin, { action: "warehouse.unit_status_set", entityType: "warehouse_item", entityId: unit.id, before: { status: from }, after: { status: input.status, note: input.note } });
    return { status: input.status as WarehouseItemStatus, progress };
  });
  await sendProgressEmails(result.progress);
  return { status: result.status };
}

// ── Read side ───────────────────────────────────────────────────────────────

export type WarehouseUnitRow = Awaited<ReturnType<typeof listWarehouseUnits>>[number];

/** Units not yet in a haul (awaiting arrival, arrived, QC issue, ready), with order, batch and supplier context. */
export async function listWarehouseUnits() {
  return db
    .select({
      id: warehouseItems.id,
      status: warehouseItems.status,
      unitIndex: warehouseItems.unitIndex,
      weightG: warehouseItems.weightG,
      qcNotes: warehouseItems.qcNotes,
      boxRemoved: warehouseItems.boxRemoved,
      photoKeys: warehouseItems.photoKeys,
      arrivedAt: warehouseItems.arrivedAt,
      orderId: orders.id,
      orderNumber: orders.number,
      orderItemId: orderItems.id,
      productName: orderItems.productName,
      tierDisplayName: orderItems.tierDisplayName,
      size: orderItems.size,
      colour: orderItems.colour,
      quantity: orderItems.quantity,
      itemStatus: orderItems.fulfillmentStatus,
      batchId: purchasingBatches.id,
      batchCode: purchasingBatches.code,
      supplierName: suppliers.name,
      supplierOrderStatus: supplierOrders.status,
    })
    .from(warehouseItems)
    .innerJoin(orderItems, eq(orderItems.id, warehouseItems.orderItemId))
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .leftJoin(purchasingBatchItems, eq(purchasingBatchItems.id, warehouseItems.purchasingBatchItemId))
    .leftJoin(purchasingBatches, eq(purchasingBatches.id, purchasingBatchItems.batchId))
    .leftJoin(supplierOrders, eq(supplierOrders.id, purchasingBatchItems.supplierOrderId))
    .leftJoin(suppliers, eq(suppliers.id, supplierOrders.supplierId))
    .where(inArray(warehouseItems.status, ["awaiting_arrival", "arrived", "qc_issue", "ready"]))
    .orderBy(asc(purchasingBatches.code), asc(suppliers.name), asc(orders.number), asc(orderItems.lineNo), asc(warehouseItems.unitIndex));
}

/** One unit with its context, for the receive form. */
export async function getWarehouseUnit(id: string) {
  const rows = await listWarehouseUnits();
  return rows.find((r) => r.id === id) ?? null;
}

/** Ready units (not in a haul) for haul creation: ready only, with weights. */
export async function listReadyUnits() {
  return (await listWarehouseUnits()).filter((u) => u.status === "ready");
}
