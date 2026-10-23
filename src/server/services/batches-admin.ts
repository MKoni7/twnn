import "server-only";
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import type { AdminSession } from "@/contracts/admin";
import type { BatchStatus, SupplierOrderStatus } from "@/contracts/enums";
import { cents, fen, rate } from "@/contracts/money";
import { AddItemsToBatchInput, BatchTransitionInput, BatchUpdateInput, CreateBatchInput, SupplierOrderUpdateInput } from "@/contracts/inputs";
import { DomainError } from "@/contracts/results";
import { db, schema } from "@/db/client";
import { actualProfit, allocateDomesticFreight } from "@/domain";
import { assertActiveAdmin, cnyTextToFen, InputError, isUniqueViolation, parseInput, writeAudit } from "./common";
import { MoveBatchItemInput, RemoveBatchItemInput } from "./fulfillment-inputs";
import { recordChangedProgress, sendProgressEmails, syncOrders, type OrderProgress } from "./fulfillment-sync";
import { recordOrderEvent } from "./order-log";
import type { Executor } from "./pricing";

// Purchasing batches and supplier orders (ORDER_LIFECYCLE §5, ADMIN.md). Batches are separate from hauls (LOCKED):
// nothing here looks at hauls. Every mutation: assertActiveAdmin -> row locks -> writes -> events + audit in one
// transaction -> emails after commit.

const { purchasingBatches, supplierOrders, purchasingBatchItems, warehouseItems, orderItems, orders, suppliers, productSources } = schema;
type Batch = typeof purchasingBatches.$inferSelect;
type SupplierOrder = typeof supplierOrders.$inferSelect;

export const BATCH_CADENCE_DAYS = { min: 7, max: 14 } as const;

async function lockBatch(tx: Executor, id: string): Promise<Batch> {
  const [b] = await tx.select().from(purchasingBatches).where(eq(purchasingBatches.id, id)).for("update");
  if (!b) throw new DomainError("NOT_FOUND", "Purchasing batch not found.");
  return b;
}

const batchPick = (b: Batch) => ({ code: b.code, status: b.status, actualCnyToCadRate: b.actualCnyToCadRate, notes: b.notes });

// ── Create ──────────────────────────────────────────────────────────────────

/** `PB-YYYY-MM-A`, next free letter for the month (A..Z). */
async function nextBatchCode(tx: Executor, now: Date): Promise<string> {
  const prefix = `PB-${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-`;
  const used = new Set((await tx.select({ code: purchasingBatches.code }).from(purchasingBatches).where(sql`${purchasingBatches.code} like ${`${prefix}%`}`)).map((r) => r.code));
  for (let i = 0; i < 26; i++) {
    const code = `${prefix}${String.fromCharCode(65 + i)}`;
    if (!used.has(code)) return code;
  }
  for (let n = 27; ; n++) if (!used.has(`${prefix}${n}`)) return `${prefix}${n}`;
}

