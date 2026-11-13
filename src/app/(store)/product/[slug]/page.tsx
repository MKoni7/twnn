import type { Metadata } from "next";
import Link from "next/link";
import { BadgeCheckIcon } from "lucide-react";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { LIMITS } from "@/contracts/inputs";
import { AUDIENCE_LABEL } from "@/components/store/format";
import { ProductPurchase } from "@/components/store/product-purchase";
import { ReviewList } from "@/components/store/review-list";
import { getProductBySlug, getStorefrontSettings, listApprovedReviews, listFeaturedProducts } from "@/server/public";

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

// D-LH1: params are request-time data under cacheComponents, so generateMetadata that awaits them is streamed into the
// body (after </head>) and non-JS crawlers / Lighthouse miss title and description. Listing slugs here makes params
// known at build time, so metadata resolves in the prerender and lands in <head>. The newest 48 active products are
// prerendered; any other slug is rendered on first visit (metadata streams once) and then cached like the rest.
// Edits stay live: every read below is a cached public query tagged "catalogue", which admin mutations revalidate.
export async function generateStaticParams() {
  const products = await listFeaturedProducts(48);
  // Cache Components rejects an empty list; a slug that fails SLUG renders the 404 UI.
  return products.length > 0 ? products.map((p) => ({ slug: p.slug })) : [{ slug: "__placeholder__" }];
}

export async function generateMetadata({ params }: PageProps<"/product/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  if (!SLUG.test(slug)) return {};
  const product = await getProductBySlug(slug);
  if (!product) return {};
  return {
    title: product.name,
    description: product.description?.slice(0, 160) ?? `${product.name}. Estimated price, confirmed in your quote.`,
  };
}

// The 48 newest slugs are prerendered via generateStaticParams, so their metadata is in <head>. Any other slug renders
// on first visit (params stay behind Suspense) and is then cached. An unknown slug shows the not-found UI with noindex
// and settles on a 404 status after the first request (the first can be a 200 shell). After an admin edit a prerendered
// page shows one stale-while-revalidate view before the fresh one (D-D30); prices are recomputed server-side at quote.
export default function Page(props: PageProps<"/product/[slug]">) {
  return (
    <Suspense fallback={<div aria-hidden className="min-h-[60vh]" />}>
      <ProductContent {...props} />
    </Suspense>
  );
}

async function ProductContent({ params }: PageProps<"/product/[slug]">) {
  const { slug } = await params;
  if (!SLUG.test(slug)) notFound();
  const product = await getProductBySlug(slug);
  if (!product) notFound();
  const [settings, reviews] = await Promise.all([getStorefrontSettings(), listApprovedReviews(product.id)]);

  const header = (
    <div className="space-y-3">
      <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
        <ol className="flex flex-wrap items-center gap-1.5">
          <li>
            <Link href="/shop" className="inline-flex min-h-11 items-center underline-offset-4 hover:underline">
              Shop
            </Link>
          </li>
          {product.parentCategory ? (
            <li className="flex items-center gap-1.5">
              <span aria-hidden>/</span>
              <Link href={`/shop/${product.parentCategory.slug}`} className="inline-flex min-h-11 items-center underline-offset-4 hover:underline">
                {product.parentCategory.name}
              </Link>
            </li>
          ) : null}
          <li className="flex items-center gap-1.5">
            <span aria-hidden>/</span>
            <Link href={`/shop/${product.category.slug}`} className="inline-flex min-h-11 items-center underline-offset-4 hover:underline">
              {product.category.name}
            </Link>
          </li>
        </ol>
      </nav>
      <h1 className="text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">{product.name}</h1>
      <p className="text-sm text-muted-foreground">{[product.brand, AUDIENCE_LABEL[product.audience]].filter(Boolean).join(" · ")}</p>
      {product.isVerifiedQuality ? (
        <div className="space-y-1">
          <Badge variant="secondary" className="h-6 px-2.5 text-sm" title="This exact product or source has previously been ordered and personally inspected.">
            <BadgeCheckIcon aria-hidden />
            Quality Verified
          </Badge>
          <p className="text-sm text-muted-foreground">This exact product or source has previously been ordered and personally inspected.</p>
        </div>
      ) : null}
    </div>
  );

  return (
    <>
      <ProductPurchase
        product={product}
        header={header}
        quantityMax={LIMITS.quantityMax}
        cartLinesMax={LIMITS.cartLinesMax}
        taxNote={settings.taxNote}
      />

      {product.description ? (
        <section aria-labelledby="about-heading" className="mt-16 max-w-2xl">
          <h2 id="about-heading" className="text-xl font-semibold tracking-tight">
            About this item
          </h2>
          <p className="mt-3 whitespace-pre-line text-muted-foreground">{product.description}</p>
        </section>
      ) : null}

      <section aria-labelledby="reviews-heading" className="mt-16 max-w-2xl">
        <h2 id="reviews-heading" className="text-xl font-semibold tracking-tight">
          Reviews{product.reviewSummary.count > 0 ? ` (${product.reviewSummary.count})` : ""}
        </h2>
        {product.reviewSummary.count > 0 && product.reviewSummary.averageStars !== null ? (
          <p className="mt-1 text-sm text-muted-foreground">Average {product.reviewSummary.averageStars.toFixed(1)} out of 5 from verified purchases.</p>
        ) : null}
        <ReviewList reviews={reviews} />
      </section>
    </>
  );
}
