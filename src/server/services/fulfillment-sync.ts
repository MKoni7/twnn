import "server-only";
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import type { AdminSession } from "@/contracts/admin";
import type { ItemFulfillmentStatus, OrderStatus } from "@/contracts/enums";
import { DomainError } from "@/contracts/results";
import { db, schema } from "@/db/client";
import { ACTIVE_ITEM_STATUSES, ITEM_RANK, ITEM_STATUS_LABEL, ITEM_TRANSITIONS, assertItemTransition, customerStatusView } from "@/domain/orders/status-machine";
import { sendOrderEmail } from "./order-email";
import { recordOrderEvent } from "./order-log";
import type { Executor } from "./pricing";

// Item-level fulfillment propagation (ORDER_LIFECYCLE §3, §5–7). Batches, the warehouse and hauls change units and
// batch items; this module derives each order item's status from them and moves the item forward through
// assertItemTransition, writing one item_status_change event per step in the caller's transaction. A batch never
// decides an item's haul and vice versa: the status is derived from units (physical state) and batch items (buying).
//
// Customer-visible progress events carry customerStatusView's label and progress lines ("2 of 3 items have
// arrived at the China warehouse."); emails are sent by the caller after commit via sendProgressEmails.

type ActiveStatus = (typeof ACTIVE_ITEM_STATUSES)[number];

const isActive = (s: string): s is ActiveStatus => s in ITEM_RANK;
const rank = (s: ItemFulfillmentStatus): number => (isActive(s) ? ITEM_RANK[s] : -1);

const LANDED_EXCLUDED = new Set(["awaiting_arrival", "returned"]);
const HAUL_SHIPPED = new Set(["shipped", "in_transit", "arrived", "closed"]);
const HAUL_ARRIVED = new Set(["arrived", "closed"]);

type BatchLine = { quantity: number; status: string };
type Unit = { status: string; haulStatus: string | null };

/** Highest fulfillment level the item's batch lines and units justify. Pure; exported for tests. */
export function deriveItemLevel(quantity: number, batchLines: readonly BatchLine[], units: readonly Unit[]): ItemFulfillmentStatus {
  let level: ItemFulfillmentStatus = "queued";
  const covered = batchLines.reduce((s, b) => s + b.quantity, 0);
  if (batchLines.length > 0 && covered === quantity && batchLines.every((b) => b.status !== "queued")) {
    level = batchLines.every((b) => b.status === "seller_processing" || b.status === "received") ? "seller_processing" : "purchased";
  }
  if (units.length === quantity && quantity > 0 && units.every((u) => !LANDED_EXCLUDED.has(u.status))) {
    level = "at_warehouse";
    if (units.every((u) => u.status === "ready" || u.status === "in_haul" || u.status === "shipped")) level = "awaiting_consolidation";
    if (units.every((u) => u.status === "shipped" && u.haulStatus !== null && HAUL_SHIPPED.has(u.haulStatus))) level = "in_transit";
    if (units.every((u) => u.status === "shipped" && u.haulStatus !== null && HAUL_ARRIVED.has(u.haulStatus))) level = "arrived";
  }
  return level;
}

/** Forward moves, plus awaiting_consolidation -> at_warehouse (a QC issue found after consolidation). */
function shouldApply(current: ItemFulfillmentStatus, target: ItemFulfillmentStatus): boolean {
  if (current === target || !isActive(current)) return false;
  if (current === "awaiting_consolidation" && target === "at_warehouse") return true;
  return rank(target) > rank(current);
}

function stepTo(current: ItemFulfillmentStatus, target: ItemFulfillmentStatus): ItemFulfillmentStatus {
  if (ITEM_TRANSITIONS[current].includes(target)) return target;
  const next = ACTIVE_ITEM_STATUSES[rank(current) + 1];
  if (!next) throw new DomainError("ILLEGAL_TRANSITION", `Cannot move an item from ${current} to ${target}.`);
  return next;
}

export type ProgressMail = "purchased" | "at_warehouse";