export async function createBatch(admin: AdminSession, raw: unknown): Promise<{ id: string; code: string }> {
  const input = parseInput(CreateBatchInput, raw);
  try {
    return await db.transaction(async (tx) => {
      await assertActiveAdmin(tx, admin);
      const code = input.code ?? (await nextBatchCode(tx, new Date()));
      const [row] = await tx.insert(purchasingBatches).values({ code, notes: input.notes ?? null }).returning();
      await writeAudit(tx, admin, { action: "batch.created", entityType: "purchasing_batch", entityId: row!.id, after: batchPick(row!) });
      return { id: row!.id, code: row!.code };
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new InputError("Please correct the highlighted fields.", { code: ["That batch code is already used."] });
    throw e;
  }
}

// ── Unbatched items ─────────────────────────────────────────────────────────

// Correlated subqueries name the outer table explicitly: Drizzle renders a column of a single-table select unqualified ("id"), which is ambiguous inside the subquery.
const BATCHED_QTY = sql<number>`coalesce((select sum(b.quantity) from purchasing_batch_items b where b.order_item_id = "order_items"."id" and b.status <> 'cancelled'), 0)::int`;

/** Paid order items with quantity not yet in any batch, oldest payment first, with their primary supplier. */
export async function listUnbatchedItems() {
  const rows = await db
    .select({
      orderItemId: orderItems.id,
      orderId: orders.id,
      orderNumber: orders.number,
      paidAt: orders.paidAt,
      productName: orderItems.productName,
      tierDisplayName: orderItems.tierDisplayName,
      size: orderItems.size,
      colour: orderItems.colour,
      quantity: orderItems.quantity,
      batched: BATCHED_QTY,
      supplierName: suppliers.name,
    })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .leftJoin(productSources, eq(productSources.id, orderItems.primarySourceId))
    .leftJoin(suppliers, eq(suppliers.id, productSources.supplierId))
    .where(and(eq(orders.status, "paid"), eq(orderItems.fulfillmentStatus, "queued")))
    .orderBy(asc(orders.paidAt), asc(orders.number), asc(orderItems.lineNo));
  return rows.map((r) => ({ ...r, unbatched: r.quantity - r.batched })).filter((r) => r.unbatched > 0);
}

// ── Domestic allocation ─────────────────────────────────────────────────────

/**
 * Recomputes allocated_domestic_fen for a supplier order's active lines with the engine (PRICING_ENGINE §7, D-09).
 * Unknown actuals leave the allocation null (never estimated): no domestic total, or proportional with a line cost missing.
 */
export async function reallocateSupplierOrder(tx: Executor, supplierOrderId: string): Promise<void> {
  const [so] = await tx.select().from(supplierOrders).where(eq(supplierOrders.id, supplierOrderId));
  if (!so) return;
  const lines = await tx
    .select()
    .from(purchasingBatchItems)
    .where(and(eq(purchasingBatchItems.supplierOrderId, supplierOrderId), ne(purchasingBatchItems.status, "cancelled")))
    .orderBy(asc(purchasingBatchItems.createdAt), asc(purchasingBatchItems.id));
  if (lines.length === 0) return;
  const method = so.domesticAllocationMethod as "proportional" | "equal";
  const costsKnown = lines.every((l) => l.actualUnitCostFen !== null);
  if (so.actualDomesticFreightFen === null || (method === "proportional" && !costsKnown)) {
    await tx.update(purchasingBatchItems).set({ allocatedDomesticFen: null }).where(inArray(purchasingBatchItems.id, lines.map((l) => l.id)));
    return;
  }
  const result = allocateDomesticFreight({
    totalDomesticFen: fen(so.actualDomesticFreightFen),
    method,
    lines: lines.map((l) => ({ key: l.id, unitCostFen: fen(l.actualUnitCostFen ?? 0), quantity: l.quantity })),
  });
  for (const a of result.allocations) {
    await tx.update(purchasingBatchItems).set({ allocatedDomesticFen: a.allocatedFen }).where(eq(purchasingBatchItems.id, a.key));
  }
}

// ── Add items ───────────────────────────────────────────────────────────────

async function supplierIdFor(tx: Executor, item: typeof orderItems.$inferSelect): Promise<string> {
  if (item.primarySourceId) {
    const [src] = await tx.select({ supplierId: productSources.supplierId }).from(productSources).where(eq(productSources.id, item.primarySourceId));
    if (src) return src.supplierId;
  }
  const [current] = await tx
    .select({ supplierId: productSources.supplierId })
    .from(productSources)
    .where(and(eq(productSources.tierId, item.tierId), eq(productSources.role, "primary"), eq(productSources.active, true)));
  if (current) return current.supplierId;
  throw new DomainError("CONFLICT", `${item.productName} has no primary supplier. Add a primary source to the product tier first.`);
}

async function findOrCreateSupplierOrder(tx: Executor, batchId: string, supplierId: string): Promise<SupplierOrder> {
  const [existing] = await tx
    .select()
    .from(supplierOrders)
    .where(and(eq(supplierOrders.batchId, batchId), eq(supplierOrders.supplierId, supplierId)))
    .orderBy(asc(supplierOrders.createdAt))
    .limit(1);
  if (existing) return existing;
  const [created] = await tx.insert(supplierOrders).values({ batchId, supplierId }).returning();
  return created!;
}

export async function addItemsToBatch(admin: AdminSession, raw: unknown): Promise<{ added: number }> {
  const input = parseInput(AddItemsToBatchInput, raw);
  const ids = input.items.map((i) => i.orderItemId);
  if (new Set(ids).size !== ids.length) throw new InputError("Please correct the highlighted fields.", { items: ["Each order item can be added once per request."] });

  return db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const batch = await lockBatch(tx, input.batchId);
    if (batch.status !== "open") throw new DomainError("ILLEGAL_TRANSITION", `Items can only be added to an open batch (this one is ${batch.status}).`);
    const touched = new Set<string>();
    const sorted = [...input.items.entries()].sort((a, b) => a[1].orderItemId.localeCompare(b[1].orderItemId));
    for (const [idx, line] of sorted) {
      const [item] = await tx.select().from(orderItems).where(eq(orderItems.id, line.orderItemId)).for("update");
      if (!item) throw new InputError("Please correct the highlighted fields.", { [`items.${idx}`]: ["Unknown order item."] });
      const [order] = await tx.select().from(orders).where(eq(orders.id, item.orderId));
      if (!order || order.status !== "paid") throw new InputError("Please correct the highlighted fields.", { [`items.${idx}`]: ["Only items of paid orders can be batched."] });
      if (item.fulfillmentStatus !== "queued") throw new InputError("Please correct the highlighted fields.", { [`items.${idx}`]: [`${item.productName} is not waiting for a batch.`] });
      const [batchedRow] = await tx
        .select({ batched: sql<number>`coalesce(sum(${purchasingBatchItems.quantity}), 0)::int` })
        .from(purchasingBatchItems)
        .where(and(eq(purchasingBatchItems.orderItemId, item.id), ne(purchasingBatchItems.status, "cancelled")));
      const batched = batchedRow?.batched ?? 0;
      const unbatched = item.quantity - batched;
      if (line.quantity > unbatched) {
        throw new InputError("Please correct the highlighted fields.", { [`items.${idx}`]: [`Only ${unbatched} unit(s) of ${item.productName} are not yet in a batch.`] });
      }
      const so = await findOrCreateSupplierOrder(tx, batch.id, await supplierIdFor(tx, item));
      if (so.status !== "pending") throw new DomainError("ILLEGAL_TRANSITION", "The supplier order for this item was already placed.");
      await tx.insert(purchasingBatchItems).values({ batchId: batch.id, supplierOrderId: so.id, orderItemId: item.id, quantity: line.quantity });
      touched.add(so.id);
      await recordOrderEvent(tx, {
        orderId: item.orderId,
        orderItemId: item.id,
        type: "note",
        message: `${item.productName} x ${line.quantity} added to purchasing batch ${batch.code}.`,
        customerVisible: false,
        actor: "admin",
        adminId: admin.adminId,
      });
    }
    for (const id of touched) await reallocateSupplierOrder(tx, id);
    await writeAudit(tx, admin, {
      action: "batch.items_added",
      entityType: "purchasing_batch",
      entityId: batch.id,
      after: { code: batch.code, items: input.items.map((i) => ({ orderItemId: i.orderItemId, quantity: i.quantity })) },
    });
    return { added: input.items.length };
  });
}

