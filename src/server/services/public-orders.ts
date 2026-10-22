import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { AcceptQuoteInput, LIMITS, OrderNumber, OrderRequestInput, OrderToken, QuoteCartInput, TrackLookupInput, type ContactInput } from "@/contracts/inputs";
import { CartQuote, PublicOrderView } from "@/contracts/public";
import type { OrderPageData, PublicOrderActions, PublicRequestContext, SubmitOrderResult } from "@/contracts/public-actions";
import { DomainError, fail, ok, type ActionResult } from "@/contracts/results";
import type { ItemFulfillmentStatus, OrderStatus } from "@/contracts/enums";
import { db, schema } from "@/db/client";
import { assertOrderTransition, customerStatusView, ITEM_STATUS_LABEL, ORDER_STATUS_LABEL } from "@/domain/orders/status-machine";
import { hashIp, hashToken } from "@/lib/crypto";
import { logger } from "@/lib/logger";
import { normalizeEmail, normalizePhoneE164 } from "@/lib/normalize";
import { RATE_LIMITS, rateLimitByIp } from "@/lib/rate-limit";
import { verifyTurnstile } from "@/lib/turnstile";
import { afterResponse } from "../after-response";
import { InputError, parseInput } from "./common";
import { priceCartLines, type LineInput } from "./cart-pricing";
import { expireQuoteTx } from "./order-lifecycle";
import { sendOrderEmail } from "./order-email";
import { issueOrderToken, recordOrderEvent, statusChangeEvent, trackingPath, writeSystemAudit } from "./order-log";
import { loadSettingsVersion, type Executor } from "./pricing";

// Public (customer) order flows: docs/API.md §3, docs/ORDER_LIFECYCLE.md, docs/SECURITY.md §4–7.
// Callers are Server Actions in src/app/(store) and src/app/order that only add the client IP.
// Every function Zod-parses its own input; money is recomputed from the database through src/domain.

const GENERIC_NOT_FOUND = "We couldn't find that order.";

/** Maps thrown errors to ActionResult; unexpected errors are logged (no input echoed) with a reference. */
async function guard<T>(name: string, work: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await work();
  } catch (e) {
    if (e instanceof InputError) return fail("VALIDATION", e.message, e.fieldErrors);
    if (e instanceof DomainError) return fail(e.code, e.message);
    const reference = randomUUID().slice(0, 8);
    logger.error("public order action failed", { action: name, reference, name: e instanceof Error ? e.name : "unknown", message: e instanceof Error ? e.message : String(e) });
    return { ok: false, error: { code: "INTERNAL", message: "Something went wrong. Please try again.", reference } };
  }
}

// ── quoteCart ───────────────────────────────────────────────────────────────

export async function quoteCart(input: unknown): Promise<ActionResult<CartQuote>> {
  return guard("quoteCart", async () => {
    const { lines } = parseInput(QuoteCartInput, input);
    const settings = await loadSettingsVersion(db);
    const priced = await priceCartLines(db, lines, settings);
    return ok(
      CartQuote.parse({
        lines: priced.lines.map((l) => ({
          productId: l.input.productId,
          tierId: l.input.tierId,
          variantId: l.input.variantId,
          quantity: l.input.quantity,
          productName: l.productName,
          tierDisplayName: l.tierDisplayName,
          size: l.size,
          colour: l.colour,
          unitPriceCents: l.unitPriceCents,
          lineTotalCents: l.lineTotalCents,
          issue: l.issue,
        })),
        subtotalCents: priced.subtotalCents,
        estimatedLogisticsCents: priced.logisticsCents,
        estimatedTotalCents: priced.totalCents,
        hasBlockingIssues: priced.hasBlockingIssues,
      }),
    );
  });
}

// ── submitOrderRequest ──────────────────────────────────────────────────────

const phoneError = () =>
  new InputError("Please correct the highlighted fields.", { "contact.phone": ["Enter a full phone number with area code, or start with + and the country code."] });