export type OrderProgress = {
  orderId: string;
  number: number;
  orderStatus: OrderStatus;
  before: ItemFulfillmentStatus[];
  after: ItemFulfillmentStatus[];
  /** True when the customer's label or progress lines differ from before. */
  viewChanged: boolean;
  /** Milestones that warrant the default `status_update` email (EMAIL.md). */
  mails: ProgressMail[];
};

const activeOf = (statuses: readonly ItemFulfillmentStatus[]): ActiveStatus[] => statuses.filter(isActive);

/** Customer-facing sentence for the current progress ("2 of 3 items have arrived at the China warehouse."). */
export function progressText(orderStatus: OrderStatus, statuses: readonly ItemFulfillmentStatus[]): string {
  const view = customerStatusView(orderStatus, statuses);
  return view.progressLines.length > 0 ? view.progressLines.join(" ") : `Your order is now: ${view.displayLabel}.`;
}

/**
 * Re-derives every active item of the given orders and applies forward moves. Orders are locked in id order; an order
 * that is not paid/ready is left alone. `onlyItemIds` narrows the scope inside an order (others keep their status).
 */
export async function syncOrders(tx: Executor, admin: AdminSession, orderIds: readonly string[], onlyItemIds?: ReadonlySet<string>): Promise<OrderProgress[]> {
  const out: OrderProgress[] = [];
  for (const orderId of [...new Set(orderIds)].sort()) {
    const [order] = await tx.select().from(schema.orders).where(eq(schema.orders.id, orderId)).for("update");
    if (!order) continue;
    const items = await tx.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, orderId)).orderBy(asc(schema.orderItems.lineNo));
    const before = items.map((i) => i.fulfillmentStatus as ItemFulfillmentStatus);
    const status = order.status as OrderStatus;
    const after = [...before];

    if ((status === "paid" || status === "ready") && items.length > 0) {
      const ids = items.map((i) => i.id);
      const batchRows = await tx
        .select({ orderItemId: schema.purchasingBatchItems.orderItemId, quantity: schema.purchasingBatchItems.quantity, status: schema.purchasingBatchItems.status })
        .from(schema.purchasingBatchItems)
        .where(and(inArray(schema.purchasingBatchItems.orderItemId, ids), ne(schema.purchasingBatchItems.status, "cancelled")));
      const unitRows = await tx
        .select({ orderItemId: schema.warehouseItems.orderItemId, status: schema.warehouseItems.status, haulStatus: schema.hauls.status })
        .from(schema.warehouseItems)
        .leftJoin(schema.haulItems, eq(schema.haulItems.warehouseItemId, schema.warehouseItems.id))
        .leftJoin(schema.hauls, eq(schema.hauls.id, schema.haulItems.haulId))
        .where(inArray(schema.warehouseItems.orderItemId, ids));

      for (const [idx, item] of items.entries()) {
        if (onlyItemIds && !onlyItemIds.has(item.id)) continue;
        const current = item.fulfillmentStatus as ItemFulfillmentStatus;
        if (!isActive(current)) continue;
        const target = deriveItemLevel(
          item.quantity,
          batchRows.filter((b) => b.orderItemId === item.id),
          unitRows.filter((u) => u.orderItemId === item.id),
        );
        let at: ItemFulfillmentStatus = current;
        while (shouldApply(at, target)) {
          const next = stepTo(at, target);
          assertItemTransition(at, next);
          const now = new Date();
          await tx.update(schema.orderItems).set({ fulfillmentStatus: next, fulfillmentUpdatedAt: now, updatedAt: now }).where(eq(schema.orderItems.id, item.id));
          await recordOrderEvent(tx, {
            orderId,
            orderItemId: item.id,
            type: "item_status_change",
            fromStatus: at,
            toStatus: next,
            message: `${item.productName}: ${ITEM_STATUS_LABEL[next]}.`,
            customerVisible: false,
            actor: "admin",
            adminId: admin.adminId,
          });
          at = next;
        }
        after[idx] = at;
      }
    }

    const viewBefore = customerStatusView(status, before);
    const viewAfter = customerStatusView(status, after);
    const rb = activeOf(before).map((s) => ITEM_RANK[s]);
    const ra = activeOf(after).map((s) => ITEM_RANK[s]);
    const mails: ProgressMail[] = [];
    if (rb.length > 0 && ra.length > 0) {
      if (Math.max(...rb) < ITEM_RANK.purchased && Math.max(...ra) >= ITEM_RANK.purchased) mails.push("purchased");
      if (Math.min(...rb) < ITEM_RANK.at_warehouse && Math.min(...ra) >= ITEM_RANK.at_warehouse) mails.push("at_warehouse");
    }
    out.push({
      orderId,
      number: order.number,
      orderStatus: status,
      before,
      after,
      viewChanged: JSON.stringify(viewBefore) !== JSON.stringify(viewAfter),
      mails,
    });
  }
  return out;
}