// ── Regroup / remove lines ──────────────────────────────────────────────────

export async function moveBatchItem(admin: AdminSession, raw: unknown): Promise<{ supplierOrderId: string }> {
  const input = parseInput(MoveBatchItemInput, raw);
  return db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const [found] = await tx.select({ batchId: purchasingBatchItems.batchId }).from(purchasingBatchItems).where(eq(purchasingBatchItems.id, input.batchItemId));
    if (!found) throw new DomainError("NOT_FOUND", "Batch line not found.");
    const batch = await lockBatch(tx, found.batchId);
    if (batch.status === "closed") throw new DomainError("ILLEGAL_TRANSITION", "A closed batch can't be regrouped.");
    const [line] = await tx.select().from(purchasingBatchItems).where(eq(purchasingBatchItems.id, input.batchItemId)).for("update");
    if (!line || line.status !== "queued") throw new DomainError("ILLEGAL_TRANSITION", "Only lines that have not been ordered yet can move to another supplier.");
    const [supplier] = await tx.select({ id: suppliers.id, name: suppliers.name, archivedAt: suppliers.archivedAt }).from(suppliers).where(eq(suppliers.id, input.supplierId));
    if (!supplier || supplier.archivedAt) throw new InputError("Please correct the highlighted fields.", { supplierId: ["Choose an active supplier."] });
    const target = await findOrCreateSupplierOrder(tx, batch.id, supplier.id);
    if (target.status !== "pending") throw new DomainError("ILLEGAL_TRANSITION", "That supplier order was already placed.");
    const sourceId = line.supplierOrderId;
    if (sourceId === target.id) return { supplierOrderId: target.id };
    await tx.update(purchasingBatchItems).set({ supplierOrderId: target.id, allocatedDomesticFen: null }).where(eq(purchasingBatchItems.id, line.id));
    await reallocateSupplierOrder(tx, target.id);
    if (sourceId) await dropIfEmpty(tx, sourceId);
    await writeAudit(tx, admin, {
      action: "batch.item_moved",
      entityType: "purchasing_batch_item",
      entityId: line.id,
      before: { supplierOrderId: sourceId },
      after: { supplierOrderId: target.id, supplierId: supplier.id },
    });
    return { supplierOrderId: target.id };
  });
}

