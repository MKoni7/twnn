import { z } from "zod";
import { BUDGET_BUCKET, FIT_FEEDBACK, PREFERRED_CONTACT } from "./enums";
import { SettingsSchema } from "./settings";

// Input schemas for Server Actions (docs/API.md §3–4, docs/SECURITY.md §5).
// Public inputs are strict: unknown keys — including any price or total — are rejected.
// Clients send IDs and quantities only; the server prices everything.

/** Engineering limits (PROPOSED D-P8); change here, not in callers. */
export const LIMITS = {
  quantityMin: 1,
  quantityMax: 20,
  cartLinesMax: 50,
  imagesPerSubmissionMax: 6,
  imageBytesMax: 4 * 1024 * 1024,
  importBytesMax: 10 * 1024 * 1024,
  importRowsMax: 5000,
  noteMax: 2000,
  reviewTextMax: 2000,
  nameMax: 80,
} as const;

const text = (max: number) => z.string().trim().max(max);
const requiredText = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v === "" ? undefined : v));

/** Raw phone as typed; the server normalizes to E.164 (D-26). */
const phone = z.string().trim().regex(/^\+?[\d\s().-]{7,20}$/, "Enter a valid phone number");
const httpsUrl = z.url({ protocol: /^https$/, hostname: z.regexes.domain }).max(2000);

export const TurnstileToken = z.string().min(1).max(4096);
/** base64url of 32 random bytes (docs/SECURITY.md §4). */
export const OrderToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
/** Public order numbers start at 1001 (order_number_seq). */
export const OrderNumber = z.coerce.number().int().min(1001).max(Number.MAX_SAFE_INTEGER);

export const CartLineInput = z.strictObject({
  productId: z.uuid(),
  tierId: z.uuid(),
  variantId: z.uuid(),
  quantity: z.number().int().min(LIMITS.quantityMin).max(LIMITS.quantityMax),
});

export const QuoteCartInput = z.strictObject({
  lines: z.array(CartLineInput).min(1).max(LIMITS.cartLinesMax),
});

export const ContactInput = z
  .strictObject({
    firstName: requiredText(LIMITS.nameMax),
    lastName: requiredText(LIMITS.nameMax),
    email: z.email().max(254).optional(),
    phone: phone.optional(),
    preferredContact: PREFERRED_CONTACT.schema,
    instagram: optionalText(60),
  })
  .refine((c) => c.email || c.phone, { message: "Provide an email or a phone number", path: ["email"] })
  .refine((c) => c.preferredContact !== "email" || c.email, { message: "Email is required for email contact", path: ["email"] })
  .refine((c) => c.preferredContact === "email" || c.phone, { message: "Phone is required for SMS/WhatsApp", path: ["phone"] });

export const OrderRequestInput = z.strictObject({
  lines: z.array(CartLineInput).min(1).max(LIMITS.cartLinesMax),
  contact: ContactInput,
  customerNote: optionalText(LIMITS.noteMax),
  /** "I need this urgently" note only — priority shipping is admin-set until D-O8 is decided. */
  urgent: z.boolean().default(false),
  turnstileToken: TurnstileToken,
});

export const CustomRequestInput = z.strictObject({
  contact: ContactInput,
  itemName: requiredText(200),
  link: httpsUrl.optional(),
  categoryId: z.uuid().optional(),
  size: optionalText(40),
  colour: optionalText(40),
  qualityPreference: optionalText(200),
  budgetBucket: BUDGET_BUCKET.schema,
  notes: optionalText(LIMITS.noteMax),
  /** Opaque ids returned by POST /api/uploads/request-image. */
  imageUploadIds: z.array(z.uuid()).max(LIMITS.imagesPerSubmissionMax).default([]),
  turnstileToken: TurnstileToken,
});

export const TrackLookupInput = z.strictObject({
  orderNumber: OrderNumber,
  email: z.email().max(254),
  turnstileToken: TurnstileToken,
});

export const AcceptQuoteInput = z.strictObject({
  orderNumber: OrderNumber,
  token: OrderToken,
  revision: z.number().int().min(1),
});

const rating = z.number().int().min(1).max(5);
export const ReviewInput = z.strictObject({
  orderNumber: OrderNumber,
  token: OrderToken,
  orderItemId: z.uuid(),
  stars: rating,
  qualityRating: rating,
  valueRating: rating,
  fitFeedback: FIT_FEEDBACK.schema,
  text: text(LIMITS.reviewTextMax),
  imageUploadIds: z.array(z.uuid()).max(LIMITS.imagesPerSubmissionMax).default([]),
});

