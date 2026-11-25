import { z } from "zod";
import { AUDIENCE, AVAILABILITY, FIT_FEEDBACK, OPTION_AXIS, ITEM_FULFILLMENT_STATUS, ORDER_SHIPPING_CLASS, ORDER_STATUS } from "./enums";
import { Cents } from "./money";

// Public DTOs (docs/SECURITY.md §2). Everything that leaves src/server/public is parsed
// through one of these strict schemas, so an unexpected (possibly private) field fails
// loudly instead of reaching the browser. Never add supplier, cost, FX, margin,
// comparable-retail, weight, customer or admin fields here.

const isoDate = z.iso.datetime({ offset: true });
const NonNegCents = Cents.refine((v) => v >= 0);

export const PublicImage = z.strictObject({
  /** Public-bucket key; URLs are built client-side from NEXT_PUBLIC_ASSET_BASE_URL + pre-generated widths. */
  key: z.string().min(1),
  alt: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  tierId: z.uuid().nullable(),
  colour: z.string().nullable(),
});

export const PublicCategory = z.strictObject({
  id: z.uuid(),
  slug: z.string(),
  name: z.string(),
  parentId: z.uuid().nullable(),
  sortOrder: z.number().int(),
});

export const PublicTier = z.strictObject({
  id: z.uuid(),
  code: z.string(),
  displayName: z.string(),
  description: z.string().nullable(),
  /** False for the hidden default tier: the UI hides the selector. */
  isCustomerFacing: z.boolean(),
  priceCents: NonNegCents,
});

export const PublicVariant = z.strictObject({
  id: z.uuid(),
  size: z.string().nullable(),
  colour: z.string().nullable(),
  availability: AVAILABILITY.schema,
});

export const PublicProductCard = z.strictObject({
  id: z.uuid(),
  slug: z.string(),
  name: z.string(),
  brand: z.string().nullable(),
  audience: AUDIENCE.schema,
  categorySlug: z.string(),
  /** Lowest active tier effective price. */
  fromPriceCents: NonNegCents,
  image: PublicImage.nullable(),
  isVerifiedQuality: z.boolean(),
  hasAvailableVariant: z.boolean(),
});

export const PublicProduct = z.strictObject({
  id: z.uuid(),
  slug: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  brand: z.string().nullable(),
  audience: AUDIENCE.schema,
  category: PublicCategory,
  parentCategory: PublicCategory.nullable(),
  isVerifiedQuality: z.boolean(),
  /** "colour": each tier is a colourway, picked by thumbnail (D-D38). */
  optionAxis: OPTION_AXIS.schema,
  tiers: z.array(PublicTier).min(1),
  variants: z.array(PublicVariant),
  images: z.array(PublicImage),
  /** Single-unit standard logistics estimate (SHIPPING_ENGINE §4). */
  standaloneLogisticsCents: NonNegCents,
  bestValueCombined: z.boolean(),
  reviewSummary: z.strictObject({ count: z.number().int().nonnegative(), averageStars: z.number().min(1).max(5).nullable() }),
});

export const PublicReview = z.strictObject({
  id: z.uuid(),
  displayName: z.string(),
  stars: z.number().int().min(1).max(5),
  qualityRating: z.number().int().min(1).max(5),
  valueRating: z.number().int().min(1).max(5),
  fitFeedback: FIT_FEEDBACK.schema,
  text: z.string(),
  imageKeys: z.array(z.string()),
  createdAt: isoDate,
  verifiedPurchase: z.literal(true),
});

export const CART_LINE_ISSUES = ["NOT_FOUND", "INACTIVE", "UNAVAILABLE", "CHECK_AVAILABILITY"] as const;

export const CartQuoteLine = z.strictObject({
  productId: z.uuid(),
  tierId: z.uuid(),
  variantId: z.uuid(),
  quantity: z.number().int().positive(),
  productName: z.string(),
  tierDisplayName: z.string(),
  size: z.string().nullable(),
  colour: z.string().nullable(),
  unitPriceCents: NonNegCents,
  lineTotalCents: NonNegCents,
  issue: z.enum(CART_LINE_ISSUES).nullable(),
});

export const CartQuote = z.strictObject({
  lines: z.array(CartQuoteLine),
  subtotalCents: NonNegCents,
  estimatedLogisticsCents: NonNegCents,
  estimatedTotalCents: NonNegCents,
  /** True when any line has a blocking issue (NOT_FOUND / INACTIVE / UNAVAILABLE). */
  hasBlockingIssues: z.boolean(),
});

export const PublicOrderItem = z.strictObject({
  id: z.uuid(),
  lineNo: z.number().int().positive(),
  productName: z.string(),
  tierDisplayName: z.string(),
  size: z.string().nullable(),
  colour: z.string().nullable(),
  quantity: z.number().int().positive(),
  imageKey: z.string().nullable(),
  unitPriceCents: NonNegCents,
  lineTotalCents: NonNegCents,
  fulfillmentStatus: ITEM_FULFILLMENT_STATUS.schema,
  fulfillmentLabel: z.string(),
  canReview: z.boolean(),
});

export const PublicOrderView = z.strictObject({
  number: z.number().int(),
  status: ORDER_STATUS.schema,
  /** Order label, or the least-advanced active item label while paid (ORDER_LIFECYCLE §4). */
  displayLabel: z.string(),
  /** e.g. "2 of 3 items have arrived at the China warehouse." */
  progressLines: z.array(z.string()),
  shippingClass: ORDER_SHIPPING_CLASS.schema,
  items: z.array(PublicOrderItem),
  totals: z.strictObject({
    subtotalCents: NonNegCents,
    logisticsCents: NonNegCents,
    /** Signed sum of customer-visible adjustments. */
    adjustmentsCents: Cents,
    totalCents: NonNegCents,
    /** True until a quote is confirmed (estimate snapshot). */
    isEstimate: z.boolean(),
  }),
  adjustments: z.array(z.strictObject({ kind: z.string(), amountCents: Cents, reason: z.string() })),
  quote: z
    .strictObject({
      revision: z.number().int().positive(),
      expiresAt: isoDate.nullable(),
      canAccept: z.boolean(),
    })
    .nullable(),
  events: z.array(z.strictObject({ at: isoDate, message: z.string() })),
  /** Shown once the haul has shipped (PROPOSED D-P3). */
  shipments: z.array(z.strictObject({ trackingNumber: z.string(), carrierTrackingUrl: z.string().nullable() })),
  createdAt: isoDate,
});

export type PublicImage = z.infer<typeof PublicImage>;
export type PublicCategory = z.infer<typeof PublicCategory>;
export type PublicTier = z.infer<typeof PublicTier>;
export type PublicVariant = z.infer<typeof PublicVariant>;
export type PublicProductCard = z.infer<typeof PublicProductCard>;
export type PublicProduct = z.infer<typeof PublicProduct>;
export type PublicReview = z.infer<typeof PublicReview>;
export type CartLineIssue = (typeof CART_LINE_ISSUES)[number];
export type CartQuoteLine = z.infer<typeof CartQuoteLine>;
export type CartQuote = z.infer<typeof CartQuote>;
export type PublicOrderItem = z.infer<typeof PublicOrderItem>;
export type PublicOrderView = z.infer<typeof PublicOrderView>;