/** Finds or creates the customer record (D-26): normalized email, then E.164 phone, else create. */
export async function upsertCustomer(ex: Executor, contact: ContactInput): Promise<string> {
  const emailNormalized = contact.email ? normalizeEmail(contact.email) : null;
  const phoneE164 = contact.phone ? normalizePhoneE164(contact.phone) : null;
  if (contact.phone && !phoneE164) throw phoneError();
  const c = schema.customers;

  const find = async () => {
    let row = emailNormalized ? (await ex.select().from(c).where(eq(c.emailNormalized, emailNormalized)).limit(1))[0] : undefined;
    if (!row && phoneE164) row = (await ex.select().from(c).where(eq(c.phoneE164, phoneE164)).limit(1))[0];
    // Follow admin merges to the surviving record.
    for (let hops = 0; row?.mergedIntoId && hops < 5; hops++) {
      row = (await ex.select().from(c).where(eq(c.id, row.mergedIntoId)).limit(1))[0];
    }
    return row;
  };

  const existing = await find();
  if (existing) {
    const patch: Partial<typeof c.$inferInsert> = { preferredContact: contact.preferredContact, updatedAt: new Date() };
    if (!existing.email && contact.email && emailNormalized) {
      const [owner] = await ex.select({ id: c.id }).from(c).where(eq(c.emailNormalized, emailNormalized)).limit(1);
      if (!owner) Object.assign(patch, { email: contact.email.trim(), emailNormalized });
    }
    if (!existing.phone && contact.phone && phoneE164) {
      const [owner] = await ex.select({ id: c.id }).from(c).where(eq(c.phoneE164, phoneE164)).limit(1);
      if (!owner) Object.assign(patch, { phone: contact.phone.trim(), phoneE164 });
    }
    if (!existing.instagram && contact.instagram) patch.instagram = contact.instagram;
    await ex.update(c).set(patch).where(eq(c.id, existing.id));
    return existing.id;
  }

  const [created] = await ex
    .insert(c)
    .values({
      firstName: contact.firstName,
      lastName: contact.lastName,
      email: contact.email?.trim() ?? null,
      emailNormalized,
      phone: contact.phone?.trim() ?? null,
      phoneE164,
      preferredContact: contact.preferredContact,
      instagram: contact.instagram ?? null,
    })
    .onConflictDoNothing()
    .returning({ id: c.id });
  if (created) return created.id;
  // A concurrent request created the same customer between our lookup and insert.
  const raced = await find();
  if (!raced) throw new Error("Customer upsert failed.");
  return raced.id;
}

/** Merges repeated (product, tier, variant) lines so one choice is one order line. */
function mergeLines(lines: readonly LineInput[]): LineInput[] {
  const merged = new Map<string, LineInput>();
  for (const l of lines) {
    const key = `${l.productId}:${l.tierId}:${l.variantId}`;
    const prev = merged.get(key);
    merged.set(key, prev ? { ...prev, quantity: prev.quantity + l.quantity } : { ...l });
  }
  return [...merged.values()];
}