// ── Admin inputs (all admin actions also call requireAdmin()) ───────────────

export const AdminLoginInput = z.strictObject({
  email: z.email().max(254),
  password: z.string().min(1).max(256),
  turnstileToken: TurnstileToken,
  /** Relative admin path to return to; anything else is ignored. */
  next: z
    .string()
    .regex(/^\/admin(\/[\w\-/]*)?$/)
    .optional(),
});

export const SaveSettingsInput = z.strictObject({
  data: SettingsSchema,
  note: requiredText(500),
});

// ── Storefront query (searchParams → validated filters; M3) ─────────────────

export const PRODUCT_SORTS = ["newest", "price_asc", "price_desc"] as const;
const boolParam = z.union([z.boolean(), z.enum(["1", "true", "0", "false"]).transform((v) => v === "1" || v === "true")]);

export const ProductListQuery = z.object({
  category: z.string().regex(/^[a-z0-9-]{1,80}$/).optional(),
  audience: z.enum(["men", "women", "unisex"]).optional(),
  minPrice: z.coerce.number().int().min(0).max(100000).optional(),
  maxPrice: z.coerce.number().int().min(0).max(100000).optional(),
  size: z.string().trim().max(20).optional(),
  verified: boolParam.optional(),
  q: z.string().trim().max(100).optional(),
  sort: z.enum(PRODUCT_SORTS).default("newest"),
  page: z.coerce.number().int().min(1).max(500).default(1),
});
// Unknown search params are ignored (not strict) so shared links never 400.

// ── Admin catalogue inputs (M3). Money is typed by admins as decimal text and
// converted to cents/fen server-side via src/domain/money. ─────────────────

/** CAD dollars as typed, e.g. "12" or "12.50". */
export const CadAmountInput = z.string().trim().regex(/^\d{1,7}(\.\d{1,2})?$/, "Enter an amount like 12.50");
/** CNY as typed, e.g. "130" or "7777.77". */
export const CnyAmountInput = z.string().trim().regex(/^\d{1,7}(\.\d{1,2})?$/, "Enter an amount like 130.00");
const slugText = z.string().trim().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Lowercase letters, numbers and dashes").max(120);
const optionalHttpsUrl = z.union([z.literal(""), httpsUrl]).optional();
const gramsInput = z.coerce.number().int().min(1).max(50000);

export const CategoryInput = z.strictObject({
  id: z.uuid().optional(),
  parentId: z.uuid().nullable(),
  name: requiredText(80),
  slug: slugText,
  sortOrder: z.coerce.number().int().min(0).max(10000).default(0),
  defaultWeightG: gramsInput.nullable(),
  defaultBulkClass: z.enum(["compact", "normal", "bulky"]).nullable(),
  active: z.boolean().default(true),
});

export const SupplierInput = z.strictObject({
  id: z.uuid().optional(),
  name: requiredText(120),
  platform: z.enum(["yupoo", "taobao", "weidian", "1688", "direct", "other"]),
  contact: optionalText(200),
  url: optionalHttpsUrl,
  specialization: optionalText(200),
  reliability: z.coerce.number().int().min(1).max(5).nullable(),
  processingSpeedDays: z.coerce.number().int().min(0).max(365).nullable(),
  domesticShippingNotes: optionalText(LIMITS.noteMax),
  qualityNotes: optionalText(LIMITS.noteMax),
  notes: optionalText(LIMITS.noteMax),
});

export const ProductInput = z.strictObject({
  id: z.uuid().optional(),
  name: requiredText(160),
  slug: slugText,
  description: optionalText(5000),
  categoryId: z.uuid(),
  audience: z.enum(["men", "women", "unisex"]),
  brand: optionalText(80),
  isVerifiedQuality: z.boolean().default(false),
  internal: z.strictObject({
    estimatedWeightG: gramsInput.nullable(),
    bulkClass: z.enum(["compact", "normal", "bulky"]),
    shippingClass: z.enum(["standard", "priority_only"]).default("standard"),
    boxRemoval: z.boolean().default(false),
    notes: optionalText(LIMITS.noteMax),
  }),
});