async function dropIfEmpty(tx: Executor, supplierOrderId: string): Promise<void> {
  const [still] = await tx.select({ id: purchasingBatchItems.id }).from(purchasingBatchItems).where(eq(purchasingBatchItems.supplierOrderId, supplierOrderId)).limit(1);
  if (still) {
    await reallocateSupplierOrder(tx, supplierOrderId);
    return;
  }
  const [so] = await tx.select({ status: supplierOrders.status }).from(supplierOrders).where(eq(supplierOrders.id, supplierOrderId));
  if (so?.status === "pending") await tx.delete(supplierOrders).where(eq(supplierOrders.id, supplierOrderId));
}

export async function removeBatchItem(admin: AdminSession, raw: unknown): Promise<void> {
  const input = parseInput(RemoveBatchItemInput, raw);
  await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const [found] = await tx.select({ batchId: purchasingBatchItems.batchId }).from(purchasingBatchItems).where(eq(purchasingBatchItems.id, input.batchItemId));
    if (!found) throw new DomainError("NOT_FOUND", "Batch line not found.");
    const batch = await lockBatch(tx, found.batchId);
    const [line] = await tx.select().from(purchasingBatchItems).where(eq(purchasingBatchItems.id, input.batchItemId)).for("update");
    if (!line || line.status !== "queued") throw new DomainError("ILLEGAL_TRANSITION", "Only lines that have not been ordered yet can be removed from a batch.");
    if (batch.status === "closed") throw new DomainError("ILLEGAL_TRANSITION", "A closed batch can't be changed.");
    const sourceId = line.supplierOrderId;
    await tx.update(purchasingBatchItems).set({ status: "cancelled", supplierOrderId: null, allocatedDomesticFen: null }).where(eq(purchasingBatchItems.id, line.id));
    if (sourceId) await dropIfEmpty(tx, sourceId);
    await writeAudit(tx, admin, { action: "batch.item_removed", entityType: "purchasing_batch_item", entityId: line.id, before: { batchId: batch.id, supplierOrderId: sourceId, quantity: line.quantity } });
  });
}

