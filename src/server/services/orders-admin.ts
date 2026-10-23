import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import type { AdminSession } from "@/contracts/admin";
import type { ItemFulfillmentStatus, OrderStatus } from "@/contracts/enums";
import {
  AddOrderNoteInput,
  CancelItemInput,
  CancelOrderInput,
  ConfirmQuoteInput,
  OrderTransitionInput,
  RecordAcceptanceInput,
  RecordPaymentInput,
  SetDeliveryMethodInput,
  TokenActionInput,
  UpdateQuoteInput,
} from "@/contracts/inputs";
import { cents, grams, rate } from "@/contracts/money";
import { EngineError } from "@/contracts/engine";
import { DomainError } from "@/contracts/results";
import { db, schema } from "@/db/client";
import { expectedProfit, priorityShippingCharge, standardLogisticsEstimate } from "@/domain";
import {
  SNAPSHOT_EDITABLE_STATUSES,
  allActiveItemsArrived,
  assertItemTransition,
  assertOrderTransition,
  type OrderAction,
} from "@/domain/orders/status-machine";
import { cancelQueuedBatchLines } from "./batches-admin";
import { assertActiveAdmin, cadTextToCents, InputError, parseInput } from "./common";
import { haulShippedPayload, statusUpdatePayload } from "./fulfillment-sync";
import { actualColumns, actualEventData, computeOrderActual } from "./order-profit";
import { sendOrderEmail, type SendOrderEmail } from "./order-email";
import { centsLabel, currentTrackingPath, issueOrderToken, recordOrderEvent, revokeOrderTokens, statusChangeEvent, trackingPath, writeAdminAudit } from "./order-log";
import { ResendOrderEmailInput, RetryFailedEmailInput } from "./order-inputs";
import { loadSettingsVersion, type Executor, type SettingsVersion } from "./pricing";

// Admin order workflow (docs/ADMIN.md Orders, docs/ORDER_LIFECYCLE.md). Each mutation: assertActiveAdmin ->
// lock the order row -> assertOrderTransition/assertItemTransition -> writes -> order_events + audit_logs in
// the SAME transaction -> emails after commit (D-28). The callers are Server Actions behind requireAdmin().

type OrderRow = typeof schema.orders.$inferSelect;
type ItemRow = typeof schema.orderItems.$inferSelect;

const isActiveItem = (i: Pick<ItemRow, "fulfillmentStatus">) => i.fulfillmentStatus !== "cancelled" && i.fulfillmentStatus !== "refunded";
const statusOf = (o: OrderRow) => o.status as OrderStatus;

async function lockOrder(tx: Executor, orderId: string): Promise<OrderRow> {
  const [o] = await tx.select().from(schema.orders).where(eq(schema.orders.id, orderId)).for("update");
  if (!o) throw new DomainError("NOT_FOUND", "Order not found.");
  return o;
}

async function loadItems(tx: Executor, orderId: string): Promise<ItemRow[]> {
  return tx.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, orderId)).orderBy(asc(schema.orderItems.lineNo));
}

async function sumPayments(tx: Executor, orderId: string): Promise<number> {
  const [row] = await tx
    .select({ total: sql<string>`coalesce(sum(${schema.payments.amountCents}), 0)::text` })
    .from(schema.payments)
    .where(eq(schema.payments.orderId, orderId));
  return Number(row?.total ?? 0);
}

const pick = (o: OrderRow) => ({
  status: o.status,
  quoteRevision: o.quoteRevision,
  shippingClass: o.shippingClass,
  quotedSubtotalCents: o.quotedSubtotalCents,
  quotedLogisticsCents: o.quotedLogisticsCents,
  adjustmentsTotalCents: o.adjustmentsTotalCents,
  quotedTotalCents: o.quotedTotalCents,
  expectedGrossProfitCents: o.expectedGrossProfitCents,
});

// ── Quote figures ───────────────────────────────────────────────────────────

type AdjustmentLine = { kind: string; amountCents: number; reason: string };

/** Totals and expected profit for the active items. All profit math is the engine's (PRICING_ENGINE §8). */
function quoteFigures(items: ItemRow[], logisticsCents: number, adjustmentsCents: number, settings: SettingsVersion) {
  const active = items.filter(isActiveItem);
  const subtotalCents = active.reduce((sum, i) => sum + i.lineTotalCents, 0);
  const totalCents = subtotalCents + logisticsCents + adjustmentsCents;
  if (totalCents < 0) throw new InputError("Please correct the highlighted fields.", { adjustments: ["Adjustments cannot make the quote total negative."] });
  const profit = expectedProfit({
    lines: active.map((i) => ({
      unitPriceCents: cents(i.unitPriceCents),
      estUnitAcquisitionCents: cents(i.estUnitAcquisitionCents ?? 0),
      estUnitWeightG: grams(i.estUnitWeightG ?? 0),
      quantity: i.quantity,
    })),
    customerLogisticsCents: cents(logisticsCents),
    adjustmentsCents: cents(adjustmentsCents),
    estimatedFreightCostCadPerKg: settings.data.shipping.estimatedFreightCostCadPerKg,
  });
  return { subtotalCents, totalCents, adjustmentsCents, logisticsCents, profit, activeCount: active.length };
}

type Figures = ReturnType<typeof quoteFigures>;

