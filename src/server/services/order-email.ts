import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import type { EmailTemplate } from "@/contracts/enums";
import { db, schema } from "@/db/client";
import { sha256Hex } from "@/lib/crypto";
import { getEmailSender } from "@/lib/email";
import * as templates from "@/lib/email/templates";
import type { EmailContent, EmailLine } from "@/lib/email/templates";
import { serverEnv } from "@/lib/env";
import { logger } from "@/lib/logger";
import { currentTrackingPath } from "./order-log";
import { loadSettingsVersion } from "./pricing";

// Transactional email for orders (docs/EMAIL.md, D-28). Always called AFTER the business transaction
// commits. Never throws: a failure is logged and recorded in email_log with status `failed` and can be
// retried from admin. Idempotency key `{template}:{orderId}:{keyPart}` is unique in email_log, so a
// duplicate send is skipped; a failed one is retried on the same key.
//
// Every email carries the working private link (D-D17): the raw token is read back from the encrypted
// token_ciphertext of the active token at send time. A token issued before encryption existed (no
// ciphertext) falls back to the generic Track Order page wording.

export type OrderEmailTemplate = Extract<EmailTemplate, "order_request_received" | "quote_confirmed" | "payment_received" | "tracking_link" | "status_update" | "order_ready" | "haul_shipped" | "review_request">;

export type SendOrderEmail = {
  orderId: string;
  template: OrderEmailTemplate;
  /** Last part of the idempotency key: quote revision, target status, token id or event id. */
  keyPart: string;
  /** Raw token, only when one was just issued. */
  token?: string;
  /** payment_received */
  amountCents?: number;
  /** status_update */
  heading?: string;
  message?: string;
  /** haul_shipped */
  trackingNumber?: string | null;
  carrierTrackingUrl?: string | null;
  /** haul_shipped: customer-facing progress sentence. */
  progress?: string;
  /** Admin-triggered resend: an already-sent email is sent again under a fresh key. */
  resend?: boolean;
};

export type SendOrderEmailResult = { status: "sent" | "skipped" | "failed" | "duplicate"; reason?: string };