/** Cancelling an order item (or order) takes its not-yet-ordered batch lines out of the batch. Ordered lines keep their cost. */
export async function cancelQueuedBatchLines(tx: Executor, orderItemIds: readonly string[]): Promise<void> {
  if (orderItemIds.length === 0) return;
  const lines = await tx
    .select()
    .from(purchasingBatchItems)
    .where(and(inArray(purchasingBatchItems.orderItemId, [...orderItemIds]), eq(purchasingBatchItems.status, "queued")));
  for (const line of lines) {
    await tx.update(purchasingBatchItems).set({ status: "cancelled", supplierOrderId: null, allocatedDomesticFen: null }).where(eq(purchasingBatchItems.id, line.id));
    if (line.supplierOrderId) await dropIfEmpty(tx, line.supplierOrderId);
  }
}

// ── Supplier order update ───────────────────────────────────────────────────

const SO_ORDER: Record<SupplierOrderStatus, number> = { pending: 0, ordered: 1, shipped_domestic: 2, received: 3 };
const SO_STEPS: SupplierOrderStatus[] = ["pending", "ordered", "shipped_domestic", "received"];

async function createUnits(tx: Executor, lines: (typeof purchasingBatchItems.$inferSelect)[]): Promise<void> {
  for (const line of lines) {
    const existing = await tx.select({ n: warehouseItems.unitIndex }).from(warehouseItems).where(eq(warehouseItems.orderItemId, line.orderItemId)).orderBy(desc(warehouseItems.unitIndex)).limit(1);
    let next = (existing[0]?.n ?? 0) + 1;
    const rows = Array.from({ length: line.quantity }, () => ({ orderItemId: line.orderItemId, unitIndex: next++, purchasingBatchItemId: line.id }));
    await tx.insert(warehouseItems).values(rows);
  }
}