function snapshotData(order: OrderRow, items: ItemRow[], adjustments: AdjustmentLine[], f: Figures, revision: number, expiresAt: Date | null, shippingClass: string) {
  return {
    revision,
    shippingClass,
    lines: items.filter(isActiveItem).map((i) => ({
      lineNo: i.lineNo,
      name: i.productName,
      tier: i.tierDisplayName,
      size: i.size,
      colour: i.colour,
      quantity: i.quantity,
      unitPriceCents: i.unitPriceCents,
      lineTotalCents: i.lineTotalCents,
    })),
    subtotalCents: f.subtotalCents,
    logisticsCents: f.logisticsCents,
    adjustments,
    adjustmentsTotalCents: f.adjustmentsCents,
    totalCents: f.totalCents,
    expiresAt: expiresAt ? expiresAt.toISOString() : null,
    orderNumber: order.number,
  };
}

/** Reference values the engine suggests, kept for audit so manual overrides are visible. */
function logisticsReference(items: ItemRow[], shippingClass: "standard" | "priority", input: { routeCost: string | null; multiplier: string | null }, settings: SettingsVersion) {
  const active = items.filter(isActiveItem);
  const standard =
    active.length > 0
      ? standardLogisticsEstimate({ lines: active.map((i) => ({ unitWeightG: grams(i.estUnitWeightG ?? 0), quantity: i.quantity })), shipping: settings.data.shipping }).estimateCents
      : null;
  if (shippingClass === "priority" && input.routeCost && input.multiplier) {
    try {
      const charge = priorityShippingCharge({
        routeCostCents: cents(cadTextToCents(input.routeCost)),
        multiplier: rate(input.multiplier),
        shipping: settings.data.shipping,
      }).chargeCents;
      return { standardEstimateCents: standard, priorityChargeCents: charge as number, routeCostCents: cadTextToCents(input.routeCost), multiplier: input.multiplier };
    } catch (e) {
      if (e instanceof EngineError) throw new InputError("Please correct the highlighted fields.", { priorityMultiplier: [e.message] });
      throw e;
    }
  }
  return { standardEstimateCents: standard, priorityChargeCents: null as number | null, routeCostCents: null as number | null, multiplier: null as string | null };
}

type PublishAction = Extract<OrderAction, "confirm_quote" | "revise_quote" | "reissue_quote">;
const PUBLISH_MESSAGE: Record<PublishAction, (rev: number) => string> = {
  confirm_quote: (rev) => `Your quote is ready (revision ${rev}). Review and accept it on this page.`,
  revise_quote: (rev) => `Your quote was updated (revision ${rev}). Please review the new total.`,
  reissue_quote: (rev) => `Your quote was re-issued (revision ${rev}). Review and accept it on this page.`,
};
const PUBLISH_AUDIT: Record<PublishAction, string> = {
  confirm_quote: "order.quote_confirmed",
  revise_quote: "order.quote_revised",
  reissue_quote: "order.quote_reissued",
};

/**
 * Writes the quote snapshot to the order and, when `publish` is set, makes it the customer's current
 * revision (revision += 1, new expiry, acceptance cleared, status per the transition table).
 */
async function writeQuote(
  tx: Executor,
  p: {
    admin: AdminSession;
    order: OrderRow;
    items: ItemRow[];
    shippingClass: "standard" | "priority";
    logisticsCents: number;
    adjustments: AdjustmentLine[];
    /** replace: rewrite the draft rows tagged `tag`; insert: add rows for a new revision; keep: rows already stored. */
    adjustmentMode: "replace" | "insert" | "keep";
    adjustmentTag: number;
    settings: SettingsVersion;
    publish: PublishAction | null;
    adminNotes?: string;
    reference?: unknown;
  },
): Promise<{ status: OrderStatus; revision: number; totalCents: number; published: boolean }> {
  const { order } = p;
  const adjustmentsCents = p.adjustments.reduce((sum, a) => sum + a.amountCents, 0);
  const figures = quoteFigures(p.items, p.logisticsCents, adjustmentsCents, p.settings);
  if (p.publish && figures.activeCount === 0) throw new InputError("A quote needs at least one item. Cancel the order instead.", { lines: ["At least one line must remain."] });

  if (p.adjustmentMode === "replace") {
    await tx.delete(schema.orderAdjustments).where(and(eq(schema.orderAdjustments.orderId, order.id), eq(schema.orderAdjustments.quoteRevision, p.adjustmentTag)));
  }
  if (p.adjustmentMode !== "keep" && p.adjustments.length > 0) {
    await tx.insert(schema.orderAdjustments).values(
      p.adjustments.map((a) => ({
        orderId: order.id,
        kind: a.kind,
        amountCents: a.amountCents,
        reason: a.reason,
        customerVisible: true,
        quoteRevision: p.adjustmentTag,
        createdBy: p.admin.adminId,
      })),
    );
  }

  const now = new Date();
  const from = statusOf(order);
  const to = p.publish ? assertOrderTransition(from, p.publish) : from;
  const revision = p.publish ? order.quoteRevision + 1 : order.quoteRevision;
  const expiresAt = p.publish ? new Date(now.getTime() + p.settings.data.quotes.expiryDays * 24 * 3600 * 1000) : order.quoteExpiresAt;

  await tx
    .update(schema.orders)
    .set({
      status: to,
      shippingClass: p.shippingClass,
      quotedSubtotalCents: figures.subtotalCents,
      quotedLogisticsCents: figures.logisticsCents,
      adjustmentsTotalCents: figures.adjustmentsCents,
      quotedTotalCents: figures.totalCents,
      estFreightCostCents: figures.profit.estimatedAllocatedFreightCents,
      expectedProductProfitCents: figures.profit.expectedProductProfitCents,
      expectedShippingProfitCents: figures.profit.expectedShippingProfitCents,
      expectedGrossProfitCents: figures.profit.expectedGrossProfitCents,
      ...(p.adminNotes !== undefined ? { adminNotes: p.adminNotes } : {}),
      ...(p.publish
        ? { quoteRevision: revision, quoteConfirmedAt: now, quoteExpiresAt: expiresAt, quoteAcceptedAt: null, quoteAcceptedRevision: null, quoteAcceptedVia: null }
        : {}),
      updatedAt: now,
    })
    .where(eq(schema.orders.id, order.id));

  const data = { ...snapshotData(order, p.items, p.adjustments, figures, revision, expiresAt, p.shippingClass), logisticsReference: p.reference ?? null };
  if (p.publish) {
    await recordOrderEvent(
      tx,
      statusChangeEvent(order.id, from, to, PUBLISH_MESSAGE[p.publish](revision), "admin", p.admin.adminId, { type: "quote_confirmed", data }),
    );
  } else {
    await recordOrderEvent(tx, { orderId: order.id, type: "adjustment", message: "Quote draft saved.", customerVisible: false, actor: "admin", adminId: p.admin.adminId, data });
  }
  await writeAdminAudit(tx, p.admin, {
    action: p.publish ? PUBLISH_AUDIT[p.publish] : "order.quote_draft_saved",
    entityType: "order",
    entityId: order.id,
    before: pick(order),
    after: { ...pick({ ...order, status: to, quoteRevision: revision, shippingClass: p.shippingClass, quotedSubtotalCents: figures.subtotalCents, quotedLogisticsCents: figures.logisticsCents, adjustmentsTotalCents: figures.adjustmentsCents, quotedTotalCents: figures.totalCents, expectedGrossProfitCents: figures.profit.expectedGrossProfitCents }), logisticsReference: p.reference ?? null },
  });
  return { status: to, revision, totalCents: figures.totalCents, published: p.publish !== null };
}

