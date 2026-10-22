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