export const TierInput = z.strictObject({
  id: z.uuid().optional(),
  productId: z.uuid(),
  code: z.string().trim().regex(/^[a-z0-9_]{1,40}$/),
  displayName: requiredText(80),
  description: optionalText(1000),
  isCustomerFacing: z.boolean(),
  sortOrder: z.coerce.number().int().min(0).max(1000).default(0),
  active: z.boolean().default(true),
  pricing: z.strictObject({
    valueTier: z.enum(["basic", "standard", "strong_value", "premium_opportunity"]),
    comparableRetail: CadAmountInput.nullable(),
    manualOverridePrice: CadAmountInput.nullable(),
    overrideReason: optionalText(500),
  }),
});

export const SourceInput = z.strictObject({
  id: z.uuid().optional(),
  tierId: z.uuid(),
  supplierId: z.uuid(),
  role: z.enum(["primary", "backup"]),
  sourceUrl: optionalHttpsUrl,
  platform: z.enum(["yupoo", "taobao", "weidian", "1688", "direct", "other"]),
  costCny: CnyAmountInput,
  estimatedDomesticCny: CnyAmountInput,
  notes: optionalText(LIMITS.noteMax),
  active: z.boolean().default(true),
});

export const GenerateVariantsInput = z.strictObject({
  productId: z.uuid(),
  sizes: z.array(requiredText(20)).max(30),
  colours: z.array(requiredText(40)).max(30),
});

export const VariantUpdateInput = z.strictObject({
  id: z.uuid(),
  availability: z.enum(["available", "check_availability", "unavailable"]),
  weightOverrideG: gramsInput.nullable(),
  sortOrder: z.coerce.number().int().min(0).max(1000),
  active: z.boolean(),
});

export const ProductImageAttachInput = z.strictObject({
  productId: z.uuid(),
  /** Id returned by POST /api/uploads/public-image. */
  uploadId: z.uuid(),
  alt: requiredText(200),
  tierId: z.uuid().nullable(),
  colour: optionalText(40),
});

export const ProductStatusInput = z.strictObject({
  productId: z.uuid(),
  status: z.enum(["draft", "active", "inactive", "archived"]),
});

export const AttestBrandInput = z.strictObject({
  productId: z.uuid(),
  /** Admin confirms the branded goods are genuine/authorized (D-21). */
  confirm: z.literal(true),
});

export const ShippingRouteInput = z.strictObject({
  id: z.uuid().optional(),
  name: requiredText(120),
  routeClass: z.enum(["economy", "standard_air", "priority"]),
  active: z.boolean().default(true),
  notes: optionalText(LIMITS.noteMax),
});

export const ApplyRepricingInput = z.strictObject({
  /** The settings version the admin previewed; rejected with CONFLICT if no longer current. */
  settingsVersionId: z.coerce.number().int().positive(),
});

// ── Admin order inputs (M4). Every action re-reads the order and validates state
// server-side; `expectedRevision` / `expectedUpdatedAt` guard against stale edits. ──

const orderId = z.uuid();

export const QuoteLineEdit = z.strictObject({
  orderItemId: z.uuid(),
  quantity: z.number().int().min(LIMITS.quantityMin).max(LIMITS.quantityMax),
  /** Admin-set unit price (CAD). Null keeps the engine/materialized price. */
  unitPrice: CadAmountInput.nullable(),
  /** Remove the line from the quote (marks the item cancelled before payment). */
  remove: z.boolean().default(false),
});

export const QuoteAdjustmentEdit = z.strictObject({
  id: z.uuid().optional(),
  kind: z.enum(["discount", "fee", "refund", "other"]),
  /** Signed CAD text, e.g. "-5.00" for a discount. */
  amount: z.string().trim().regex(/^-?\d{1,7}(\.\d{1,2})?$/),
  reason: requiredText(300),
  customerVisible: z.boolean().default(true),
});

export const UpdateQuoteInput = z.strictObject({
  orderId,
  expectedRevision: z.number().int().min(0),
  lines: z.array(QuoteLineEdit).max(LIMITS.cartLinesMax),
  shippingClass: z.enum(["standard", "priority"]),
  /** Customer logistics charge (CAD). Standard: engine estimate by default; priority: admin-entered. */
  logistics: CadAmountInput,
  /** For priority: actual route cost and the multiplier used (audit). */
  priorityRouteCost: CadAmountInput.nullable().default(null),
  priorityMultiplier: z.string().regex(/^\d(\.\d{1,4})?$/).nullable().default(null),
  adjustments: z.array(QuoteAdjustmentEdit).max(20),
  adminNotes: optionalText(LIMITS.noteMax),
});

export const ConfirmQuoteInput = z.strictObject({
  orderId,
  expectedRevision: z.number().int().min(0),
  sendEmail: z.boolean().default(true),
});