// ── Update quote ────────────────────────────────────────────────────────────

export type UpdateQuoteResult = { status: OrderStatus; revision: number; totalCents: number; revised: boolean };

export async function updateQuote(admin: AdminSession, raw: unknown): Promise<UpdateQuoteResult> {
  const input = parseInput(UpdateQuoteInput, raw);
  const result = await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const order = await lockOrder(tx, input.orderId);
    const from = statusOf(order);
    if (!SNAPSHOT_EDITABLE_STATUSES.includes(from)) throw new DomainError("ILLEGAL_TRANSITION", `The quote can't be edited while the order is ${from.replace(/_/g, " ")}.`);
    if (order.quoteRevision !== input.expectedRevision) throw new DomainError("CONFLICT", "This quote changed since you opened it. Reload and try again.");
    const settings = await loadSettingsVersion(tx);

    const before = await loadItems(tx, order.id);
    const byId = new Map(before.map((i) => [i.id, i]));
    const seen = new Set<string>();
    const now = new Date();
    for (const [idx, edit] of input.lines.entries()) {
      const item = byId.get(edit.orderItemId);
      if (!item || seen.has(item.id)) throw new InputError("Please correct the highlighted fields.", { [`lines.${idx}`]: ["Unknown or duplicate order line."] });
      seen.add(item.id);
      if (!isActiveItem(item)) throw new InputError("Please correct the highlighted fields.", { [`lines.${idx}`]: ["This line was already removed."] });

      if (edit.remove) {
        assertItemTransition(item.fulfillmentStatus as ItemFulfillmentStatus, "cancelled");
        await tx
          .update(schema.orderItems)
          .set({ fulfillmentStatus: "cancelled", cancelledReason: "Removed from quote", fulfillmentUpdatedAt: now, updatedAt: now })
          .where(eq(schema.orderItems.id, item.id));
        await recordOrderEvent(tx, {
          orderId: order.id,
          orderItemId: item.id,
          type: "item_status_change",
          fromStatus: item.fulfillmentStatus,
          toStatus: "cancelled",
          message: `${item.productName} was removed from the quote.`,
          customerVisible: false,
          actor: "admin",
          adminId: admin.adminId,
        });
        continue;
      }
      const unitPriceCents = edit.unitPrice === null ? item.unitPriceCents : cadTextToCents(edit.unitPrice);
      if (unitPriceCents !== item.unitPriceCents || edit.quantity !== item.quantity) {
        await tx
          .update(schema.orderItems)
          .set({ unitPriceCents, quantity: edit.quantity, lineTotalCents: unitPriceCents * edit.quantity, updatedAt: now })
          .where(eq(schema.orderItems.id, item.id));
      }
    }
    const items = await loadItems(tx, order.id);

    const adjustments: AdjustmentLine[] = input.adjustments.map((a, idx) => {
      // An adjustment always changes the total the customer sees, so it must be visible to them.
      if (!a.customerVisible) throw new InputError("Please correct the highlighted fields.", { [`adjustments.${idx}`]: ["Quote adjustments change the total and must be visible to the customer."] });
      return { kind: a.kind, amountCents: cadTextToCents(a.amount.replace(/^-/, "")) * (a.amount.startsWith("-") ? -1 : 1), reason: a.reason };
    });

    const publish: PublishAction | null = from === "request_submitted" ? null : "revise_quote";
    const reference = logisticsReference(items, input.shippingClass, { routeCost: input.priorityRouteCost, multiplier: input.priorityMultiplier }, settings);
    const logisticsCents = cadTextToCents(input.logistics);
    const written = await writeQuote(tx, {
      admin,
      order,
      items,
      shippingClass: input.shippingClass,
      logisticsCents,
      adjustments,
      adjustmentMode: publish ? "insert" : "replace",
      adjustmentTag: publish ? order.quoteRevision + 1 : 1,
      settings,
      publish,
      adminNotes: input.adminNotes,
      reference: { ...reference, enteredLogisticsCents: logisticsCents, overridden: reference.priorityChargeCents !== null ? reference.priorityChargeCents !== logisticsCents : reference.standardEstimateCents !== null && reference.standardEstimateCents !== logisticsCents },
    });
    return { orderId: order.id, ...written };
  });

  if (result.published) await sendOrderEmail({ orderId: result.orderId, template: "quote_confirmed", keyPart: String(result.revision) });
  return { status: result.status, revision: result.revision, totalCents: result.totalCents, revised: result.published };
}

