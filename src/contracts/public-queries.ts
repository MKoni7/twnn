import { z } from "zod";
import type { ProductListQuery } from "./inputs";
import { Cents } from "./money";
import type { PublicCategory, PublicProduct, PublicProductCard, PublicReview } from "./public";

// Signatures of the public read functions in src/server/public (implemented by
// backend-builder, called from storefront Server Components). Each returns DTOs that
// were parsed through the strict schemas in ./public.

export const PRODUCT_PAGE_SIZE = 24;

export type ProductListResult = {
  items: PublicProductCard[];
  total: number;
  page: number;
  pageSize: number;
};

/** Public-safe storefront settings: thresholds and customer-facing copy only. */
export const PublicStorefrontSettings = z.strictObject({
  underPriceThresholdCents: Cents,
  quoteExpiryDays: z.number().int().positive(),
  taxNote: z.string(),
  pickupDeliveryNote: z.string(),
});
export type PublicStorefrontSettings = z.infer<typeof PublicStorefrontSettings>;

export type PublicQueries = {
  /** Active categories (both levels), sorted by sort_order then name. */
  listCategories(): Promise<PublicCategory[]>;
  /**
   * Active products matching the filters. `category` matches a top-level slug (includes its
   * children) or a subcategory slug; price filters are whole dollars against
   * `fromPriceCents`; `size` matches any active variant; `q` uses full-text + trigram.
   * `maxPriceCents` (exclusive upper bound) is used by /under-50.
   */
  listProducts(query: ProductListQuery & { maxPriceCents?: number }): Promise<ProductListResult>;
  getProductBySlug(slug: string): Promise<PublicProduct | null>;
  /** Up to `limit` active products for the home page, newest first. */
  listFeaturedProducts(limit: number): Promise<PublicProductCard[]>;
  /** Cards for the given ids (wishlist); unknown/inactive ids are omitted. At most 100 ids. */
  getProductCardsByIds(ids: string[]): Promise<PublicProductCard[]>;
  /** Distinct sizes across active variants, for the size filter. */
  listSizeOptions(): Promise<string[]>;
  /** Approved reviews (empty until M7). */
  listApprovedReviews(productId: string): Promise<PublicReview[]>;
  getStorefrontSettings(): Promise<PublicStorefrontSettings>;
};