export async function submitOrderRequest(input: unknown, ctx: PublicRequestContext): Promise<ActionResult<SubmitOrderResult>> {
  return guard("submitOrderRequest", async () => {
    const parsed = parseInput(OrderRequestInput, input);
    if (parsed.contact.phone && !normalizePhoneE164(parsed.contact.phone)) throw phoneError();

    if (!(await verifyTurnstile(parsed.turnstileToken, ctx.ip ?? undefined))) return fail("TURNSTILE_FAILED", "We couldn't verify you're human. Please try again.");
    const limit = await rateLimitByIp(RATE_LIMITS.orderRequest, RATE_LIMITS.orderRequestUnknownIp, ctx.ip);
    if (!limit.allowed) return fail("RATE_LIMITED", "Too many requests. Please try again later.");

    const lines = mergeLines(parsed.lines);
    const tooMany = lines.findIndex((l) => l.quantity > LIMITS.quantityMax);
    if (tooMany >= 0) throw new InputError("Please correct the highlighted fields.", { lines: [`Quantity per item is limited to ${LIMITS.quantityMax}.`] });

    const settings = await loadSettingsVersion(db);
    const ipHash = ctx.ip ? hashIp(ctx.ip) : null;

    const created = await db.transaction(async (tx) => {
      // Re-price inside the transaction from the database; the client's cart only identifies choices.
      const priced = await priceCartLines(tx, lines, settings);
      if (priced.hasBlockingIssues) {
        throw new DomainError("UNAVAILABLE", "Some items in your request are no longer available. Please remove them and try again.");
      }

      const customerId = await upsertCustomer(tx, parsed.contact);
      const note = parsed.urgent ? `[Urgent]${parsed.customerNote ? ` ${parsed.customerNote}` : ""}` : (parsed.customerNote ?? null);

      const [order] = await tx
        .insert(schema.orders)
        .values({
          customerId,
          status: "request_submitted",
          shippingClass: "standard",
          estSubtotalCents: priced.subtotalCents,
          estLogisticsCents: priced.logisticsCents,
          estTotalCents: priced.totalCents,
          estWeightG: priced.totalWeightG,
          settingsVersionId: settings.id,
          customerNote: note,
        })
        .returning({ id: schema.orders.id, number: schema.orders.number });

      await tx.insert(schema.orderItems).values(
        priced.lines.map((l, i) => {
          const s = l.snapshot!;
          return {
            orderId: order!.id,
            lineNo: i + 1,
            productId: l.input.productId,
            tierId: l.input.tierId,
            variantId: l.input.variantId,
            quantity: l.input.quantity,
            productName: s.productName,
            tierDisplayName: s.tierDisplayName,
            size: s.size,
            colour: s.colour,
            imageKey: s.imageKey,
            unitPriceCents: s.unitPriceCents,
            lineTotalCents: l.lineTotalCents,
            recommendedUnitPriceCents: s.recommendedUnitPriceCents,
            estUnitCostFen: s.estUnitCostFen,
            estUnitDomesticFen: s.estUnitDomesticFen,
            pricingFxRate: s.pricingFxRate,
            estUnitAcquisitionCents: s.estUnitAcquisitionCents,
            valueTier: s.valueTier,
            markupRate: s.markupRate,
            minProfitCents: s.minProfitCents,
            estUnitWeightG: s.estUnitWeightG,
            weightSource: s.weightSource,
            primarySourceId: s.primarySourceId,
            settingsVersionId: s.settingsVersionId,
            fulfillmentStatus: "pending",
          };
        }),
      );

      const { token } = await issueOrderToken(tx, order!.id, "system");
      await recordOrderEvent(tx, statusChangeEvent(order!.id, null, "request_submitted", "Order request received.", "customer", null));
      await writeSystemAudit(tx, {
        action: "order.submitted",
        entityType: "order",
        entityId: order!.id,
        after: { number: order!.number, lines: lines.length, estTotalCents: priced.totalCents, settingsVersionId: settings.id, urgent: parsed.urgent },
        ipHash,
      });
      return { orderId: order!.id, number: order!.number, token };
    });

    // After commit (D-28): a failed email never undoes the order.
    await sendOrderEmail({ orderId: created.orderId, template: "order_request_received", keyPart: "submitted", token: created.token });
    return ok({ orderNumber: created.number, trackingPath: trackingPath(created.number, created.token) });
  });
}

// ── getOrderPage ────────────────────────────────────────────────────────────

const ACTIVE_ITEM = (s: string) => s !== "cancelled" && s !== "refunded";
const PRE_PAYMENT: readonly string[] = ["request_submitted", "quote_confirmed", "awaiting_payment", "quote_expired"];