// ── Confirm / reissue quote ─────────────────────────────────────────────────

async function currentAdjustments(tx: Executor, orderId: string, tag: number): Promise<AdjustmentLine[]> {
  return tx
    .select({ kind: schema.orderAdjustments.kind, amountCents: schema.orderAdjustments.amountCents, reason: schema.orderAdjustments.reason })
    .from(schema.orderAdjustments)
    .where(and(eq(schema.orderAdjustments.orderId, orderId), eq(schema.orderAdjustments.quoteRevision, tag)))
    .orderBy(asc(schema.orderAdjustments.createdAt), asc(schema.orderAdjustments.id));
}

export async function confirmQuote(admin: AdminSession, raw: unknown): Promise<{ revision: number; totalCents: number; expiresAt: string | null }> {
  const input = parseInput(ConfirmQuoteInput, raw);
  const result = await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const order = await lockOrder(tx, input.orderId);
    assertOrderTransition(statusOf(order), "confirm_quote");
    if (order.quoteRevision !== input.expectedRevision) throw new DomainError("CONFLICT", "This quote changed since you opened it. Reload and try again.");
    const settings = await loadSettingsVersion(tx);
    const items = await loadItems(tx, order.id);
    const adjustments = await currentAdjustments(tx, order.id, 1);
    const written = await writeQuote(tx, {
      admin,
      order,
      items,
      shippingClass: order.shippingClass as "standard" | "priority",
      logisticsCents: order.quotedLogisticsCents ?? order.estLogisticsCents,
      adjustments,
      adjustmentMode: "keep",
      adjustmentTag: 1,
      settings,
      publish: "confirm_quote",
    });
    const [after] = await tx.select({ expiresAt: schema.orders.quoteExpiresAt }).from(schema.orders).where(eq(schema.orders.id, order.id));
    return { orderId: order.id, ...written, expiresAt: after?.expiresAt ?? null };
  });
  if (input.sendEmail) await sendOrderEmail({ orderId: result.orderId, template: "quote_confirmed", keyPart: String(result.revision) });
  return { revision: result.revision, totalCents: result.totalCents, expiresAt: result.expiresAt ? result.expiresAt.toISOString() : null };
}

// ── Record acceptance (admin) ───────────────────────────────────────────────

export async function recordAcceptance(admin: AdminSession, raw: unknown): Promise<{ status: OrderStatus }> {
  const input = parseInput(RecordAcceptanceInput, raw);
  return db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const order = await lockOrder(tx, input.orderId);
    const from = statusOf(order);
    const to = assertOrderTransition(from, "accept_quote");
    if (input.revision !== order.quoteRevision) throw new DomainError("CONFLICT", "The quote revision changed. Reload and check the current revision.");
    const now = new Date();
    await tx
      .update(schema.orders)
      .set({ status: to, quoteAcceptedAt: now, quoteAcceptedRevision: order.quoteRevision, quoteAcceptedVia: "admin_recorded", updatedAt: now })
      .where(eq(schema.orders.id, order.id));
    await recordOrderEvent(
      tx,
      statusChangeEvent(order.id, from, to, `Quote revision ${order.quoteRevision} accepted.`, "admin", admin.adminId, {
        type: "quote_accepted",
        data: { revision: order.quoteRevision, via: "admin_recorded", note: input.note },
      }),
    );
    await writeAdminAudit(tx, admin, {
      action: "order.quote_acceptance_recorded",
      entityType: "order",
      entityId: order.id,
      before: pick(order),
      after: { status: to, revision: order.quoteRevision, via: "admin_recorded", note: input.note },
    });
    return { status: to };
  });
}

// ── Record payment ──────────────────────────────────────────────────────────

export type RecordPaymentResult = { status: OrderStatus; paidInFullCents: number; remainingCents: number; becamePaid: boolean };

