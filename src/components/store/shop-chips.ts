import type { ProductListQuery } from "@/contracts/inputs";
import type { PublicCategory } from "@/contracts/public";
import { AUDIENCE_LABEL } from "./format";
import { shopHref } from "./shop-query";

export type ShopChip = { key: string; label: string; href: string };

const SORT_LABEL: Record<ProductListQuery["sort"], string> = {
  newest: "Newest",
  price_asc: "Price: low to high",
  price_desc: "Price: high to low",
};

/**
 * One removable chip per applied filter, search or non-default sort. Each href is the current canonical URL
 * (shopHref) without that one parameter and back on page 1; `omit` matches the route (category routes omit category).
 */
export function activeFilterChips(
  basePath: string,
  query: ProductListQuery,
  categories: PublicCategory[],
  omit: (keyof ProductListQuery)[] = [],
): ShopChip[] {
  const without = (overrides: Partial<ProductListQuery>) => shopHref(basePath, query, { ...overrides, page: 1 }, omit);
  const chips: ShopChip[] = [];
  if (query.q) chips.push({ key: "q", label: `Search: “${query.q}”`, href: without({ q: undefined }) });
  if (query.category && !omit.includes("category")) {
    const name = categories.find((c) => c.slug === query.category)?.name ?? query.category;
    chips.push({ key: "category", label: name, href: without({ category: undefined }) });
  }
  if (query.audience) chips.push({ key: "audience", label: `For: ${AUDIENCE_LABEL[query.audience]}`, href: without({ audience: undefined }) });
  if (query.size) chips.push({ key: "size", label: `Size: ${query.size}`, href: without({ size: undefined }) });
  if (query.minPrice !== undefined || query.maxPrice !== undefined) {
    const { minPrice: min, maxPrice: max } = query;
    const label =
      min !== undefined && max !== undefined ? `Price: $${min} to $${max}` : min !== undefined ? `Price: from $${min}` : `Price: up to $${max}`;
    chips.push({ key: "price", label, href: without({ minPrice: undefined, maxPrice: undefined }) });
  }
  if (query.verified) chips.push({ key: "verified", label: "Quality Verified only", href: without({ verified: undefined }) });
  if (query.sort !== "newest") chips.push({ key: "sort", label: SORT_LABEL[query.sort], href: without({ sort: "newest" }) });
  return chips;
}
