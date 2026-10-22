import type { AcceptQuoteInput, OrderRequestInput, QuoteCartInput, TrackLookupInput } from "./inputs";
import type { CartQuote, PublicOrderView } from "./public";
import type { ActionResult } from "./results";

// M4 customer flows (docs/API.md §3). backend-builder implements the services in
// src/server/services and the read in src/server/public; frontend-builder exposes them
// through Server Actions in src/app/(store)/**/actions.ts and src/app/order/**/actions.ts
// that only (1) read the client IP / headers, (2) call these functions, (3) redirect or
// return the ActionResult. Inputs are `unknown` because every function Zod-parses itself.

/** Request context the action layer passes in (never trusted for authorization). */
export type PublicRequestContext = {
  /** Client IP as resolved by src/lib/request (used only for rate limiting, hashed). */
  ip: string | null;
};

export type SubmitOrderResult = {
  orderNumber: number;
  /** Relative path `/order/{number}?t={token}` — the only place the raw token appears besides the email. */
  trackingPath: string;
};

export type PaymentInstructions = {
  /** Interac e-Transfer recipient; empty string until the owner sets it (D-D11). */
  etransferEmail: string;
  instructions: string;
};

/** Tracking page payload: the order view plus copy that depends on status. */
export type OrderPageData = {
  order: PublicOrderView;
  /** Present while awaiting_payment. */
  payment: PaymentInstructions | null;
  /** Shown once ready (D-D4). */
  pickupDeliveryNote: string | null;
};

export type PublicOrderActions = {
  /** Read-only re-pricing of a cart (QuoteCartInput). Never throws for bad lines — they come back flagged. */
  quoteCart(input: unknown): Promise<ActionResult<CartQuote>>;
  /** OrderRequestInput: Turnstile + rate limit → re-price → customer upsert → order/items/token/event in one tx → email after commit. */
  submitOrderRequest(input: unknown, ctx: PublicRequestContext): Promise<ActionResult<SubmitOrderResult>>;
  /** Token-gated read. Returns null for every failure mode (wrong/revoked/other-order token, unknown number) → caller renders 404. */
  getOrderPage(orderNumber: number, token: string): Promise<OrderPageData | null>;
  /** AcceptQuoteInput. Wrong token etc. → NOT_FOUND; stale revision → CONFLICT; expired → ILLEGAL_TRANSITION. */
  acceptQuote(input: unknown, ctx: PublicRequestContext): Promise<ActionResult<{ status: "awaiting_payment" }>>;
  /** TrackLookupInput. Always ok (generic response) unless validation/Turnstile/rate limit fails. */
  requestTrackingLink(input: unknown, ctx: PublicRequestContext): Promise<ActionResult<{ sent: true }>>;
};

// M5 custom item requests. Images are uploaded first, one per request, to
// POST /api/uploads/request-image (multipart field `file`, plus `turnstileToken` on the
// first upload is NOT required — the route is rate limited per IP), which responds
// `{ ok: true, uploadId }` or `{ ok: false, error: { code, message } }`. The ids go into
// CustomRequestInput.imageUploadIds; unattached uploads expire after 1 hour.
export type UploadResponse = { ok: true; uploadId: string } | { ok: false; error: { code: string; message: string } };

export type PublicCustomRequestActions = {
  /** CustomRequestInput: Turnstile + rate limit → customer upsert → request + images in one tx → email after commit. */
  submitCustomRequest(input: unknown, ctx: PublicRequestContext): Promise<ActionResult<{ reference: string }>>;
};

// M7 reviews. Review photos upload to POST /api/uploads/review-image (multipart `file`,
// `orderNumber`, `token`) → UploadResponse; the route validates the token like the page.
export type PublicReviewActions = {
  /**
   * ReviewInput: token + order completed + item belongs to order + item not cancelled/refunded
   * + no existing review → pending review (display name per D-P9). Any token/ownership
   * failure → NOT_FOUND; already reviewed → CONFLICT.
   */
  submitReview(input: unknown, ctx: PublicRequestContext): Promise<ActionResult<{ status: "pending" }>>;
};

// Re-exported for convenience of implementers.
export type { AcceptQuoteInput, OrderRequestInput, QuoteCartInput, TrackLookupInput };