export async function recordPayment(admin: AdminSession, raw: unknown): Promise<RecordPaymentResult> {
  const input = parseInput(RecordPaymentInput, raw);
  const amountCents = cadTextToCents(input.amount);
  if (amountCents <= 0) throw new InputError("Please correct the highlighted fields.", { amount: ["Enter an amount greater than zero."] });

  const result = await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const order = await lockOrder(tx, input.orderId);
    const from = statusOf(order);
    if (from !== "awaiting_payment" && from !== "paid") {
      throw new DomainError("ILLEGAL_TRANSITION", from === "quote_confirmed" ? "The customer has not accepted the quote yet. Record acceptance first." : `Payments can't be recorded while the order is ${from.replace(/_/g, " ")}.`);
    }
    const quotedTotal = order.quotedTotalCents ?? 0;
    await tx.insert(schema.payments).values({
      orderId: order.id,
      amountCents,
      method: input.method,
      reference: input.reference ?? null,
      receivedAt: input.receivedAt ? new Date(input.receivedAt) : new Date(),
      recordedBy: admin.adminId,
      notes: input.notes ?? null,
    });
    const paidTotal = await sumPayments(tx, order.id);
    const remaining = Math.max(0, quotedTotal - paidTotal);
    const becamePaid = from === "awaiting_payment" && paidTotal >= quotedTotal;
    const now = new Date();

    if (!becamePaid) {
      await recordOrderEvent(tx, {
        orderId: order.id,
        type: "payment_recorded",
        message: from === "paid" ? `Additional payment of ${centsLabel(amountCents)} received.` : `Payment of ${centsLabel(amountCents)} received. ${centsLabel(remaining)} remaining.`,
        customerVisible: true,
        actor: "admin",
        adminId: admin.adminId,
        data: { amountCents, method: input.method, paidTotalCents: paidTotal, remainingCents: remaining },
      });
      await writeAdminAudit(tx, admin, {
        action: "order.payment_recorded",
        entityType: "order",
        entityId: order.id,
        before: { paidTotalCents: paidTotal - amountCents },
        after: { amountCents, method: input.method, reference: input.reference ?? null, paidTotalCents: paidTotal, quotedTotalCents: quotedTotal },
      });
      return { orderId: order.id, status: from, paidTotal, remaining, becamePaid: false };
    }

    const to = assertOrderTransition(from, "record_payment");
    await tx.update(schema.orders).set({ status: to, paidAt: now, updatedAt: now }).where(eq(schema.orders.id, order.id));
    await recordOrderEvent(
      tx,
      statusChangeEvent(order.id, from, to, "Payment received. Your order is paid and will join the next purchasing batch.", "admin", admin.adminId, {
        type: "payment_recorded",
        data: { amountCents, method: input.method, paidTotalCents: paidTotal, quotedTotalCents: quotedTotal },
      }),
    );
    // Items become fulfillable (pending -> queued). The snapshot trigger allows fulfillment columns after payment.
    const items = await loadItems(tx, order.id);
    for (const item of items.filter((i) => i.fulfillmentStatus === "pending")) {
      assertItemTransition("pending", "queued");
      await tx.update(schema.orderItems).set({ fulfillmentStatus: "queued", fulfillmentUpdatedAt: now, updatedAt: now }).where(eq(schema.orderItems.id, item.id));
      await recordOrderEvent(tx, {
        orderId: order.id,
        orderItemId: item.id,
        type: "item_status_change",
        fromStatus: "pending",
        toStatus: "queued",
        message: `${item.productName} is queued for purchasing.`,
        customerVisible: false,
        actor: "admin",
        adminId: admin.adminId,
      });
    }
    await writeAdminAudit(tx, admin, {
      action: "order.paid",
      entityType: "order",
      entityId: order.id,
      before: { status: from, paidTotalCents: paidTotal - amountCents },
      after: { status: to, amountCents, method: input.method, reference: input.reference ?? null, paidTotalCents: paidTotal, quotedTotalCents: quotedTotal },
    });
    return { orderId: order.id, status: to, paidTotal, remaining, becamePaid: true };
  });

  if (result.becamePaid && input.sendEmail) await sendOrderEmail({ orderId: result.orderId, template: "payment_received", keyPart: "paid", amountCents: result.paidTotal });
  return { status: result.status, paidInFullCents: result.paidTotal, remainingCents: result.remaining, becamePaid: result.becamePaid };
}

// ── Notes, delivery method ──────────────────────────────────────────────────

export async function addOrderNote(admin: AdminSession, raw: unknown): Promise<{ eventId: string }> {
  const input = parseInput(AddOrderNoteInput, raw);
  if (input.sendEmail && !input.customerVisible) throw new InputError("Please correct the highlighted fields.", { sendEmail: ["Only customer-visible updates can be emailed."] });
  const result = await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const order = await lockOrder(tx, input.orderId);
    const eventId = await recordOrderEvent(tx, {
      orderId: order.id,
      type: "note",
      message: input.message,
      customerVisible: input.customerVisible,
      actor: "admin",
      adminId: admin.adminId,
    });
    await writeAdminAudit(tx, admin, {
      action: "order.note_added",
      entityType: "order",
      entityId: order.id,
      after: { eventId, customerVisible: input.customerVisible, length: input.message.length },
    });
    return { orderId: order.id, eventId };
  });
  if (input.sendEmail) {
    await sendOrderEmail({ orderId: result.orderId, template: "status_update", keyPart: `note-${result.eventId}`, heading: "An update on your order", message: input.message });
  }
  return { eventId: result.eventId };
}