export async function updateSupplierOrder(admin: AdminSession, raw: unknown): Promise<{ status: SupplierOrderStatus }> {
  const input = parseInput(SupplierOrderUpdateInput, raw);
  const result = await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const [found] = await tx.select({ batchId: supplierOrders.batchId }).from(supplierOrders).where(eq(supplierOrders.id, input.id));
    if (!found) throw new DomainError("NOT_FOUND", "Supplier order not found.");
    const batch = await lockBatch(tx, found.batchId);
    if (batch.status === "closed") throw new DomainError("ILLEGAL_TRANSITION", `Batch ${batch.code} is closed: its supplier orders and costs are final.`);
    const [so] = await tx.select().from(supplierOrders).where(eq(supplierOrders.id, input.id)).for("update");
    if (!so) throw new DomainError("NOT_FOUND", "Supplier order not found.");
    const lines = await tx
      .select()
      .from(purchasingBatchItems)
      .where(and(eq(purchasingBatchItems.supplierOrderId, so.id), ne(purchasingBatchItems.status, "cancelled")))
      .orderBy(asc(purchasingBatchItems.createdAt), asc(purchasingBatchItems.id))
      .for("update");

    const fromStatus = so.status as SupplierOrderStatus;
    const toStatus = input.status;
    if (SO_ORDER[toStatus] < SO_ORDER[fromStatus]) throw new DomainError("ILLEGAL_TRANSITION", `A supplier order can't go back from ${fromStatus.replace(/_/g, " ")} to ${toStatus.replace(/_/g, " ")}.`);
    if (toStatus !== fromStatus) {
      if (batch.status !== "purchasing" && batch.status !== "purchased") {
        throw new DomainError("ILLEGAL_TRANSITION", `Start purchasing on batch ${batch.code} before placing supplier orders (the batch is ${batch.status}).`);
      }
      if (lines.length === 0) throw new DomainError("ILLEGAL_TRANSITION", "This supplier order has no items.");
    }

    const lineIds = new Set(lines.map((l) => l.id));
    for (const [idx, c] of input.itemCosts.entries()) {
      if (!lineIds.has(c.batchItemId)) throw new InputError("Please correct the highlighted fields.", { [`itemCosts.${idx}`]: ["That line is not part of this supplier order."] });
    }
    const costByLine = new Map(input.itemCosts.map((c) => [c.batchItemId, c.actualUnitCostCny === null ? null : cnyTextToFen(c.actualUnitCostCny)]));

    const now = new Date();
    await tx
      .update(supplierOrders)
      .set({
        platformOrderRef: input.platformOrderRef ?? null,
        actualGoodsFen: input.actualGoodsCny === null ? null : cnyTextToFen(input.actualGoodsCny),
        actualDomesticFreightFen: input.actualDomesticFreightCny === null ? null : cnyTextToFen(input.actualDomesticFreightCny),
        domesticAllocationMethod: input.allocationMethod,
        notes: input.notes ?? null,
        status: toStatus,
        orderedAt: fromStatus === "pending" && toStatus !== "pending" ? now : so.orderedAt,
        updatedAt: now,
      })
      .where(eq(supplierOrders.id, so.id));
    for (const [lineId, cost] of costByLine) {
      await tx.update(purchasingBatchItems).set({ actualUnitCostFen: cost }).where(eq(purchasingBatchItems.id, lineId));
    }

    // Status effects, one step at a time (pending -> ordered -> shipped_domestic -> received).
    const affectedItems = new Set<string>();
    for (let i = SO_ORDER[fromStatus] + 1; i <= SO_ORDER[toStatus]; i++) {
      const step = SO_STEPS[i]!;
      if (step === "ordered") {
        await tx.update(purchasingBatchItems).set({ status: "ordered" }).where(and(eq(purchasingBatchItems.supplierOrderId, so.id), eq(purchasingBatchItems.status, "queued")));
        await createUnits(tx, lines.filter((l) => l.status === "queued"));
        for (const l of lines) affectedItems.add(l.orderItemId);
      } else if (step === "shipped_domestic") {
        await tx.update(purchasingBatchItems).set({ status: "seller_processing" }).where(and(eq(purchasingBatchItems.supplierOrderId, so.id), eq(purchasingBatchItems.status, "ordered")));
        for (const l of lines) affectedItems.add(l.orderItemId);
      }
    }
    await reallocateSupplierOrder(tx, so.id);

    let progress: OrderProgress[] = [];
    if (affectedItems.size > 0) {
      const orderIds = (await tx.select({ orderId: orderItems.orderId }).from(orderItems).where(inArray(orderItems.id, [...affectedItems]))).map((r) => r.orderId);
      progress = await syncOrders(tx, admin, orderIds, affectedItems);
      await recordChangedProgress(tx, admin, progress);
    }
    await writeAudit(tx, admin, {
      action: "supplier_order.updated",
      entityType: "supplier_order",
      entityId: so.id,
      before: { status: fromStatus, platformOrderRef: so.platformOrderRef, actualGoodsFen: so.actualGoodsFen, actualDomesticFreightFen: so.actualDomesticFreightFen, method: so.domesticAllocationMethod },
      after: {
        status: toStatus,
        platformOrderRef: input.platformOrderRef ?? null,
        actualGoodsFen: input.actualGoodsCny === null ? null : cnyTextToFen(input.actualGoodsCny),
        actualDomesticFreightFen: input.actualDomesticFreightCny === null ? null : cnyTextToFen(input.actualDomesticFreightCny),
        method: input.allocationMethod,
        itemCosts: [...costByLine].map(([batchItemId, actualUnitCostFen]) => ({ batchItemId, actualUnitCostFen })),
      },
    });
    return { status: toStatus, progress };
  });
  await sendProgressEmails(result.progress);
  return { status: result.status };
}

// ── Batch update / transitions ──────────────────────────────────────────────

export async function updateBatch(admin: AdminSession, raw: unknown): Promise<void> {
  const input = parseInput(BatchUpdateInput, raw);
  await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const batch = await lockBatch(tx, input.id);
    await tx
      .update(purchasingBatches)
      .set({ actualCnyToCadRate: input.actualCnyToCadRate === null ? null : rate(input.actualCnyToCadRate), notes: input.notes ?? null, updatedAt: new Date() })
      .where(eq(purchasingBatches.id, batch.id));
    await writeAudit(tx, admin, {
      action: "batch.updated",
      entityType: "purchasing_batch",
      entityId: batch.id,
      before: batchPick(batch),
      after: { actualCnyToCadRate: input.actualCnyToCadRate, notes: input.notes ?? null },
    });
  });
}