/** Customer-visible timeline entry for the current progress. `lead` prefixes the sentence (e.g. a haul shipped notice). */
export async function recordProgressEvent(tx: Executor, admin: AdminSession, p: OrderProgress, lead?: string, data?: unknown): Promise<void> {
  const text = progressText(p.orderStatus, p.after);
  await recordOrderEvent(tx, {
    orderId: p.orderId,
    type: "item_status_change",
    message: lead ? `${lead} ${text}` : text,
    customerVisible: true,
    actor: "admin",
    adminId: admin.adminId,
    data,
  });
}

/** Writes the visible progress event for every order whose customer view changed (purchasing and warehouse flows). */
export async function recordChangedProgress(tx: Executor, admin: AdminSession, progress: readonly OrderProgress[]): Promise<void> {
  for (const p of progress) if (p.viewChanged) await recordProgressEvent(tx, admin, p);
}

const MAIL_COPY: Record<ProgressMail, { heading: string; message: (progress: string) => string }> = {
  purchased: { heading: "Your items have been purchased", message: (p) => `We have placed your order with the seller. ${p}` },
  at_warehouse: { heading: "Your items are at our China warehouse", message: (p) => `${p} We will ship them in the next international consolidation.` },
};

/** Default `status_update` emails (EMAIL.md) for milestones reached; call after the transaction commits. */
export async function sendProgressEmails(progress: readonly OrderProgress[]): Promise<void> {
  for (const p of progress) {
    for (const kind of p.mails) {
      const copy = MAIL_COPY[kind];
      await sendOrderEmail({ orderId: p.orderId, template: "status_update", keyPart: kind, heading: copy.heading, message: copy.message(progressText(p.orderStatus, p.after)) });
    }
  }
}

/** Email payload for a haul shipped notice, rebuilt from current data (also used when retrying a failed email). */
export async function haulShippedPayload(orderId: string, haulId: string) {
  const [haul] = await db.select().from(schema.hauls).where(eq(schema.hauls.id, haulId));
  const [order] = await db.select({ status: schema.orders.status }).from(schema.orders).where(eq(schema.orders.id, orderId));
  if (!haul || !order) throw new DomainError("NOT_FOUND", "Haul or order not found.");
  const items = await db.select({ status: schema.orderItems.fulfillmentStatus }).from(schema.orderItems).where(eq(schema.orderItems.orderId, orderId));
  return {
    trackingNumber: haul.trackingNumber,
    carrierTrackingUrl: haul.carrierTrackingUrl,
    progress: progressText(order.status as OrderStatus, items.map((i) => i.status as ItemFulfillmentStatus)),
  };
}

/** Heading/message of the fulfillment `status_update` emails, rebuilt from current data for a retry. Null for other key parts. */
export async function statusUpdatePayload(orderId: string, keyPart: string): Promise<{ heading: string; message: string } | null> {
  const [order] = await db.select({ status: schema.orders.status }).from(schema.orders).where(eq(schema.orders.id, orderId));
  if (!order) return null;
  const items = await db.select({ status: schema.orderItems.fulfillmentStatus }).from(schema.orderItems).where(eq(schema.orderItems.orderId, orderId));
  const text = progressText(order.status as OrderStatus, items.map((i) => i.status as ItemFulfillmentStatus));
  if (keyPart === "purchased" || keyPart === "at_warehouse") return { heading: MAIL_COPY[keyPart].heading, message: MAIL_COPY[keyPart].message(text) };
  if (keyPart.startsWith("haul-arrived-")) return { heading: "Your parcel has arrived", message: text };
  return null;
}