export async function setDeliveryMethod(admin: AdminSession, raw: unknown): Promise<void> {
  const input = parseInput(SetDeliveryMethodInput, raw);
  await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const order = await lockOrder(tx, input.orderId);
    await tx.update(schema.orders).set({ deliveryMethod: input.deliveryMethod, updatedAt: new Date() }).where(eq(schema.orders.id, order.id));
    await recordOrderEvent(tx, {
      orderId: order.id,
      type: "note",
      message: `Delivery method set to ${input.deliveryMethod}.`,
      customerVisible: false,
      actor: "admin",
      adminId: admin.adminId,
    });
    await writeAdminAudit(tx, admin, {
      action: "order.delivery_method_set",
      entityType: "order",
      entityId: order.id,
      before: { deliveryMethod: order.deliveryMethod },
      after: { deliveryMethod: input.deliveryMethod },
    });
  });
}

// ── Cancel order / item ─────────────────────────────────────────────────────

export async function cancelOrder(admin: AdminSession, raw: unknown): Promise<{ status: OrderStatus }> {
  const input = parseInput(CancelOrderInput, raw);
  const result = await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const order = await lockOrder(tx, input.orderId);
    const from = statusOf(order);
    const to = assertOrderTransition(from, "cancel");
    const now = new Date();
    await tx.update(schema.orders).set({ status: to, cancelledAt: now, cancelReason: input.reason, updatedAt: now }).where(eq(schema.orders.id, order.id));
    const items = await loadItems(tx, order.id);
    for (const item of items.filter(isActiveItem)) {
      assertItemTransition(item.fulfillmentStatus as ItemFulfillmentStatus, "cancelled");
      await tx
        .update(schema.orderItems)
        .set({ fulfillmentStatus: "cancelled", cancelledReason: input.reason, fulfillmentUpdatedAt: now, updatedAt: now })
        .where(eq(schema.orderItems.id, item.id));
      await recordOrderEvent(tx, {
        orderId: order.id,
        orderItemId: item.id,
        type: "item_status_change",
        fromStatus: item.fulfillmentStatus,
        toStatus: "cancelled",
        message: `${item.productName} cancelled with the order.`,
        customerVisible: false,
        actor: "admin",
        adminId: admin.adminId,
      });
    }
    await cancelQueuedBatchLines(tx, items.map((i) => i.id));
    await recordOrderEvent(tx, statusChangeEvent(order.id, from, to, "Your order was cancelled.", "admin", admin.adminId, { data: { reason: input.reason } }));
    await writeAdminAudit(tx, admin, {
      action: "order.cancelled",
      entityType: "order",
      entityId: order.id,
      before: { status: from, paidAt: order.paidAt },
      after: { status: to, reason: input.reason },
    });
    return { orderId: order.id, status: to };
  });
  if (input.sendEmail) {
    await sendOrderEmail({ orderId: result.orderId, template: "status_update", keyPart: "cancelled", heading: "Order cancelled", message: "Your order has been cancelled. If you have questions about this, reply to any of our emails and we will help." });
  }
  return { status: result.status };
}

export async function cancelItem(admin: AdminSession, raw: unknown): Promise<{ refundedCents: number }> {
  const input = parseInput(CancelItemInput, raw);
  return db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const [found] = await tx.select({ orderId: schema.orderItems.orderId }).from(schema.orderItems).where(eq(schema.orderItems.id, input.orderItemId));
    if (!found) throw new DomainError("NOT_FOUND", "Order item not found.");
    const order = await lockOrder(tx, found.orderId);
    const status = statusOf(order);
    if (status !== "paid" && status !== "ready") {
      throw new DomainError("ILLEGAL_TRANSITION", "Items can be cancelled or refunded only after payment. Before payment, remove the line from the quote instead.");
    }
    const [item] = await tx.select().from(schema.orderItems).where(eq(schema.orderItems.id, input.orderItemId)).for("update");
    if (!item) throw new DomainError("NOT_FOUND", "Order item not found.");
    const from = item.fulfillmentStatus as ItemFulfillmentStatus;
    assertItemTransition(from, "cancelled");

    const refundCents = input.refundAmount === null ? 0 : cadTextToCents(input.refundAmount);
    if (input.refundAmount !== null && (refundCents <= 0 || refundCents > item.lineTotalCents)) {
      throw new InputError("Please correct the highlighted fields.", { refundAmount: [`Enter an amount between 0.01 and ${(item.lineTotalCents / 100).toFixed(2)}.`] });
    }
    const now = new Date();
    const to: ItemFulfillmentStatus = refundCents > 0 ? "refunded" : "cancelled";
    await tx.update(schema.orderItems).set({ fulfillmentStatus: "cancelled", cancelledReason: input.reason, fulfillmentUpdatedAt: now, updatedAt: now }).where(eq(schema.orderItems.id, item.id));
    await cancelQueuedBatchLines(tx, [item.id]);
    if (refundCents > 0) {
      assertItemTransition("cancelled", "refunded");
      await tx.update(schema.orderItems).set({ fulfillmentStatus: "refunded", fulfillmentUpdatedAt: now, updatedAt: now }).where(eq(schema.orderItems.id, item.id));
      await tx.insert(schema.orderAdjustments).values({
        orderId: order.id,
        orderItemId: item.id,
        kind: "refund",
        amountCents: -refundCents,
        reason: `Refund: ${item.productName}`,
        customerVisible: true,
        quoteRevision: null,
        createdBy: admin.adminId,
      });
    }
    await recordOrderEvent(tx, {
      orderId: order.id,
      orderItemId: item.id,
      type: "item_status_change",
      fromStatus: from,
      toStatus: to,
      message: refundCents > 0 ? `${item.productName} was cancelled and ${centsLabel(refundCents)} refunded.` : `${item.productName} was cancelled.`,
      customerVisible: true,
      actor: "admin",
      adminId: admin.adminId,
      data: { reason: input.reason, refundCents },
    });
    await writeAdminAudit(tx, admin, {
      action: refundCents > 0 ? "order_item.refunded" : "order_item.cancelled",
      entityType: "order_item",
      entityId: item.id,
      before: { fulfillmentStatus: from },
      after: { fulfillmentStatus: to, reason: input.reason, refundCents },
    });
    return { refundedCents: refundCents };
  });
}

