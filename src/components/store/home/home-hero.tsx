import Link from "next/link";
import { Suspense } from "react";
import { ArrowRight, Search } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { formatMoney } from "@/components/store/format";
import { Skeleton } from "@/components/store/skeleton";
import { cn } from "@/lib/utils";
import { listFeaturedProducts } from "@/server/public";
import { BrandLogo } from "@/components/store/brand-logo";
import { MagneticLink } from "./magnetic-link";
import { PieceArch } from "./piece-arch";
import { ProductImage } from "@/components/store/product-image";

const STAGE_ID = "home-stage";
const POPULAR = [
  { label: "Tops", href: "/shop?q=top" },
  { label: "Shoes", href: "/shop?q=shoes" },
  { label: "Bags", href: "/shop?q=bag" },
  { label: "Under $50", href: "/under-50" },
] as const;

const EYEBROW =
  "font-mono text-[0.7rem] tracking-[0.16em] text-muted-foreground uppercase";

async function Picks() {
  const picks = await listFeaturedProducts(3);
  if (picks.length === 0) {
    return (
      <p className="mt-4 text-sm text-muted-foreground">
        New pieces are on the way. Request anything you have in mind.
      </p>
    );
  }
  return (
    <ol className="mt-5 divide-y divide-border border-y border-border">
      {picks.map((p) => (
        <li key={p.id}>
          <Link
            href={`/product/${p.slug}`}
            className="group flex min-h-14 items-center justify-between gap-4 py-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
          >
            <span className="flex min-w-0 items-center gap-3">
              <span className="w-12 shrink-0 overflow-hidden rounded-md border border-border bg-card">
                <ProductImage
                  image={p.image}
                  sizes="48px"
                  className="transition-transform duration-500 group-hover:scale-105"
                />
              </span>
              <span className="min-w-0">
                <span className="line-clamp-2 text-sm font-medium text-pretty underline decoration-transparent underline-offset-4 transition-[text-decoration-color] group-hover:decoration-current">
                  {p.name}
                </span>
                {p.brand ? (
                  <span className="block truncate text-xs text-muted-foreground">
                    {p.brand}
                  </span>
                ) : null}
              </span>
            </span>
            <span className="shrink-0 text-right">
              <span className={cn(EYEBROW, "block")}>Est. CAD</span>
              <span className="font-mono text-sm font-semibold tabular-nums">
                {formatMoney(p.fromPriceCents)}
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ol>
  );
}

function PicksSkeleton() {
  return (
    <div aria-hidden className="mt-5 space-y-3">
      {Array.from({ length: 3 }, (_, i) => (
        <Skeleton key={i} className="h-11" />
      ))}
    </div>
  );
}

/**
 * Home hero: search and request on one side, the 3D piece arch in the middle, the newest pieces on the other.
 * Desktop is three columns; under lg the arch leads, with search and picks side by side, then stacked on phones.
 */
export function HomeHero() {
  return (
    <div
      id={STAGE_ID}
      className="hero-backdrop relative isolate grid gap-x-10 gap-y-10 pt-0 [grid-template-areas:'arch'_'ask'_'shop'] sm:pt-2 sm:[grid-template-areas:'arch_arch'_'ask_shop'] sm:grid-cols-2 lg:grid-cols-[1fr_minmax(0,26rem)_1fr] xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1.15fr)_minmax(0,0.95fr)] lg:gap-x-8 xl:gap-x-10 2xl:gap-x-16 lg:items-center lg:[grid-template-areas:'ask_arch_shop'] lg:-mt-6"
    >
      <section
        aria-labelledby="hero-heading"
        className="stagger [grid-area:ask]"
      >
        <h1
          id="hero-heading"
          className="animate-enter text-4xl leading-[1.05] font-semibold tracking-tight text-balance sm:text-5xl 2xl:text-6xl min-[1800px]:text-[4.25rem]"
        >
          Clothes, shoes and bags,{" "}
          <span className="text-brand">at real prices.</span>
        </h1>
        <p className="animate-enter mt-4 max-w-md text-pretty text-muted-foreground 2xl:max-w-lg 2xl:text-lg">
          Pieces sourced in China for buyers in Canada. Every price is an
          estimate in CAD, confirmed before you pay.
        </p>
        <form
          action="/shop"
          role="search"
          aria-label="Search the catalogue"
          className="animate-enter mt-6 flex max-w-xl gap-2"
        >
          <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-md border border-input bg-card px-3 focus-within:ring-3 focus-within:ring-ring/60">
            <Search
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground"
            />
            <span className="sr-only">Search the catalogue</span>
            <input
              name="q"
              type="search"
              placeholder="Try “cargo pants”"
              autoComplete="off"
              className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground sm:text-sm"
            />
          </label>
          <button
            type="submit"
            className={cn(buttonVariants({ size: "lg" }), "h-11 px-5")}
          >
            Shop now
          </button>
        </form>
        <p className="animate-enter mt-4 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          Popular:
          {POPULAR.map((c) => (
            <Link
              key={c.label}
              href={c.href}
              className="inline-flex min-h-9 items-center rounded-full border border-border bg-card px-3 text-foreground outline-none hover:border-brand focus-visible:ring-3 focus-visible:ring-ring/60"
            >
              {c.label}
            </Link>
          ))}
        </p>
        <Link
          href="/request-item"
          className="animate-enter group mt-5 inline-flex min-h-11 items-center gap-1.5 rounded-sm text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
        >
          Can&apos;t find it?{" "}
          <span className="font-medium underline underline-offset-4">
            Request an item
          </span>
          <ArrowRight
            aria-hidden
            className="size-4 transition-transform group-hover:translate-x-0.5"
          />
        </Link>
        <p className={cn(EYEBROW, "animate-enter mt-2")}>
          Nothing is charged until you accept
        </p>
      </section>

      <div className="[grid-area:arch] lg:mx-auto lg:w-full lg:max-w-[calc((100svh-5rem)/1.46)]">
        <PieceArch stageId={STAGE_ID} />
      </div>

      <section aria-labelledby="picks-heading" className="[grid-area:shop]">
        <BrandLogo
          id="hero-logo"
          title={null}
          className="logo-emboss mb-6 hidden w-56 lg:block xl:w-64 2xl:w-80"
        />
        <h2
          id="picks-heading"
          className="text-2xl font-semibold tracking-tight text-balance 2xl:text-3xl"
        >
          Just added, <span className="text-brand">ready to quote.</span>
        </h2>
        <Suspense fallback={<PicksSkeleton />}>
          <Picks />
        </Suspense>
        <MagneticLink
          href="/shop"
          className={cn(
            buttonVariants({ size: "lg" }),
            "group mt-5 h-11 bg-brand px-5 text-brand-foreground shadow-md shadow-brand/25 will-change-transform hover:bg-brand/90 hover:shadow-lg hover:shadow-brand/30",
          )}
        >
          Browse the shop
          <ArrowRight
            aria-hidden
            className="size-4 transition-transform group-hover:translate-x-0.5"
          />
        </MagneticLink>
      </section>
    </div>
  );
}

const BAND = [
  "Catalogue prices are estimates",
  "Everything is confirmed in your quote",
  "Nothing is charged until you accept",
  "Interac e-Transfer or cash",
  "A private link to follow your order",
];

/** Dark strip of the quote promises (decorative: each line is also said elsewhere on the page). */
export function HomeBand() {
  const line = (
    <span className="flex shrink-0 items-center">
      {BAND.map((t) => (
        <span key={t} className="flex items-center">
          {t}
          <span className="px-5 text-brand">◦</span>
        </span>
      ))}
    </span>
  );
  return (
    <div
      aria-hidden
      className="mt-14 overflow-hidden rounded-lg bg-foreground py-3 text-background sm:mt-20"
    >
      <div className="home-band-track flex w-max font-mono text-xs tracking-[0.16em] uppercase">
        {line}
        {line}
      </div>
    </div>
  );
}
