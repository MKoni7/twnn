import { z } from "zod";
import { AUDIENCE } from "./enums";

// PostHog events (handoff §57, docs/ARCHITECTURE.md §11). Storefront only, never admin.
// Properties are IDs, slugs and categories — never names, emails, phones, tokens,
// supplier data or private prices. Schemas are strict so extra properties are dropped
// by the sanitizer rather than sent.

const slug = z.string().max(120);

export const ANALYTICS_EVENTS = {
  product_viewed: z.strictObject({ productId: z.uuid(), productSlug: slug, categorySlug: slug }),
  wishlist_added: z.strictObject({ productId: z.uuid() }),
  request_started: z.strictObject({ lineCount: z.number().int().nonnegative() }),
  request_submitted: z.strictObject({ lineCount: z.number().int().positive(), itemCount: z.number().int().positive() }),
  custom_request_submitted: z.strictObject({ hasLink: z.boolean(), imageCount: z.number().int().nonnegative() }),
  quality_tier_selected: z.strictObject({ productId: z.uuid(), tierCode: z.string().max(40) }),
  filter_used: z.strictObject({
    filter: z.enum(["category", "audience", "price", "size", "verified", "search", "sort"]),
    value: z.string().max(60).optional(),
    audience: AUDIENCE.schema.optional(),
  }),
  order_tracking_viewed: z.strictObject({}),
  review_submitted: z.strictObject({ stars: z.number().int().min(1).max(5), hasImages: z.boolean() }),
} as const;

export type AnalyticsEventName = keyof typeof ANALYTICS_EVENTS;
export type AnalyticsEventProps<E extends AnalyticsEventName> = z.infer<(typeof ANALYTICS_EVENTS)[E]>;
