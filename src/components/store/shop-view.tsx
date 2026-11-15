import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getStorefrontSettings, listCategories, listProducts, listSizeOptions } from "@/server/public";
import { SearchIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "./empty-state";
import { formatMoney } from "./format";
import { Pagination } from "./pagination";
import { ProductGrid } from "./product-card";
import { parseShopQuery, shopHref, type RawSearchParams } from "./shop-query";
import { ShopActiveFilters } from "./shop-active-filters";
import { activeFilterChips } from "./shop-chips";
import { ShopFilters } from "./shop-filters";
import { ProductGridSkeleton } from "./skeleton";

type Mode = { kind: "shop" } | { kind: "category"; slug: string } | { kind: "under" };

/** Entry used by /shop, /shop/[category] and /under-50. Request-time data lives behind Suspense (cacheComponents). */
export function ShopPage({ mode, searchParams }: { mode: Mode; searchParams: Promise<RawSearchParams> }) {
  return (
    <Suspense
      fallback={
        <>
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{mode.kind === "under" ? "Under $50" : "Shop"}</h1>
          <p className="sr-only" role="status">Loading products</p>
          <ProductGridSkeleton className="mt-8" />
        </>
      }
    >
      <ShopContent mode={mode} searchParams={searchParams} />
    </Suspense>
  );
}

async function ShopContent({ mode, searchParams }: { mode: Mode; searchParams: Promise<RawSearchParams> }) {
  const raw = await searchParams;
  const parsed = parseShopQuery(raw);
  const query = mode.kind === "category" ? { ...parsed, category: mode.slug } : parsed;

  const [categories, sizes, settings] = await Promise.all([
    listCategories(),
    listSizeOptions(),
    mode.kind === "under" ? getStorefrontSettings() : Promise.resolve(null),
  ]);

  const activeCategory = mode.kind === "category" ? categories.find((c) => c.slug === mode.slug) : undefined;
  if (mode.kind === "category" && !activeCategory) notFound();

  const basePath = mode.kind === "category" ? `/shop/${mode.slug}` : mode.kind === "under" ? "/under-50" : "/shop";
  const maxPriceCents = settings?.underPriceThresholdCents;
  const result = await listProducts(maxPriceCents !== undefined ? { ...query, maxPriceCents } : query);

  const title = mode.kind === "under" ? `Under ${formatMoney(maxPriceCents ?? 0)}` : activeCategory ? activeCategory.name : "Shop";
  const filtered = Boolean(query.audience || query.size || query.verified || query.q || query.minPrice !== undefined || query.maxPrice !== undefined || (mode.kind === "shop" && query.category));
  const omit: (keyof typeof query)[] = mode.kind === "category" ? ["category"] : [];
  const chips = activeFilterChips(basePath, query, categories, omit);

  return (
    <>
      <header className="mb-8 space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>
        {mode.kind === "under" ? (
          <p className="max-w-2xl text-muted-foreground">
            Items whose estimated price is under {formatMoney(maxPriceCents ?? 0)}, before logistics. Logistics is estimated separately in your request.
          </p>
        ) : mode.kind === "category" ? (
          <p>
            <Link href="/shop" className="text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground">
              All categories
            </Link>
          </p>
        ) : (
          <p className="max-w-2xl text-muted-foreground">
            Prices shown are estimates. Your final price is confirmed in your quote before you pay.
          </p>
        )}
      </header>

      <ShopFilters
        key={JSON.stringify(query)}
        basePath={basePath}
        categories={categories}
        sizes={sizes}
        fixedCategory={mode.kind === "category"}
        hidePrice={mode.kind === "under"}
        values={{
          category: query.category,
          audience: query.audience,
          minPrice: query.minPrice,
          maxPrice: query.maxPrice,
          size: query.size,
          verified: query.verified,
          q: query.q,
          sort: query.sort,
        }}
      />

      <section aria-labelledby="results-heading" className="mt-10">
        <h2 id="results-heading" className="mb-4 text-sm text-muted-foreground" aria-live="polite">
          {result.total === 0 ? "No products" : `${result.total} ${result.total === 1 ? "product" : "products"}`}
        </h2>
        <ShopActiveFilters chips={chips} clearHref={basePath} />
        {result.items.length > 0 ? (
          <>
            <ProductGrid products={result.items} />
            <Pagination
              page={result.page}
              pageSize={result.pageSize}
              total={result.total}
              hrefFor={(p) => shopHref(basePath, query, { page: p }, omit)}
            />
          </>
        ) : (
          <EmptyState
            icon={SearchIcon}
            title={filtered ? "No products match these filters." : "No products are listed here yet."}
            action={
              <div className="flex flex-wrap items-center justify-center gap-3">
                {filtered ? (
                  <Button asChild variant="outline" size="lg" className="h-11 px-5">
                    <Link href={basePath}>Clear all filters</Link>
                  </Button>
                ) : null}
                <Button asChild size="lg" className="h-11 px-5">
                  <Link href="/request-item">Request an item</Link>
                </Button>
              </div>
            }
          >
            {filtered
              ? "Try removing a filter or clearing them all. Can't find it? Tell us what you want and we will look for it."
              : "Can't find what you are after? Tell us what you want and we will look for it."}
          </EmptyState>
        )}
      </section>
    </>
  );
}