// ── Mark ready / complete / reissue ─────────────────────────────────────────

export async function transitionOrder(admin: AdminSession, raw: unknown): Promise<{ status: OrderStatus }> {
  const input = parseInput(OrderTransitionInput, raw);
  const result = await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const order = await lockOrder(tx, input.orderId);
    const from = statusOf(order);

    if (input.action === "reissue_quote") {
      assertOrderTransition(from, "reissue_quote");
      const settings = await loadSettingsVersion(tx);
      const items = await loadItems(tx, order.id);
      const previous = await currentAdjustments(tx, order.id, order.quoteRevision);
      const written = await writeQuote(tx, {
        admin,
        order,
        items,
        shippingClass: order.shippingClass as "standard" | "priority",
        logisticsCents: order.quotedLogisticsCents ?? order.estLogisticsCents,
        adjustments: previous,
        adjustmentMode: "insert",
        adjustmentTag: order.quoteRevision + 1,
        settings,
        publish: "reissue_quote",
      });
      return { orderId: order.id, status: written.status, revision: written.revision, email: "quote" as const };
    }

    const action = input.action;
    const to = assertOrderTransition(from, action);
    const now = new Date();
    if (action === "mark_ready") {
      const items = await loadItems(tx, order.id);
      if (!allActiveItemsArrived(items.map((i) => i.fulfillmentStatus as ItemFulfillmentStatus))) {
        throw new DomainError("ILLEGAL_TRANSITION", "Every active item must have arrived before the order can be marked ready.");
      }
      await tx.update(schema.orders).set({ status: to, updatedAt: now }).where(eq(schema.orders.id, order.id));
      await recordOrderEvent(tx, statusChangeEvent(order.id, from, to, "Your order is ready for pickup or delivery.", "admin", admin.adminId));
      await writeAdminAudit(tx, admin, { action: "order.ready", entityType: "order", entityId: order.id, before: { status: from }, after: { status: to } });
      return { orderId: order.id, status: to, revision: order.quoteRevision, email: "ready" as const };
    }

    // complete (ORDER_LIFECYCLE §8): actual profit is computed from the recorded purchasing lines and haul allocations
    // (D-P13: none of either means incomplete), frozen into orders.actual_* and the status event. Missing inputs are
    // listed and never estimated; the admin must confirm to complete anyway.
    const actual = await computeOrderActual(tx, order.id);
    if (actual.incomplete && !input.allowIncomplete) {
      throw new DomainError(
        "CONFLICT",
        `Actual profit is incomplete: ${actual.missing.map((m) => m.label).join("; ")}. Confirm "complete anyway" to store it as incomplete.`,
      );
    }
    await tx
      .update(schema.orders)
      .set({ status: to, completedAt: now, updatedAt: now, ...actualColumns(actual) })
      .where(eq(schema.orders.id, order.id));
    const frozen = actualEventData(actual);
    await recordOrderEvent(
      tx,
      statusChangeEvent(order.id, from, to, "Your order is complete. Thank you.", "admin", admin.adminId, {
        data: { ...frozen, frozenAt: now.toISOString() },
      }),
    );
    await writeAdminAudit(tx, admin, {
      action: "order.completed",
      entityType: "order",
      entityId: order.id,
      before: { status: from },
      after: { status: to, actualProfitIncomplete: actual.incomplete, ...frozen },
    });
    return { orderId: order.id, status: to, revision: order.quoteRevision, email: "review" as const };
  });

  if (input.sendEmail) {
    if (result.email === "quote") await sendOrderEmail({ orderId: result.orderId, template: "quote_confirmed", keyPart: String(result.revision) });
    if (result.email === "ready") await sendOrderEmail({ orderId: result.orderId, template: "order_ready", keyPart: "ready" });
    if (result.email === "review") await sendOrderEmail({ orderId: result.orderId, template: "review_request", keyPart: "completed" });
  }
  return { status: result.status };
}

// ── Tracking link tools ─────────────────────────────────────────────────────

export type TokenActionResult = { action: "regenerate"; path: string; emailed: boolean } | { action: "revoke"; revoked: number } | { action: "reveal"; path: string | null };

/**
 * Regenerate returns the new link once; revoke makes every existing link 404; reveal decrypts the current link on
 * demand and writes an audit entry (D-D22) — the order page never carries it otherwise.
 */
