import { BRAND_NAME } from "../client/brand";

// Transactional email templates (docs/EMAIL.md) as plain functions returning subject + html + text.
// Rules: customer-safe data only (no costs, suppliers or internal notes); the tracking token can appear only
// in the body link; subjects never carry a token or personal data beyond the order number; every template
// has a text alternative; no tracking pixels. Inputs are already-formatted customer-facing values.

export type EmailContent = { subject: string; html: string; text: string };

export type EmailLine = { name: string; detail: string; quantity: number; lineTotalCents: number };
export type EmailAdjustment = { reason: string; amountCents: number };

type Base = {
  orderNumber: number;
  firstName: string;
  /** Absolute link. With a token for freshly issued links; otherwise the generic /track page. */
  trackingUrl: string;
  /** True when trackingUrl carries a private token (lets the copy say "private link"). */
  linkHasToken: boolean;
};

export const formatCad = (cents: number): string => {
  const abs = Math.abs(cents);
  const s = `$${(abs / 100).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CAD`;
  return cents < 0 ? `-${s}` : s;
};

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const SAFE_URL = /^https?:\/\/[^\s"'<>]+$/;
/** Carrier links come from admin input and are https only, like the tracking page (SECURITY §5). */
const SAFE_CARRIER_URL = /^https:\/\/[^\s"'<>]+$/;

function layout(title: string, bodyHtml: string): string {
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#f6f4f1;font-family:Arial,Helvetica,sans-serif;color:#1a1a1a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:8px;padding:28px">
<tr><td>
<p style="margin:0 0 16px;font-size:13px;color:#666">${escapeHtml(BRAND_NAME)}</p>
<h1 style="margin:0 0 16px;font-size:20px;line-height:1.3">${escapeHtml(title)}</h1>
${bodyHtml}
</td></tr></table></td></tr></table></body></html>`;
}

const p = (html: string) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.5">${html}</p>`;

function button(url: string, label: string): string {
  if (!SAFE_URL.test(url)) return "";
  return `<p style="margin:20px 0"><a href="${escapeHtml(url)}" style="background:#1a1a1a;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:6px;font-size:15px;display:inline-block">${escapeHtml(label)}</a></p>
<p style="margin:0 0 14px;font-size:12px;color:#666;word-break:break-all">${escapeHtml(url)}</p>`;
}

function linesTable(lines: EmailLine[]): string {
  const rows = lines
    .map(
      (l) =>
        `<tr><td style="padding:6px 0;border-bottom:1px solid #eee;font-size:14px">${escapeHtml(l.name)}${l.detail ? `<br><span style="color:#666;font-size:12px">${escapeHtml(l.detail)}</span>` : ""}</td><td style="padding:6px 8px;border-bottom:1px solid #eee;font-size:14px" align="right">${l.quantity}</td><td style="padding:6px 0;border-bottom:1px solid #eee;font-size:14px" align="right">${escapeHtml(formatCad(l.lineTotalCents))}</td></tr>`,
    )
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 14px"><tr><th align="left" style="font-size:12px;color:#666;padding-bottom:4px">Item</th><th align="right" style="font-size:12px;color:#666;padding:0 8px 4px">Qty</th><th align="right" style="font-size:12px;color:#666;padding-bottom:4px">Total</th></tr>${rows}</table>`;
}

function totalsTable(rows: [string, number][]): string {
  const body = rows
    .map(([label, cents], i) => {
      const bold = i === rows.length - 1 ? "font-weight:bold;" : "";
      return `<tr><td style="padding:2px 0;font-size:14px;${bold}">${escapeHtml(label)}</td><td align="right" style="padding:2px 0;font-size:14px;${bold}">${escapeHtml(formatCad(cents))}</td></tr>`;
    })
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 14px">${body}</table>`;
}

const textLines = (lines: EmailLine[]) =>
  lines.map((l) => `- ${l.name}${l.detail ? ` (${l.detail})` : ""} x ${l.quantity}: ${formatCad(l.lineTotalCents)}`).join("\n");

const textTotals = (rows: [string, number][]) => rows.map(([label, cents]) => `${label}: ${formatCad(cents)}`).join("\n");

const linkLine = (b: Base) =>
  b.linkHasToken
    ? "Use your private tracking link below. Anyone with this link can view your order, so please do not share it."
    : "Use the private tracking link from your original confirmation email, or request a fresh link on the Track Order page.";

const linkLabel = (b: Base) => (b.linkHasToken ? "View your order" : "Track your order");

export type OrderRequestReceived = Base & {
  lines: EmailLine[];
  subtotalCents: number;
  logisticsCents: number;
  totalCents: number;
};

export function orderRequestReceived(d: OrderRequestReceived): EmailContent {
  const totals: [string, number][] = [
    ["Product subtotal (estimate)", d.subtotalCents],
    ["Logistics (estimate)", d.logisticsCents],
    ["Estimated total", d.totalCents],
  ];
  const note = "These figures are estimates. We will verify pricing and availability and send you a confirmed quote to accept before any payment is due.";
  return {
    subject: `We received your order request #${d.orderNumber}`,
    html: layout(
      `Thanks, ${d.firstName}. We received your order request.`,
      p(`Order number <strong>#${d.orderNumber}</strong>`) + linesTable(d.lines) + totalsTable(totals) + p(escapeHtml(note)) + p(escapeHtml(linkLine(d))) + button(d.trackingUrl, linkLabel(d)),
    ),
    text: [`Thanks, ${d.firstName}. We received your order request.`, `Order number #${d.orderNumber}`, "", textLines(d.lines), "", textTotals(totals), "", note, "", linkLine(d), d.trackingUrl].join("\n"),
  };
}

export type QuoteConfirmed = Base & {
  revision: number;
  lines: EmailLine[];
  subtotalCents: number;
  logisticsCents: number;
  adjustments: EmailAdjustment[];
  totalCents: number;
  /** Formatted date, e.g. "Oct 29, 2026". */
  expiresOn: string | null;
};

export function quoteConfirmed(d: QuoteConfirmed): EmailContent {
  const totals: [string, number][] = [
    ["Product subtotal", d.subtotalCents],
    ["Logistics", d.logisticsCents],
    ...d.adjustments.map((a): [string, number] => [a.reason, a.amountCents]),
    ["Quote total", d.totalCents],
  ];
  const expiry = d.expiresOn ? `This quote is valid until ${d.expiresOn}.` : "";
  const action = "Open your order page to review and accept the quote. Payment instructions follow once you accept.";
  return {
    subject: d.revision > 1 ? `Updated quote for order #${d.orderNumber}` : `Your quote for order #${d.orderNumber} is ready`,
    html: layout(
      d.revision > 1 ? "Your quote has been updated" : "Your quote is ready",
      p(`Order <strong>#${d.orderNumber}</strong>, quote revision ${d.revision}`) +
        linesTable(d.lines) +
        totalsTable(totals) +
        (expiry ? p(escapeHtml(expiry)) : "") +
        p(escapeHtml(action)) +
        p(escapeHtml(linkLine(d))) +
        button(d.trackingUrl, d.linkHasToken ? "Review and accept quote" : "Track your order"),
    ),
    text: [
      d.revision > 1 ? "Your quote has been updated." : "Your quote is ready.",
      `Order #${d.orderNumber}, quote revision ${d.revision}`,
      "",
      textLines(d.lines),
      "",
      textTotals(totals),
      ...(expiry ? ["", expiry] : []),
      "",
      action,
      linkLine(d),
      d.trackingUrl,
    ].join("\n"),
  };
}

export type PaymentReceived = Base & { amountCents: number };

export function paymentReceived(d: PaymentReceived): EmailContent {
  const batch = "Standard orders are consolidated into regular China purchasing batches, typically every 7-14 days, to help keep shipping costs lower.";
  return {
    subject: `Payment received for order #${d.orderNumber}`,
    html: layout(
      "Payment received. Thank you.",
      p(`We received your payment of <strong>${escapeHtml(formatCad(d.amountCents))}</strong> for order <strong>#${d.orderNumber}</strong>.`) +
        p(escapeHtml(batch)) +
        p(escapeHtml(linkLine(d))) +
        button(d.trackingUrl, linkLabel(d)),
    ),
    text: ["Payment received. Thank you.", `We received your payment of ${formatCad(d.amountCents)} for order #${d.orderNumber}.`, "", batch, "", linkLine(d), d.trackingUrl].join("\n"),
  };
}

export type TrackingLink = Base;

export function trackingLink(d: TrackingLink): EmailContent {
  const intro = `Here is the private tracking link for order #${d.orderNumber}. Any earlier link for this order no longer works.`;
  return {
    subject: `Your tracking link for order #${d.orderNumber}`,
    html: layout("Your tracking link", p(escapeHtml(intro)) + p(escapeHtml(linkLine(d))) + button(d.trackingUrl, linkLabel(d))),
    text: ["Your tracking link", intro, "", linkLine(d), d.trackingUrl].join("\n"),
  };
}

export type StatusUpdate = Base & {
  /** Short heading, e.g. "Order cancelled". */
  heading: string;
  /** Customer-facing message. */
  message: string;
};

export function statusUpdate(d: StatusUpdate): EmailContent {
  return {
    subject: `Update on order #${d.orderNumber}: ${d.heading}`,
    html: layout(d.heading, p(`Order <strong>#${d.orderNumber}</strong>`) + p(escapeHtml(d.message).replace(/\n/g, "<br>")) + p(escapeHtml(linkLine(d))) + button(d.trackingUrl, linkLabel(d))),
    text: [d.heading, `Order #${d.orderNumber}`, "", d.message, "", linkLine(d), d.trackingUrl].join("\n"),
  };
}

export type OrderReady = Base & { pickupDeliveryNote: string };

export function orderReady(d: OrderReady): EmailContent {
  return {
    subject: `Order #${d.orderNumber} is ready`,
    html: layout(
      "Your order is ready",
      p(`Order <strong>#${d.orderNumber}</strong> has arrived and is ready for pickup or delivery.`) + p(escapeHtml(d.pickupDeliveryNote)) + p(escapeHtml(linkLine(d))) + button(d.trackingUrl, linkLabel(d)),
    ),
    text: ["Your order is ready", `Order #${d.orderNumber} has arrived and is ready for pickup or delivery.`, d.pickupDeliveryNote, "", linkLine(d), d.trackingUrl].join("\n"),
  };
}

export type HaulShipped = Base & {
  /** Carrier tracking number once known (D-P3); null when the parcel shipped before one was issued. */
  trackingNumber: string | null;
  /** Optional https link to the carrier's tracking page. */
  carrierTrackingUrl: string | null;
  /** Customer-facing progress, e.g. "2 of 3 items are in international transit." */
  progress: string;
};

export function haulShipped(d: HaulShipped): EmailContent {
  const tracking = d.trackingNumber ? `Tracking number: ${d.trackingNumber}` : "A tracking number will be added to your order page as soon as the carrier issues one.";
  const carrier = d.carrierTrackingUrl && SAFE_CARRIER_URL.test(d.carrierTrackingUrl) ? `Carrier tracking: ${d.carrierTrackingUrl}` : "";
  return {
    subject: `Your items for order #${d.orderNumber} have shipped`,
    html: layout(
      "Your items are on their way",
      p(`Items from order <strong>#${d.orderNumber}</strong> have shipped internationally.`) +
        p(escapeHtml(d.progress)) +
        p(escapeHtml(tracking)) +
        (carrier ? p(escapeHtml(carrier)) : "") +
        p(escapeHtml(linkLine(d))) +
        button(d.trackingUrl, linkLabel(d)),
    ),
    text: ["Your items are on their way", `Items from order #${d.orderNumber} have shipped internationally.`, d.progress, tracking, ...(carrier ? [carrier] : []), "", linkLine(d), d.trackingUrl].join("\n"),
  };
}

export type ReviewRequest = Base;

export function reviewRequest(d: ReviewRequest): EmailContent {
  const ask = "Your order is complete. If you have a moment, please tell other shoppers how your items turned out. Open your order page and review each item; photos are welcome.";
  return {
    subject: `How did order #${d.orderNumber} turn out?`,
    html: layout("Tell us how it went", p(`Order <strong>#${d.orderNumber}</strong> is complete. Thank you, ${escapeHtml(d.firstName)}.`) + p(escapeHtml(ask)) + p(escapeHtml(linkLine(d))) + button(d.trackingUrl, "Review your items")),
    text: ["Tell us how it went", `Order #${d.orderNumber} is complete. Thank you, ${d.firstName}.`, ask, "", linkLine(d), d.trackingUrl].join("\n"),
  };
}

export type CustomRequestReceived = {
  firstName: string;
  reference: string;
  itemName: string;
  /** Human wording for the customer's preferred channel, e.g. "email" or "WhatsApp". */
  contactChannel: string;
};

/** No tracking link: a custom request has no order yet. Customer-supplied text is escaped in HTML. */
export function customRequestReceived(d: CustomRequestReceived): EmailContent {
  const intro = `Thanks, ${d.firstName}. We received your item request and will look for a lawful, reliable source.`;
  const next = `We will contact you via ${d.contactChannel} once we have an update or need more detail.`;
  return {
    subject: `We received your item request ${d.reference}`,
    html: layout(
      "We received your item request",
      p(escapeHtml(intro)) + p(`Reference <strong>${escapeHtml(d.reference)}</strong>: ${escapeHtml(d.itemName)}`) + p(escapeHtml(next)),
    ),
    text: ["We received your item request", intro, "", `Reference ${d.reference}: ${d.itemName}`, "", next].join("\n"),
  };
}
