import type { AnalyticsEventName } from "./analytics";

/**
 * Property keys allowed per analytics event, without zod, so the browser sanitizer does not pull zod into every
 * storefront page (D-D33). Must equal the keys of each ANALYTICS_EVENTS schema; analytics-keys.test.ts checks it.
 */
export const ANALYTICS_EVENT_KEYS = {
  product_viewed: ["productId", "productSlug", "categorySlug"],
  wishlist_added: ["productId"],
  request_started: ["lineCount"],
  request_submitted: ["lineCount", "itemCount"],
  custom_request_submitted: ["hasLink", "imageCount"],
  quality_tier_selected: ["productId", "tierCode"],
  filter_used: ["filter", "value", "audience"],
  order_tracking_viewed: [],
  review_submitted: ["stars", "hasImages"],
} as const satisfies Record<AnalyticsEventName, readonly string[]>;