export const RecordAcceptanceInput = z.strictObject({
  orderId,
  revision: z.number().int().min(1),
  note: requiredText(500),
});

export const RecordPaymentInput = z.strictObject({
  orderId,
  amount: CadAmountInput,
  method: z.enum(["etransfer", "cash", "other"]),
  reference: optionalText(120),
  /** ISO date-time the money was received; defaults to now server-side. */
  receivedAt: z.iso.datetime({ offset: true }).optional(),
  notes: optionalText(500),
  sendEmail: z.boolean().default(true),
});

export const AddOrderNoteInput = z.strictObject({
  orderId,
  message: requiredText(1000),
  customerVisible: z.boolean(),
  sendEmail: z.boolean().default(false),
});

export const CancelOrderInput = z.strictObject({
  orderId,
  reason: requiredText(500),
  sendEmail: z.boolean().default(true),
});

export const OrderTransitionInput = z.strictObject({
  orderId,
  action: z.enum(["mark_ready", "complete", "reissue_quote"]),
  sendEmail: z.boolean().default(true),
  /** complete: proceed even when actual-profit inputs are missing (stored as incomplete). */
  allowIncomplete: z.boolean().default(false),
});

export const CancelItemInput = z.strictObject({
  orderItemId: z.uuid(),
  reason: requiredText(500),
  /** Refund amount (CAD) creating a negative `refund` adjustment and moving the item to refunded. */
  refundAmount: CadAmountInput.nullable().default(null),
});

export const TokenActionInput = z.strictObject({
  orderId,
  action: z.enum(["regenerate", "revoke"]),
  /** regenerate: email the new link to the customer. */
  sendEmail: z.boolean().default(false),
});

export const SetDeliveryMethodInput = z.strictObject({
  orderId,
  deliveryMethod: z.enum(["pickup", "delivery", "undecided"]),
});

export type QuoteLineEdit = z.infer<typeof QuoteLineEdit>;
export type QuoteAdjustmentEdit = z.infer<typeof QuoteAdjustmentEdit>;
export type UpdateQuoteInput = z.infer<typeof UpdateQuoteInput>;
export type ConfirmQuoteInput = z.infer<typeof ConfirmQuoteInput>;
export type RecordAcceptanceInput = z.infer<typeof RecordAcceptanceInput>;
export type RecordPaymentInput = z.infer<typeof RecordPaymentInput>;
export type AddOrderNoteInput = z.infer<typeof AddOrderNoteInput>;
export type CancelOrderInput = z.infer<typeof CancelOrderInput>;
export type OrderTransitionInput = z.infer<typeof OrderTransitionInput>;
export type CancelItemInput = z.infer<typeof CancelItemInput>;
export type TokenActionInput = z.infer<typeof TokenActionInput>;
export type SetDeliveryMethodInput = z.infer<typeof SetDeliveryMethodInput>;
export type ProductListQuery = z.infer<typeof ProductListQuery>;
export type CategoryInput = z.infer<typeof CategoryInput>;
export type SupplierInput = z.infer<typeof SupplierInput>;
export type ProductInput = z.infer<typeof ProductInput>;
export type TierInput = z.infer<typeof TierInput>;
export type SourceInput = z.infer<typeof SourceInput>;
export type GenerateVariantsInput = z.infer<typeof GenerateVariantsInput>;
export type VariantUpdateInput = z.infer<typeof VariantUpdateInput>;
export type ProductImageAttachInput = z.infer<typeof ProductImageAttachInput>;
export type ProductStatusInput = z.infer<typeof ProductStatusInput>;
export type AttestBrandInput = z.infer<typeof AttestBrandInput>;
export type ShippingRouteInput = z.infer<typeof ShippingRouteInput>;
export type ApplyRepricingInput = z.infer<typeof ApplyRepricingInput>;
export type CartLineInput = z.infer<typeof CartLineInput>;
export type QuoteCartInput = z.infer<typeof QuoteCartInput>;
export type ContactInput = z.infer<typeof ContactInput>;
export type OrderRequestInput = z.infer<typeof OrderRequestInput>;
export type CustomRequestInput = z.infer<typeof CustomRequestInput>;
export type TrackLookupInput = z.infer<typeof TrackLookupInput>;
export type AcceptQuoteInput = z.infer<typeof AcceptQuoteInput>;
export type ReviewInput = z.infer<typeof ReviewInput>;
export type AdminLoginInput = z.infer<typeof AdminLoginInput>;
export type SaveSettingsInput = z.infer<typeof SaveSettingsInput>;