/** Token-gated read. Every failure mode returns null (the caller renders a plain 404). */
export async function getOrderPage(orderNumber: number, token: string): Promise<OrderPageData | null> {
  const n = OrderNumber.safeParse(orderNumber);
  const t = OrderToken.safeParse(token);
  if (!n.success || !t.success) return null;

  const o = schema.orders;
  const tok = schema.orderAccessTokens;
  const [found] = await db
    .select({
      tokenId: tok.id,
      lastUsedAt: tok.lastUsedAt,
      id: o.id,
      number: o.number,
      status: o.status,
      shippingClass: o.shippingClass,
      quoteRevision: o.quoteRevision,
      quoteExpiresAt: o.quoteExpiresAt,
      estSubtotalCents: o.estSubtotalCents,
      estLogisticsCents: o.estLogisticsCents,
      estTotalCents: o.estTotalCents,
      quotedSubtotalCents: o.quotedSubtotalCents,
      quotedLogisticsCents: o.quotedLogisticsCents,
      adjustmentsTotalCents: o.adjustmentsTotalCents,
      quotedTotalCents: o.quotedTotalCents,
      createdAt: o.createdAt,
    })
    .from(tok)
    .innerJoin(o, eq(o.id, tok.orderId))
    .where(and(eq(tok.tokenHash, hashToken(t.data)), isNull(tok.revokedAt), eq(o.number, n.data)))
    .limit(1);
  if (!found) return null;

  const status = found.status as OrderStatus;
  // Throttled so a refresh storm is not a write storm.
  if (!found.lastUsedAt || Date.now() - found.lastUsedAt.getTime() > 60_000) {
    await db.update(tok).set({ lastUsedAt: new Date() }).where(eq(tok.id, found.tokenId));
  }

  const [items, events, adjustments, shipmentRows, settings] = await Promise.all([
    db
      .select({
        id: schema.orderItems.id,
        lineNo: schema.orderItems.lineNo,
        productName: schema.orderItems.productName,
        tierDisplayName: schema.orderItems.tierDisplayName,
        size: schema.orderItems.size,
        colour: schema.orderItems.colour,
        quantity: schema.orderItems.quantity,
        imageKey: schema.orderItems.imageKey,
        unitPriceCents: schema.orderItems.unitPriceCents,
        lineTotalCents: schema.orderItems.lineTotalCents,
        fulfillmentStatus: schema.orderItems.fulfillmentStatus,
      })
      .from(schema.orderItems)
      .where(eq(schema.orderItems.orderId, found.id))
      .orderBy(asc(schema.orderItems.lineNo)),
    db
      .select({ at: schema.orderEvents.createdAt, message: schema.orderEvents.message })
      .from(schema.orderEvents)
      .where(and(eq(schema.orderEvents.orderId, found.id), eq(schema.orderEvents.customerVisible, true)))
      .orderBy(asc(schema.orderEvents.createdAt), asc(schema.orderEvents.id)),
    found.quoteRevision === 0
      ? Promise.resolve([] as { kind: string; amountCents: number; reason: string }[])
      : db
          .select({ kind: schema.orderAdjustments.kind, amountCents: schema.orderAdjustments.amountCents, reason: schema.orderAdjustments.reason })
          .from(schema.orderAdjustments)
          .where(
            and(
              eq(schema.orderAdjustments.orderId, found.id),
              eq(schema.orderAdjustments.customerVisible, true),
              eq(schema.orderAdjustments.quoteRevision, found.quoteRevision),
            ),
          )
          .orderBy(asc(schema.orderAdjustments.createdAt), asc(schema.orderAdjustments.id)),
    // Tracking numbers appear only once the haul has shipped (D-P3).
    db
      .selectDistinct({ trackingNumber: schema.hauls.trackingNumber, carrierTrackingUrl: schema.hauls.carrierTrackingUrl })
      .from(schema.orderItems)
      .innerJoin(schema.warehouseItems, eq(schema.warehouseItems.orderItemId, schema.orderItems.id))
      .innerJoin(schema.haulItems, eq(schema.haulItems.warehouseItemId, schema.warehouseItems.id))
      .innerJoin(schema.hauls, eq(schema.hauls.id, schema.haulItems.haulId))
      .where(and(eq(schema.orderItems.orderId, found.id), inArray(schema.hauls.status, ["shipped", "in_transit", "arrived", "closed"]))),
    loadSettingsVersion(db),
  ]);

  const reviewed =
    status === "completed" && items.length
      ? new Set(
          (await db.select({ id: schema.reviews.orderItemId }).from(schema.reviews).where(inArray(schema.reviews.orderItemId, items.map((i) => i.id)))).map((r) => r.id),
        )
      : new Set<string>();

  const view = customerStatusView(status, items.map((i) => i.fulfillmentStatus as ItemFulfillmentStatus));
  const estimate = found.quoteRevision === 0;
  const expiresAt = found.quoteExpiresAt;

  const order = PublicOrderView.parse({
    number: found.number,
    status,
    displayLabel: view.displayLabel,
    progressLines: view.progressLines,
    shippingClass: found.shippingClass,
    items: items.map((i) => ({
      id: i.id,
      lineNo: i.lineNo,
      productName: i.productName,
      tierDisplayName: i.tierDisplayName,
      size: i.size,
      colour: i.colour,
      quantity: i.quantity,
      imageKey: i.imageKey,
      unitPriceCents: i.unitPriceCents,
      lineTotalCents: i.lineTotalCents,
      fulfillmentStatus: i.fulfillmentStatus,
      fulfillmentLabel: i.fulfillmentStatus === "pending" && PRE_PAYMENT.includes(status) ? ORDER_STATUS_LABEL[status] : ITEM_STATUS_LABEL[i.fulfillmentStatus as ItemFulfillmentStatus],
      canReview: status === "completed" && ACTIVE_ITEM(i.fulfillmentStatus) && !reviewed.has(i.id),
    })),
    totals: estimate
      ? { subtotalCents: found.estSubtotalCents, logisticsCents: found.estLogisticsCents, adjustmentsCents: 0, totalCents: found.estTotalCents, isEstimate: true }
      : {
          subtotalCents: found.quotedSubtotalCents ?? 0,
          logisticsCents: found.quotedLogisticsCents ?? 0,
          adjustmentsCents: found.adjustmentsTotalCents,
          totalCents: found.quotedTotalCents ?? 0,
          isEstimate: false,
        },
    adjustments: adjustments.map((a) => ({ kind: a.kind, amountCents: a.amountCents, reason: a.reason })),
    quote: estimate
      ? null
      : { revision: found.quoteRevision, expiresAt: expiresAt ? expiresAt.toISOString() : null, canAccept: status === "quote_confirmed" && !!expiresAt && expiresAt.getTime() > Date.now() },
    events: events.filter((e) => e.message).map((e) => ({ at: e.at.toISOString(), message: e.message! })),
    shipments: shipmentRows.flatMap((s) => (s.trackingNumber ? [{ trackingNumber: s.trackingNumber, carrierTrackingUrl: s.carrierTrackingUrl }] : [])),
    createdAt: found.createdAt.toISOString(),
  });

  const copy = settings.data.customerCopy;
  return {
    order,
    payment: status === "awaiting_payment" ? { etransferEmail: copy.etransferEmail, instructions: copy.paymentInstructions } : null,
    pickupDeliveryNote: status === "ready" ? copy.pickupDeliveryNote : null,
  };
}

