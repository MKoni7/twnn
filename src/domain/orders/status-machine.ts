import type { ItemFulfillmentStatus, OrderStatus } from "@/contracts/enums";
import { ITEM_FULFILLMENT_STATUS } from "@/contracts/enums";
import { DomainError } from "@/contracts/results";

// Order and item status machine (docs/ORDER_LIFECYCLE.md, D-05). Pure: services in
// src/server/services call `assertOrderTransition` / `assertItemTransition` inside the
// transaction that writes order_events and audit_logs. Guards that need data (payments
// total, revision, expiry, item states) are evaluated by the service and passed in.

export type OrderAction =
  | "confirm_quote"
  | "revise_quote"
  | "accept_quote"
  | "expire_quote"
  | "reissue_quote"
  | "record_payment"
  | "mark_ready"
  | "complete"
  | "cancel";

/** from → action → to. Anything not listed is illegal. */
export const ORDER_TRANSITIONS: Readonly<Record<OrderStatus, Partial<Record<OrderAction, OrderStatus>>>> = {
  request_submitted: { confirm_quote: "quote_confirmed", cancel: "cancelled" },
  quote_confirmed: {
    revise_quote: "quote_confirmed",
    accept_quote: "awaiting_payment",
    expire_quote: "quote_expired",
    cancel: "cancelled",
  },
  awaiting_payment: { revise_quote: "quote_confirmed", record_payment: "paid", cancel: "cancelled" },
  quote_expired: { reissue_quote: "quote_confirmed", cancel: "cancelled" },
  paid: { mark_ready: "ready", cancel: "cancelled" },
  ready: { complete: "completed", cancel: "cancelled" },
  completed: {},
  cancelled: {},
};

export function nextOrderStatus(from: OrderStatus, action: OrderAction): OrderStatus | null {
  return ORDER_TRANSITIONS[from][action] ?? null;
}

export function assertOrderTransition(from: OrderStatus, action: OrderAction): OrderStatus {
  const to = nextOrderStatus(from, action);
  if (!to) throw new DomainError("ILLEGAL_TRANSITION", `Cannot ${action.replace(/_/g, " ")} an order that is ${from}.`);
  return to;
}

/** Statuses in which order_items pricing snapshots may still be rewritten (DATABASE.md snapshot rule 1). */
export const SNAPSHOT_EDITABLE_STATUSES: readonly OrderStatus[] = ["request_submitted", "quote_confirmed", "awaiting_payment", "quote_expired"];

export const ORDER_STATUS_LABEL: Readonly<Record<OrderStatus, string>> = {
  request_submitted: "Request Submitted",
  quote_confirmed: "Quote Confirmed",
  awaiting_payment: "Awaiting Payment",
  paid: "Paid",
  ready: "Ready for Pickup / Delivery",
  completed: "Completed",
  cancelled: "Cancelled",
  quote_expired: "Quote Expired",
};

// ── Items ───────────────────────────────────────────────────────────────────

export const ACTIVE_ITEM_STATUSES = ITEM_FULFILLMENT_STATUS.values.filter(
  (s): s is Exclude<ItemFulfillmentStatus, "cancelled" | "refunded"> => s !== "cancelled" && s !== "refunded",
);
type ActiveItemStatus = (typeof ACTIVE_ITEM_STATUSES)[number];

/** Progression rank; enum declaration order is the progression order. */
export const ITEM_RANK: Readonly<Record<ActiveItemStatus, number>> = Object.fromEntries(
  ACTIVE_ITEM_STATUSES.map((s, i) => [s, i]),
) as Record<ActiveItemStatus, number>;

/**
 * Forward moves plus the two corrections the warehouse needs (a QC issue found after
 * consolidation, a unit pulled from a haul before it ships). Any active item can be
 * cancelled; only a cancelled item can be marked refunded (with a refund adjustment).
 */
export const ITEM_TRANSITIONS: Readonly<Record<ItemFulfillmentStatus, readonly ItemFulfillmentStatus[]>> = {
  pending: ["queued", "cancelled"],
  queued: ["purchased", "cancelled"],
  purchased: ["seller_processing", "at_warehouse", "cancelled"],
  seller_processing: ["at_warehouse", "cancelled"],
  at_warehouse: ["awaiting_consolidation", "cancelled"],
  awaiting_consolidation: ["at_warehouse", "in_transit", "cancelled"],
  in_transit: ["arrived", "cancelled"],
  arrived: ["cancelled"],
  cancelled: ["refunded"],
  refunded: [],
};

export function assertItemTransition(from: ItemFulfillmentStatus, to: ItemFulfillmentStatus): void {
  if (!ITEM_TRANSITIONS[from].includes(to)) {
    throw new DomainError("ILLEGAL_TRANSITION", `Cannot move an item from ${from} to ${to}.`);
  }
}

export const ITEM_STATUS_LABEL: Readonly<Record<ItemFulfillmentStatus, string>> = {
  pending: "Awaiting payment",
  queued: "Paid — awaiting purchasing batch",
  purchased: "Purchased",
  seller_processing: "Seller Processing",
  at_warehouse: "China Warehouse",
  awaiting_consolidation: "Waiting for Consolidation",
  in_transit: "International Transit",
  arrived: "Arrived",
  cancelled: "Cancelled",
  refunded: "Refunded",
};

/** Lines shown when some (not all) active items have reached a stage. */
const PROGRESS_PHRASES: readonly [ActiveItemStatus, string][] = [
  ["purchased", "have been purchased"],
  ["at_warehouse", "have arrived at the China warehouse"],
  ["in_transit", "are in international transit"],
  ["arrived", "have arrived"],
];

export type CustomerStatusView = { displayLabel: string; progressLines: string[] };

/**
 * ORDER_LIFECYCLE §4: while `paid`, show the least-advanced active item's label plus one
 * progress line per stage that some but not all active items have reached. Counts are
 * order lines; an item counts as reaching a stage when its status rank ≥ the stage.
 */
export function customerStatusView(orderStatus: OrderStatus, itemStatuses: readonly ItemFulfillmentStatus[]): CustomerStatusView {
  if (orderStatus !== "paid") return { displayLabel: ORDER_STATUS_LABEL[orderStatus], progressLines: [] };
  const active = itemStatuses.filter((s): s is ActiveItemStatus => s in ITEM_RANK);
  if (active.length === 0) return { displayLabel: ORDER_STATUS_LABEL.paid, progressLines: [] };

  const least = active.reduce((a, b) => (ITEM_RANK[b] < ITEM_RANK[a] ? b : a));
  const total = active.length;
  const progressLines = PROGRESS_PHRASES.flatMap(([stage, phrase]) => {
    const reached = active.filter((s) => ITEM_RANK[s] >= ITEM_RANK[stage]).length;
    if (reached === 0 || reached === total) return [];
    return [`${reached} of ${total} items ${phrase}.`];
  });
  return { displayLabel: ITEM_STATUS_LABEL[least], progressLines };
}

/** `ready` requires every active item to be `arrived` (ORDER_LIFECYCLE §2 guard). */
export function allActiveItemsArrived(itemStatuses: readonly ItemFulfillmentStatus[]): boolean {
  const active = itemStatuses.filter((s) => s !== "cancelled" && s !== "refunded");
  return active.length > 0 && active.every((s) => s === "arrived");
}
