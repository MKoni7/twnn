import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getStorefrontSettings, listCategories, listProducts, listSizeOptions } from "@/server/public";
import { formatMoney } from "./format";
import { Pagination } from "./pagination";
import { ProductGrid } from "./product-card";
import { parseShopQuery, shopHref, type RawSearchParams } from "./shop-query";
import { ShopFilters } from "./shop-filters";

type Mode = { kind: "shop" } | { kind: "category"; slug: string } | { kind: "under" };

function ShopSkeleton() {
  return (
    <div aria-hidden className="mt-8 grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-4">
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="space-y-3">
          <div className="aspect-[4/5] animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
          <div className="h-4 w-3/4 rounded bg-muted" />
          <div className="h-4 w-1/3 rounded bg-muted" />
        </div>
      ))}
    </div>
  );
}

/** Entry used by /shop, /shop/[category] and /under-50. Request-time data lives behind Suspense (cacheComponents). */
export function ShopPage({ mode, searchParams }: { mode: Mode; searchParams: Promise<RawSearchParams> }) {
  return (
    <Suspense
      fallback={
        <>
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{mode.kind === "under" ? "Under $50" : "Shop"}</h1>
          <p className="sr-only" role="status">Loading products</p>
          <ShopSkeleton />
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
          <div className="rounded-lg border border-dashed border-border px-6 py-14 text-center">
            <p className="font-medium">{filtered ? "No products match these filters." : "No products are listed here yet."}</p>
            <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
              {filtered ? (
                <>
                  Try removing a filter, or{" "}
                  <Link href={basePath} className="underline underline-offset-4">
                    clear all filters
                  </Link>
                  .
                </>
              ) : (
                "Can't find what you are after? Tell us what you want and we will look for it."
              )}{" "}
              <Link href="/request-item" className="underline underline-offset-4">
                Request an item
              </Link>
              .
            </p>
          </div>
        )}
      </section>
    </>
  );
}