export async function tokenAction(admin: AdminSession, raw: unknown): Promise<TokenActionResult> {
  const input = parseInput(TokenActionInput, raw);
  const result = await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const order = await lockOrder(tx, input.orderId);
    if (input.action === "reveal") {
      const path = await currentTrackingPath(tx, order.id);
      await writeAdminAudit(tx, admin, { action: "order.token_revealed", entityType: "order", entityId: order.id, after: { recoverable: path !== null } });
      return { kind: "reveal" as const, path };
    }
    if (input.action === "revoke") {
      const revoked = await revokeOrderTokens(tx, order.id);
      await recordOrderEvent(tx, { orderId: order.id, type: "token_regenerated", message: "Tracking link revoked.", customerVisible: false, actor: "admin", adminId: admin.adminId });
      await writeAdminAudit(tx, admin, { action: "order.token_revoked", entityType: "order", entityId: order.id, after: { revoked } });
      return { kind: "revoke" as const, revoked };
    }
    const issued = await issueOrderToken(tx, order.id, "admin");
    await recordOrderEvent(tx, { orderId: order.id, type: "token_regenerated", message: "Tracking link regenerated.", customerVisible: false, actor: "admin", adminId: admin.adminId });
    await writeAdminAudit(tx, admin, { action: "order.token_regenerated", entityType: "order", entityId: order.id, after: { tokenId: issued.tokenId } });
    return { kind: "regenerate" as const, orderId: order.id, number: order.number, ...issued };
  });

  if (result.kind === "reveal") return { action: "reveal", path: result.path };
  if (result.kind === "revoke") return { action: "revoke", revoked: result.revoked };
  let emailed = false;
  if (input.sendEmail) {
    const sent = await sendOrderEmail({ orderId: result.orderId, template: "tracking_link", keyPart: result.tokenId, token: result.token });
    emailed = sent.status === "sent";
  }
  return { action: "regenerate", path: trackingPath(result.number, result.token), emailed };
}

// ── Resend / retry email ────────────────────────────────────────────────────

async function paidTotal(orderId: string): Promise<number> {
  return sumPayments(db, orderId);
}

export async function resendOrderEmail(admin: AdminSession, raw: unknown): Promise<{ status: string }> {
  const input = parseInput(ResendOrderEmailInput, raw);
  const order = await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const o = await lockOrder(tx, input.orderId);
    await writeAdminAudit(tx, admin, { action: "order.email_resend", entityType: "order", entityId: o.id, after: { template: input.template } });
    return o;
  });
  const status = statusOf(order);
  let send: SendOrderEmail;
  switch (input.template) {
    case "order_request_received":
      send = { orderId: order.id, template: input.template, keyPart: "submitted", resend: true };
      break;
    case "quote_confirmed":
      if (order.quoteRevision < 1) throw new DomainError("ILLEGAL_TRANSITION", "There is no confirmed quote to send yet.");
      send = { orderId: order.id, template: input.template, keyPart: String(order.quoteRevision), resend: true };
      break;
    case "payment_received":
      if (!order.paidAt) throw new DomainError("ILLEGAL_TRANSITION", "This order has not been paid.");
      send = { orderId: order.id, template: input.template, keyPart: "paid", amountCents: await paidTotal(order.id), resend: true };
      break;
    case "order_ready":
      if (status !== "ready" && status !== "completed") throw new DomainError("ILLEGAL_TRANSITION", "The order is not ready yet.");
      send = { orderId: order.id, template: input.template, keyPart: "ready", resend: true };
      break;
  }
  const result = await sendOrderEmail(send);
  return { status: result.status };
}

/** Retries a failed email_log row on its own idempotency key. Tracking-link emails need a regenerated link instead. */
export async function retryFailedEmail(admin: AdminSession, raw: unknown): Promise<{ status: string }> {
  const input = parseInput(RetryFailedEmailInput, raw);
  const [row] = await db.select().from(schema.emailLog).where(eq(schema.emailLog.id, input.emailLogId));
  if (!row || !row.orderId) throw new DomainError("NOT_FOUND", "Email not found.");
  if (row.status !== "failed") throw new DomainError("CONFLICT", "Only failed emails can be retried.");
  await db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    await writeAdminAudit(tx, admin, { action: "order.email_retry", entityType: "email_log", entityId: row.id, after: { template: row.template } });
  });

  const keyPart = row.idempotencyKey.slice(`${row.template}:${row.orderId}:`.length);
  if (row.template === "tracking_link" && !(await currentTrackingPath(db, row.orderId))) {
    throw new DomainError("ILLEGAL_TRANSITION", "The link can no longer be rebuilt (revoked or issued before links were stored). Regenerate the tracking link and email it instead.");
  }
  const send: SendOrderEmail = { orderId: row.orderId, template: row.template as SendOrderEmail["template"], keyPart };
  if (row.template === "payment_received") send.amountCents = await paidTotal(row.orderId);
  if (row.template === "haul_shipped") Object.assign(send, await haulShippedPayload(row.orderId, keyPart));
  if (row.template === "status_update") {
    if (keyPart === "cancelled") {
      send.heading = "Order cancelled";
      send.message = "Your order has been cancelled. If you have questions about this, reply to any of our emails and we will help.";
    } else if (keyPart === "purchased" || keyPart === "at_warehouse" || keyPart.startsWith("haul-arrived-")) {
      const payload = await statusUpdatePayload(row.orderId, keyPart);
      send.heading = payload?.heading;
      send.message = payload?.message;
    } else if (keyPart.startsWith("note-")) {
      const [ev] = await db.select({ message: schema.orderEvents.message }).from(schema.orderEvents).where(eq(schema.orderEvents.id, keyPart.slice(5)));
      send.heading = "An update on your order";
      send.message = ev?.message ?? "";
    }
  }
  const result = await sendOrderEmail(send);
  return { status: result.status };
}