// ── acceptQuote ─────────────────────────────────────────────────────────────

type AcceptOutcome =
  | { kind: "accepted" }
  | { kind: "not_found" }
  | { kind: "conflict" }
  | { kind: "expired" }
  | { kind: "illegal"; message: string };

export async function acceptQuote(input: unknown, ctx: PublicRequestContext): Promise<ActionResult<{ status: "awaiting_payment" }>> {
  return guard("acceptQuote", async () => {
    const parsed = parseInput(AcceptQuoteInput, input);
    const limit = await rateLimitByIp(RATE_LIMITS.acceptQuote, RATE_LIMITS.acceptQuoteUnknownIp, ctx.ip);
    if (!limit.allowed) return fail("RATE_LIMITED", "Too many attempts. Please try again later.");
    const ipHash = ctx.ip ? hashIp(ctx.ip) : null;

    const outcome = await db.transaction(async (tx): Promise<AcceptOutcome> => {
      const [order] = await tx
        .select({ o: schema.orders })
        .from(schema.orderAccessTokens)
        .innerJoin(schema.orders, eq(schema.orders.id, schema.orderAccessTokens.orderId))
        .where(and(eq(schema.orderAccessTokens.tokenHash, hashToken(parsed.token)), isNull(schema.orderAccessTokens.revokedAt), eq(schema.orders.number, parsed.orderNumber)))
        .for("update", { of: schema.orders })
        .limit(1);
      if (!order) return { kind: "not_found" };
      const o = order.o;
      const status = o.status as OrderStatus;

      // Idempotent double-submit: already accepted at this revision.
      if (status === "awaiting_payment" && o.quoteAcceptedRevision === parsed.revision) return { kind: "accepted" };
      if (status !== "quote_confirmed") {
        return { kind: "illegal", message: status === "quote_expired" ? "This quote has expired. Contact us and we'll prepare a new one." : "This quote can't be accepted right now." };
      }
      if (parsed.revision !== o.quoteRevision) return { kind: "conflict" };
      if (!o.quoteExpiresAt || o.quoteExpiresAt.getTime() <= Date.now()) {
        await expireQuoteTx(tx, { id: o.id, status, quoteRevision: o.quoteRevision }, "customer_attempt");
        return { kind: "expired" };
      }

      const to = assertOrderTransition(status, "accept_quote");
      const now = new Date();
      await tx
        .update(schema.orders)
        .set({ status: to, quoteAcceptedAt: now, quoteAcceptedRevision: o.quoteRevision, quoteAcceptedVia: "tracking_link", updatedAt: now })
        .where(eq(schema.orders.id, o.id));
      await recordOrderEvent(
        tx,
        statusChangeEvent(o.id, status, to, `You accepted quote revision ${o.quoteRevision}. Payment instructions are on this page.`, "customer", null, {
          type: "quote_accepted",
          data: { revision: o.quoteRevision, via: "tracking_link" },
        }),
      );
      await writeSystemAudit(tx, {
        action: "order.quote_accepted",
        entityType: "order",
        entityId: o.id,
        before: { status },
        after: { status: to, revision: o.quoteRevision, via: "tracking_link", quotedTotalCents: o.quotedTotalCents },
        ipHash,
      });
      return { kind: "accepted" };
    });

    switch (outcome.kind) {
      case "accepted":
        return ok({ status: "awaiting_payment" as const });
      case "not_found":
        return fail("NOT_FOUND", GENERIC_NOT_FOUND);
      case "conflict":
        return fail("CONFLICT", "This quote was updated. Please reload the page to review the latest version.");
      case "expired":
        return fail("ILLEGAL_TRANSITION", "This quote has expired. Contact us and we'll prepare a new one.");
      case "illegal":
        return fail("ILLEGAL_TRANSITION", outcome.message);
    }
  });
}