const BATCH_FLOW: Record<BatchStatus, readonly BatchStatus[]> = {
  open: ["purchasing"],
  purchasing: ["purchased", "open"],
  purchased: ["closed"],
  closed: [],
};

export async function transitionBatch(admin: AdminSession, raw: unknown): Promise<{ status: BatchStatus }> {
  const input = parseInput(BatchTransitionInput, raw);
  return db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const batch = await lockBatch(tx, input.id);
    const from = batch.status as BatchStatus;
    if (!BATCH_FLOW[from].includes(input.to)) throw new DomainError("ILLEGAL_TRANSITION", `A batch can't go from ${from} to ${input.to}.`);
    const sos = await tx.select().from(supplierOrders).where(eq(supplierOrders.batchId, batch.id));
    const active = await tx
      .select({ supplierOrderId: purchasingBatchItems.supplierOrderId })
      .from(purchasingBatchItems)
      .where(and(eq(purchasingBatchItems.batchId, batch.id), ne(purchasingBatchItems.status, "cancelled")));
    if (input.to === "purchasing" && active.length === 0) throw new DomainError("ILLEGAL_TRANSITION", "Add at least one item before starting purchasing.");
    if (input.to === "open" && sos.some((s) => s.status !== "pending")) throw new DomainError("ILLEGAL_TRANSITION", "Orders were already placed with suppliers, so the batch can't go back to open.");
    if (input.to === "purchased") {
      const withItems = new Set(active.map((a) => a.supplierOrderId));
      if (sos.some((s) => withItems.has(s.id) && s.status === "pending")) throw new DomainError("ILLEGAL_TRANSITION", "Every supplier order must be placed before the batch is marked purchased.");
    }
    const now = new Date();
    await tx
      .update(purchasingBatches)
      .set({ status: input.to, updatedAt: now, ...(input.to === "purchased" ? { purchasedAt: now } : {}), ...(input.to === "closed" ? { closedAt: now } : {}) })
      .where(eq(purchasingBatches.id, batch.id));
    await writeAudit(tx, admin, { action: "batch.transitioned", entityType: "purchasing_batch", entityId: batch.id, before: { status: from }, after: { status: input.to } });
    return { status: input.to };
  });
}

// ── Read side ───────────────────────────────────────────────────────────────

const AGE_DAYS = sql<number>`floor(extract(epoch from (now() - ${purchasingBatches.openedAt})) / 86400)::int`;

export async function listBatches() {
  const rows = await db
    .select({
      id: purchasingBatches.id,
      code: purchasingBatches.code,
      status: purchasingBatches.status,
      openedAt: purchasingBatches.openedAt,
      closedAt: purchasingBatches.closedAt,
      actualCnyToCadRate: purchasingBatches.actualCnyToCadRate,
      ageDays: AGE_DAYS,
      itemCount: sql<number>`(select count(*)::int from purchasing_batch_items i where i.batch_id = "purchasing_batches"."id" and i.status <> 'cancelled')`,
      supplierOrderCount: sql<number>`(select count(*)::int from supplier_orders s where s.batch_id = "purchasing_batches"."id")`,
      expectedAcquisitionCents: sql<number>`coalesce((select sum(i.quantity * oi.est_unit_acquisition_cents) from purchasing_batch_items i join order_items oi on oi.id = i.order_item_id where i.batch_id = "purchasing_batches"."id" and i.status <> 'cancelled'), 0)::bigint`,
    })
    .from(purchasingBatches)
    .orderBy(desc(purchasingBatches.openedAt));
  return rows.map((r) => ({ ...r, expectedAcquisitionCents: Number(r.expectedAcquisitionCents) }));
}