const DATE = new Intl.DateTimeFormat("en-CA", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

export const absoluteUrl = (path: string): string => new URL(path, serverEnv().APP_BASE_URL).toString();

async function buildContent(opts: SendOrderEmail): Promise<{ to: string | null; content: EmailContent | null }> {
  const [row] = await db
    .select({ order: schema.orders })
    .from(schema.orders)
    .where(eq(schema.orders.id, opts.orderId));
  if (!row) return { to: null, content: null };
  const { order } = row;
  // D-D18: always the contact details submitted with THIS order, never the (shared) customer record.
  const email = order.contactEmail;
  const firstName = order.contactFirstName ?? "there";
  if (!email) return { to: null, content: null };

  const path = opts.token ? `/order/${order.number}?t=${opts.token}` : await currentTrackingPath(db, order.id);
  const base = {
    orderNumber: order.number,
    firstName,
    trackingUrl: path ? absoluteUrl(path) : absoluteUrl("/track"),
    linkHasToken: Boolean(path),
  };

  const items = await db
    .select()
    .from(schema.orderItems)
    .where(eq(schema.orderItems.orderId, order.id))
    .orderBy(asc(schema.orderItems.lineNo));
  const lines: EmailLine[] = items
    .filter((i) => i.fulfillmentStatus !== "cancelled" && i.fulfillmentStatus !== "refunded")
    .map((i) => ({
      name: i.productName,
      detail: [i.tierDisplayName, i.size, i.colour].filter(Boolean).join(" · "),
      quantity: i.quantity,
      lineTotalCents: i.lineTotalCents,
    }));

  switch (opts.template) {
    case "order_request_received":
      return {
        to: email,
        content: templates.orderRequestReceived({ ...base, lines, subtotalCents: order.estSubtotalCents, logisticsCents: order.estLogisticsCents, totalCents: order.estTotalCents }),
      };
    case "quote_confirmed": {
      const adjustments = await db
        .select({ reason: schema.orderAdjustments.reason, amountCents: schema.orderAdjustments.amountCents })
        .from(schema.orderAdjustments)
        .where(
          and(
            eq(schema.orderAdjustments.orderId, order.id),
            eq(schema.orderAdjustments.quoteRevision, order.quoteRevision),
            eq(schema.orderAdjustments.customerVisible, true),
          ),
        )
        .orderBy(asc(schema.orderAdjustments.createdAt));
      return {
        to: email,
        content: templates.quoteConfirmed({
          ...base,
          revision: order.quoteRevision,
          lines,
          subtotalCents: order.quotedSubtotalCents ?? 0,
          logisticsCents: order.quotedLogisticsCents ?? 0,
          adjustments,
          totalCents: order.quotedTotalCents ?? 0,
          expiresOn: order.quoteExpiresAt ? `${DATE.format(order.quoteExpiresAt)} UTC` : null,
        }),
      };
    }
    case "payment_received":
      return { to: email, content: templates.paymentReceived({ ...base, amountCents: opts.amountCents ?? 0 }) };
    case "tracking_link":
      return { to: email, content: templates.trackingLink(base) };
    case "status_update":
      return { to: email, content: templates.statusUpdate({ ...base, heading: opts.heading ?? "Order update", message: opts.message ?? "" }) };
    case "haul_shipped":
      return {
        to: email,
        content: templates.haulShipped({ ...base, trackingNumber: opts.trackingNumber ?? null, carrierTrackingUrl: opts.carrierTrackingUrl ?? null, progress: opts.progress ?? "" }),
      };
    case "review_request":
      return { to: email, content: templates.reviewRequest(base) };
    case "order_ready": {
      const settings = await loadSettingsVersion(db);
      return { to: email, content: templates.orderReady({ ...base, pickupDeliveryNote: settings.data.customerCopy.pickupDeliveryNote }) };
    }
  }
}

/** Sends one order email after commit; see the module comment for the failure and idempotency rules. */
export async function sendOrderEmail(opts: SendOrderEmail): Promise<SendOrderEmailResult> {
  const baseKey = `${opts.template}:${opts.orderId}:${opts.keyPart}`;
  try {
    const { to, content } = await buildContent(opts);
    const toHash = to ? sha256Hex(to.trim().toLowerCase()) : "none";

    let key = baseKey;
    let logId: string | undefined;
    for (let attempt = 0; attempt < 2 && !logId; attempt++) {
      const [inserted] = await db
        .insert(schema.emailLog)
        .values({ template: opts.template, orderId: opts.orderId, toEmailHash: toHash, idempotencyKey: key, status: to && content ? "queued" : "skipped", error: to ? null : "No email address on file." })
        .onConflictDoNothing()
        .returning({ id: schema.emailLog.id });
      if (inserted) {
        logId = inserted.id;
        break;
      }
      const [existing] = await db
        .select({ id: schema.emailLog.id, status: schema.emailLog.status })
        .from(schema.emailLog)
        .where(eq(schema.emailLog.idempotencyKey, key));
      if (existing?.status === "failed") {
        logId = existing.id; // retry on the same key
        await db.update(schema.emailLog).set({ status: "queued", error: null }).where(eq(schema.emailLog.id, existing.id));
        break;
      }
      if (!opts.resend) return { status: "duplicate" };
      key = `${baseKey}:resend:${randomUUID().slice(0, 8)}`;
    }
    if (!logId) return { status: "duplicate" };

    if (!to || !content) return { status: "skipped", reason: "no email address" };

    try {
      const result = await getEmailSender().send({ to, subject: content.subject, html: content.html, text: content.text, idempotencyKey: key, template: opts.template });
      await db
        .update(schema.emailLog)
        .set({ status: result.status === "sent" ? "sent" : "skipped", resendId: result.providerId, error: null })
        .where(eq(schema.emailLog.id, logId));
      return { status: result.status === "sent" ? "sent" : "skipped" };
    } catch (e) {
      const name = e instanceof Error ? e.message.slice(0, 200) : "send failed";
      await db.update(schema.emailLog).set({ status: "failed", error: name }).where(eq(schema.emailLog.id, logId));
      logger.error("order email failed", { template: opts.template, orderId: opts.orderId, error: name });
      return { status: "failed", reason: "send failed" };
    }
  } catch (e) {
    logger.error("order email could not be prepared", { template: opts.template, orderId: opts.orderId, error: e instanceof Error ? e.message : "unknown" });
    return { status: "failed", reason: "prepare failed" };
  }
}

/** Failed email_log rows for an order (admin retry list). */
export async function listOrderEmails(orderId: string) {
  return db
    .select({
      id: schema.emailLog.id,
      template: schema.emailLog.template,
      status: schema.emailLog.status,
      error: schema.emailLog.error,
      idempotencyKey: schema.emailLog.idempotencyKey,
      createdAt: schema.emailLog.createdAt,
    })
    .from(schema.emailLog)
    .where(eq(schema.emailLog.orderId, orderId))
    .orderBy(asc(schema.emailLog.createdAt));
}
