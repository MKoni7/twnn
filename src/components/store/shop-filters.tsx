"use client";

import Link from "next/link";
import { ChevronRightIcon } from "lucide-react";
import type { FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { PublicCategory } from "@/contracts/public";
import { track } from "./track";

export type ShopFilterValues = {
  category?: string;
  audience?: string;
  minPrice?: number;
  maxPrice?: number;
  size?: string;
  verified?: boolean;
  q?: string;
  sort: string;
};

const selectClass =
  "h-11 w-full cursor-pointer rounded-lg border border-input bg-background px-2.5 text-sm outline-none transition-[border-color,box-shadow] duration-(--motion-fast) ease-out-soft hover:border-foreground/40 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

const FILTER_KEYS = { category: "category", audience: "audience", minPrice: "price", maxPrice: "price", size: "size", verified: "verified", q: "search", sort: "sort" } as const;

/**
 * Plain GET form: works without JavaScript. The submit handler only adds analytics (filter name + value
 * for non-free-text filters; the search text is never sent).
 */
export function ShopFilters({
  basePath,
  values,
  categories,
  sizes,
  fixedCategory,
  hidePrice = false,
}: {
  basePath: string;
  values: ShopFilterValues;
  categories: PublicCategory[];
  sizes: string[];
  /** When set (route-level category), the category select is omitted. */
  fixedCategory?: boolean;
  hidePrice?: boolean;
}) {
  const tops = categories.filter((c) => c.parentId === null);
  const childrenOf = (id: string) => categories.filter((c) => c.parentId === id);

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    const data = new FormData(e.currentTarget);
    const seen = new Set<string>();
    for (const [name, raw] of data.entries()) {
      const v = typeof raw === "string" ? raw.trim() : "";
      const filter = FILTER_KEYS[name as keyof typeof FILTER_KEYS];
      if (!filter || v === "" || (name === "sort" && v === "newest")) continue;
      const key = `${filter}:${name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const audience = data.get("audience");
      track("filter_used", {
        filter,
        ...(filter === "category" || filter === "audience" || filter === "size" || filter === "sort" ? { value: v.slice(0, 60) } : {}),
        ...(audience === "men" || audience === "women" || audience === "unisex" ? { audience } : {}),
      });
    }
  }

  // Opened by default when anything besides search is applied, so the active filters stay visible on mobile.
  const activeCount = [
    !fixedCategory && values.category,
    values.audience,
    values.size,
    values.verified,
    !hidePrice && (values.minPrice !== undefined || values.maxPrice !== undefined),
    values.sort !== "newest",
  ].filter(Boolean).length;

  return (
    <form method="get" action={basePath} role="search" aria-label="Filter products" onSubmit={onSubmit} className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="f-q">Search</Label>
        <Input className="h-11" id="f-q" name="q" type="search" defaultValue={values.q ?? ""} maxLength={100} placeholder="Search products" />
      </div>
      <details className="filters-disclosure disclosure group" open={activeCount > 0}>
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-sm text-sm font-medium outline-none transition-colors duration-(--motion-fast) hover:text-foreground/75 focus-visible:ring-3 focus-visible:ring-ring/60 [&::-webkit-details-marker]:hidden">
          <ChevronRightIcon aria-hidden className="size-4 transition-transform duration-(--motion-base) ease-out-soft group-open:rotate-90" />
          Filters and sort{activeCount > 0 ? ` (${activeCount} active)` : ""}
        </summary>
        <div className="grid grid-cols-2 gap-x-3 gap-y-4 pt-2 md:grid-cols-4 md:pt-0">
          {!fixedCategory ? (
            <div className="space-y-1.5">
              <Label htmlFor="f-category">Category</Label>
              <select id="f-category" name="category" defaultValue={values.category ?? ""} className={selectClass}>
                <option value="">All categories</option>
                {tops.map((top) => {
                  const subs = childrenOf(top.id);
                  return subs.length === 0 ? (
                    <option key={top.id} value={top.slug}>
                      {top.name}
                    </option>
                  ) : (
                    <optgroup key={top.id} label={top.name}>
                      <option value={top.slug}>All {top.name}</option>
                      {subs.map((s) => (
                        <option key={s.id} value={s.slug}>
                          {s.name}
                        </option>
                      ))}
                    </optgroup>
                  );
                })}
              </select>
            </div>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor="f-audience">For</Label>
            <select id="f-audience" name="audience" defaultValue={values.audience ?? ""} className={selectClass}>
              <option value="">Everyone</option>
              <option value="men">Men</option>
              <option value="women">Women</option>
              <option value="unisex">Unisex</option>
            </select>
          </div>
          {sizes.length > 0 ? (
            <div className="space-y-1.5">
              <Label htmlFor="f-size">Size</Label>
              <select id="f-size" name="size" defaultValue={values.size ?? ""} className={selectClass}>
                <option value="">Any size</option>
                {sizes.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor="f-sort">Sort by</Label>
            <select id="f-sort" name="sort" defaultValue={values.sort} className={selectClass}>
              <option value="newest">Newest</option>
              <option value="price_asc">Price: low to high</option>
              <option value="price_desc">Price: high to low</option>
            </select>
          </div>
          {!hidePrice ? (
            <fieldset className="col-span-2 min-w-0">
              <legend className="mb-1.5 text-sm font-medium">Price (CAD, whole dollars)</legend>
              <div className="flex items-center gap-2">
                <Input className="h-11 min-w-0" aria-label="Minimum price" name="minPrice" type="number" inputMode="numeric" min={0} max={100000} step={1} placeholder="Min" defaultValue={values.minPrice ?? ""} />
                <span aria-hidden className="text-muted-foreground">
                  to
                </span>
                <Input className="h-11 min-w-0" aria-label="Maximum price" name="maxPrice" type="number" inputMode="numeric" min={0} max={100000} step={1} placeholder="Max" defaultValue={values.maxPrice ?? ""} />
              </div>
            </fieldset>
          ) : null}
          <div className="col-span-2 flex min-h-11 items-center gap-2.5 md:col-span-1 md:self-end">
            <input
              id="f-verified"
              name="verified"
              type="checkbox"
              value="1"
              defaultChecked={values.verified === true}
              className="size-5 shrink-0 cursor-pointer rounded-sm accent-[var(--brand)] outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
            />
            <Label htmlFor="f-verified" className="min-h-11 cursor-pointer">
              Quality Verified only
            </Label>
          </div>
        </div>
      </details>
      <div className="flex items-center gap-3">
        <Button type="submit" size="lg" className="h-11 px-5">
          Apply filters
        </Button>
        <Link href={basePath} className="inline-flex min-h-11 items-center rounded-sm px-1 text-sm underline underline-offset-4 outline-none transition-colors duration-(--motion-fast) hover:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/60">
          Clear all
        </Link>
      </div>
    </form>
  );
}