/** Cadence label for an unfinished batch: how old it is against the 7-14 day buying rhythm. */
export function cadenceNote(status: string, ageDays: number): "early" | "on_cadence" | "overdue" | null {
  if (status === "closed" || status === "purchased") return null;
  if (ageDays < BATCH_CADENCE_DAYS.min) return "early";
  return ageDays <= BATCH_CADENCE_DAYS.max ? "on_cadence" : "overdue";
}

export async function getBatch(id: string) {
  const [batch] = await db.select({ b: purchasingBatches, ageDays: AGE_DAYS }).from(purchasingBatches).where(eq(purchasingBatches.id, id));
  if (!batch) return null;
  const sos = await db
    .select({ so: supplierOrders, supplierName: suppliers.name })
    .from(supplierOrders)
    .innerJoin(suppliers, eq(suppliers.id, supplierOrders.supplierId))
    .where(eq(supplierOrders.batchId, id))
    .orderBy(asc(suppliers.name), asc(supplierOrders.createdAt));
  const lines = await db
    .select({
      line: purchasingBatchItems,
      orderNumber: orders.number,
      productName: orderItems.productName,
      tierDisplayName: orderItems.tierDisplayName,
      size: orderItems.size,
      colour: orderItems.colour,
      itemQuantity: orderItems.quantity,
      estUnitCostFen: orderItems.estUnitCostFen,
      estUnitDomesticFen: orderItems.estUnitDomesticFen,
      estUnitAcquisitionCents: orderItems.estUnitAcquisitionCents,
      itemStatus: orderItems.fulfillmentStatus,
    })
    .from(purchasingBatchItems)
    .innerJoin(orderItems, eq(orderItems.id, purchasingBatchItems.orderItemId))
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(and(eq(purchasingBatchItems.batchId, id), ne(purchasingBatchItems.status, "cancelled")))
    .orderBy(asc(orders.number), asc(orderItems.lineNo), asc(purchasingBatchItems.createdAt));

  const rateText = batch.b.actualCnyToCadRate;
  const priced = lines.map((l) => {
    const expectedCents = (l.estUnitAcquisitionCents ?? 0) * l.line.quantity;
    // The engine computes the per-line actual acquisition (half-up per line, D-P13) and lists what is missing.
    const actual = actualProfit({
      revenueCents: cents(0),
      purchasingLines: [
        {
          key: l.line.id,
          quantity: l.line.quantity,
          actualUnitCostFen: l.line.actualUnitCostFen === null ? null : fen(l.line.actualUnitCostFen),
          allocatedDomesticFen: l.line.allocatedDomesticFen === null ? null : fen(l.line.allocatedDomesticFen),
          batchCnyToCadRate: rateText === null ? null : rate(rateText),
        },
      ],
      haulAllocations: [],
      orderOtherDirectCostsCents: cents(0),
    });
    return { ...l, expectedCents, actualCents: actual.incomplete ? null : (actual.acquisitionCents as number), missing: actual.missing };
  });
  const expectedTotal = priced.reduce((s, l) => s + l.expectedCents, 0);
  const complete = priced.length > 0 && priced.every((l) => l.actualCents !== null);
  const actualTotal = priced.reduce((s, l) => s + (l.actualCents ?? 0), 0);
  const suppliersAll = await db.select({ id: suppliers.id, name: suppliers.name }).from(suppliers).where(sql`${suppliers.archivedAt} is null`).orderBy(asc(suppliers.name));
  return {
    batch: batch.b,
    ageDays: batch.ageDays,
    supplierOrders: sos.map((s) => ({
      ...s,
      lines: priced.filter((l) => l.line.supplierOrderId === s.so.id),
    })),
    expectedTotalCents: expectedTotal,
    actualTotalCents: complete ? actualTotal : null,
    actualPartialCents: actualTotal,
    complete,
    suppliers: suppliersAll,
  };
}
export type AdminBatch = NonNullable<Awaited<ReturnType<typeof getBatch>>>;
