import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { ProductListQuery } from "@/contracts/inputs";
import type { PublicQueries } from "@/contracts/public-queries";
import * as core from "./catalogue-core";
import * as reviews from "./reviews-core";
import * as settings from "./settings-core";

// Cached public reads. Every entry is tagged "catalogue" (settings also "settings") so admin
// mutations call revalidateTag("catalogue"). Arguments are normalized before the cached call so
// equivalent requests share one cache entry and arbitrary input cannot fan out the cache.
// getProductCardsByIds is intentionally uncached: its key space is per-visitor wishlists.

type ListQuery = Parameters<PublicQueries["listProducts"]>[0];

async function cachedCategories() {
  "use cache";
  cacheLife("hours");
  cacheTag("catalogue");
  return core.listCategories();
}

async function cachedProducts(query: ListQuery) {
  "use cache";
  cacheLife("hours");
  cacheTag("catalogue");
  return core.listProducts(query);
}

async function cachedProduct(slug: string) {
  "use cache";
  cacheLife("hours");
  cacheTag("catalogue");
  return core.getProductBySlug(slug);
}

async function cachedFeatured(limit: number) {
  "use cache";
  cacheLife("hours");
  cacheTag("catalogue");
  return core.listFeaturedProducts(limit);
}

async function cachedSizes() {
  "use cache";
  cacheLife("hours");
  cacheTag("catalogue");
  return core.listSizeOptions();
}

async function cachedReviews(productId: string) {
  "use cache";
  cacheLife("hours");
  cacheTag("catalogue", "reviews");
  return reviews.listApprovedReviews(productId);
}

async function cachedSettings() {
  "use cache";
  cacheLife("hours");
  cacheTag("settings");
  return settings.getStorefrontSettings();
}

export const listCategories: PublicQueries["listCategories"] = () => cachedCategories();

export const listProducts: PublicQueries["listProducts"] = (query) => {
  const { maxPriceCents, ...rest } = query;
  const normalized: ListQuery = { ...ProductListQuery.parse(rest) };
  if (maxPriceCents !== undefined) normalized.maxPriceCents = maxPriceCents;
  return cachedProducts(normalized);
};

export const getProductBySlug: PublicQueries["getProductBySlug"] = (slug) => cachedProduct(slug);
export const listFeaturedProducts: PublicQueries["listFeaturedProducts"] = (limit) =>
  cachedFeatured(Math.max(0, Math.min(Math.trunc(limit), 48)));
export const getProductCardsByIds: PublicQueries["getProductCardsByIds"] = (ids) => core.getProductCardsByIds(ids);
export const listSizeOptions: PublicQueries["listSizeOptions"] = () => cachedSizes();
export const listApprovedReviews: PublicQueries["listApprovedReviews"] = (productId) => cachedReviews(productId);
export const getStorefrontSettings: PublicQueries["getStorefrontSettings"] = () => cachedSettings();