// ── requestTrackingLink ─────────────────────────────────────────────────────

export async function requestTrackingLink(input: unknown, ctx: PublicRequestContext): Promise<ActionResult<{ sent: true }>> {
  return guard("requestTrackingLink", async () => {
    const parsed = parseInput(TrackLookupInput, input);
    if (!(await verifyTurnstile(parsed.turnstileToken, ctx.ip ?? undefined))) return fail("TURNSTILE_FAILED", "We couldn't verify you're human. Please try again.");
    const limit = await rateLimitByIp(RATE_LIMITS.trackLookup, RATE_LIMITS.trackLookupUnknownIp, ctx.ip);
    if (!limit.allowed) return fail("RATE_LIMITED", "Too many requests. Please try again later.");

    const [match] = await db
      .select({ orderId: schema.orders.id })
      .from(schema.orders)
      .innerJoin(schema.customers, eq(schema.customers.id, schema.orders.customerId))
      .where(and(eq(schema.orders.number, parsed.orderNumber), eq(schema.customers.emailNormalized, normalizeEmail(parsed.email))))
      .limit(1);

    if (match) {
      const ipHash = ctx.ip ? hashIp(ctx.ip) : null;
      // The token issue + email run after the response so a match and a miss take the same time for the caller.
      await afterResponse("requestTrackingLink", async () => {
        // Only hashes are stored, so the current link cannot be re-sent: issue a fresh one (D-17: one active token).
        const issued = await db.transaction(async (tx) => {
          const r = await issueOrderToken(tx, match.orderId, "system");
          await recordOrderEvent(tx, { orderId: match.orderId, type: "token_regenerated", message: "Tracking link re-issued after a lookup.", customerVisible: false, actor: "customer" });
          await writeSystemAudit(tx, { action: "order.tracking_link_issued", entityType: "order", entityId: match.orderId, after: { via: "track_lookup" }, ipHash });
          return r;
        });
        await sendOrderEmail({ orderId: match.orderId, template: "tracking_link", keyPart: issued.tokenId, token: issued.token });
      });
    }
    return ok({ sent: true as const });
  });
}

/** Type-checked against the frozen contract. */
export const publicOrderActions: PublicOrderActions = { quoteCart, submitOrderRequest, getOrderPage, acceptQuote, requestTrackingLink };
