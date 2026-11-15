import Link from "next/link";
import { Suspense } from "react";
import { ArrowRight, ArrowUpRight, PackageSearch } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { ContentCta } from "@/components/store/content-cta";
import { BRAND_TEXT } from "@/components/store/content-tokens";
import { EmptyState } from "@/components/store/empty-state";
import { HomeRequestFlow } from "@/components/store/home-request-flow";
import { ProductGrid } from "@/components/store/product-card";
import { ProductGridSkeleton, Skeleton } from "@/components/store/skeleton";
import { cn } from "@/lib/utils";
import { listCategories, listFeaturedProducts } from "@/server/public";

const STEPS = [
  { title: "Choose", text: "Pick items from the catalogue, or ask us to find something that isn't listed." },
  { title: "Send a request", text: "Add items to your request and send it. Nothing is charged at this point." },
  { title: "Confirm your quote", text: "We check availability and send a confirmed quote. You decide whether to accept it." },
  { title: "Pay and track", text: "Pay by Interac e-Transfer or cash, then follow your order with a private tracking link." },
] as const;

/** Vertical rhythm between home sections (also used by the loading skeletons so nothing jumps). */
const SECTION = "mt-16 sm:mt-20";
const TILE = "min-h-24 rounded-lg";

/**
 * Step rule drawing in from the left as its step scrolls into view: tw-animate's `enter` slide on the step's named view
 * timeline, with the same range as `reveal` (the 1px rule is too thin to be its own subject). Transform only; only
 * where scroll timelines exist and motion is allowed, otherwise the rule is static. The outer span clips the slide.
 */
const RULE_DRAW =
  "[--stagger-i:inherit] supports-[animation-timeline:view()]:motion-safe:animate-in supports-[animation-timeline:view()]:motion-safe:slide-in-from-left supports-[animation-timeline:view()]:motion-safe:fill-mode-both supports-[animation-timeline:view()]:motion-safe:ease-linear supports-[animation-timeline:view()]:motion-safe:[animation-duration:auto]! supports-[animation-timeline:view()]:motion-safe:[animation-timeline:--home-step]! supports-[animation-timeline:view()]:motion-safe:[animation-range:entry_calc(var(--stagger-i)*10%)_entry_min(100%,calc(10rem+var(--stagger-i)*2rem))]!";

/** Section header link: the arrow keeps it reading as a link without hover; the underline grows on hover/focus. */
function SectionLink({ href, children }: { href: string; children: string }) {
  return (
    <Link
      href={href}
      className="group link-underline inline-flex min-h-11 shrink-0 items-center gap-1 rounded-sm text-sm font-medium outline-none [--link-underline-bottom:0.625rem] focus-visible:ring-3 focus-visible:ring-ring/60"
    >
      {children}
      <ArrowRight
        aria-hidden
        className="size-4 transition-transform duration-(--motion-base) ease-out-soft group-hover:translate-x-0.5 group-focus-visible:translate-x-0.5"
      />
    </Link>
  );
}

async function Categories() {
  const categories = (await listCategories()).filter((c) => c.parentId === null);
  if (categories.length === 0) return null;
  return (
    <section aria-labelledby="categories-heading" className={SECTION}>
      <h2 id="categories-heading" className="text-2xl font-semibold tracking-tight text-balance">
        Shop by category
      </h2>
      <ul className="stagger mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {categories.map((c) => (
          <li key={c.id} className="reveal">
            <Link
              href={`/shop/${c.slug}`}
              className={cn(
                TILE,
                "group press flex h-full flex-col justify-between gap-3 border border-border bg-card p-4 text-base font-medium tracking-tight outline-none hover:border-brand hover:bg-accent hover:shadow-md hover:shadow-foreground/5 focus-visible:ring-3 focus-visible:ring-ring/60 motion-safe:hover:-translate-y-0.5",
              )}
            >
              <ArrowUpRight
                aria-hidden
                className="size-4 self-end text-muted-foreground transition-[translate,color] duration-(--motion-base) ease-out-soft group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-brand group-focus-visible:translate-x-0.5 group-focus-visible:-translate-y-0.5 group-focus-visible:text-brand"
              />
              <span>{c.name}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CategoriesSkeleton() {
  return (
    <div aria-hidden className={SECTION}>
      <div className="flex h-8 items-center">
        <Skeleton className="h-6 w-48" />
      </div>
      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className={TILE} />
        ))}
      </div>
    </div>
  );
}

async function Featured() {
  const products = await listFeaturedProducts(8);
  return (
    <section aria-labelledby="featured-heading" className={SECTION}>
      <div className="flex items-end justify-between gap-4">
        <h2 id="featured-heading" className="text-2xl font-semibold tracking-tight text-balance">
          New in the catalogue
        </h2>
        <SectionLink href="/shop">See everything</SectionLink>
      </div>
      <div className="mt-6">
        {products.length > 0 ? (
          <ProductGrid products={products} />
        ) : (
          <EmptyState icon={PackageSearch} title="The catalogue is being prepared.">
            In the meantime you can{" "}
            <Link href="/request-item" className="underline underline-offset-4 hover:text-foreground">
              request an item
            </Link>{" "}
            and we will look for it.
          </EmptyState>
        )}
      </div>
    </section>
  );
}

function FeaturedSkeleton() {
  return (
    <div aria-hidden className={SECTION}>
      <div className="flex min-h-11 items-end justify-between gap-4">
        <div className="flex h-8 items-center">
          <Skeleton className="h-6 w-56" />
        </div>
        <div className="flex min-h-11 items-center">
          <Skeleton className="h-4 w-24" />
        </div>
      </div>
      <ProductGridSkeleton className="mt-6" />
    </div>
  );
}

export default function Page() {
  return (
    <>
      <div className="pt-2 sm:pt-8 lg:grid lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-center lg:gap-16 lg:pt-12">
        <section aria-labelledby="hero-heading" className="stagger max-w-4xl">
          <p className="animate-enter flex items-center gap-2 text-sm font-medium text-muted-foreground">
            <span aria-hidden className="size-1.5 rounded-full bg-brand" />
            Request and quote sourcing
          </p>
          <h1
            id="hero-heading"
            className="animate-enter mt-3 text-4xl font-semibold leading-[1.05] tracking-tight text-balance sm:text-6xl"
          >
            Find it. Request it. Pay only once your quote is confirmed.
          </h1>
          <p className="animate-enter mt-6 max-w-xl text-lg text-pretty text-muted-foreground">
            We source lawful goods from China for customers in Canada. Browse the catalogue or tell us what you are looking for. You send a request,
            we confirm a quote, and you only pay after you accept it.
          </p>
          <div className="animate-enter mt-8 flex flex-wrap gap-3">
            <Link href="/request-item" className={cn(buttonVariants({ size: "lg" }), "h-11 px-6 text-base")}>
              Request an Item
            </Link>
            <Link href="/shop" className={cn(buttonVariants({ variant: "outline", size: "lg" }), "h-11 px-6 text-base")}>
              Browse the shop
            </Link>
            <Link href="/under-50" className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "h-11 px-4 text-base")}>
              Under $50
            </Link>
          </div>
        </section>
        <HomeRequestFlow steps={STEPS.map((s) => s.title)} className="hidden lg:block" />
      </div>

      <Suspense fallback={<CategoriesSkeleton />}>
        <Categories />
      </Suspense>
      <Suspense fallback={<FeaturedSkeleton />}>
        <Featured />
      </Suspense>

      <section aria-labelledby="how-heading" className={SECTION}>
        <div className="flex items-end justify-between gap-4">
          <h2 id="how-heading" className="text-2xl font-semibold tracking-tight text-balance">
            How it works
          </h2>
          <SectionLink href="/how-it-works">Full details</SectionLink>
        </div>
        <ol className="stagger mt-6 grid gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s, i) => (
            <li key={s.title} className="reveal relative pt-4 [view-timeline-name:--home-step]">
              <span aria-hidden className="absolute inset-x-0 top-0 h-px overflow-hidden [--stagger-i:inherit]">
                <span className={cn(RULE_DRAW, "block h-full bg-foreground")} />
              </span>
              <p className={cn("font-mono text-xs font-semibold", BRAND_TEXT)}>
                <span aria-hidden>{String(i + 1).padStart(2, "0")}</span>
                <span className="sr-only">Step {i + 1}</span>
              </p>
              <h3 className="mt-1.5 font-medium tracking-tight">{s.title}</h3>
              <p className="mt-2 text-sm text-pretty text-muted-foreground">{s.text}</p>
            </li>
          ))}
        </ol>
        <p className="mt-8 max-w-2xl text-sm text-pretty text-muted-foreground">
          Prices shown in the catalogue are estimates. Logistics is estimated separately, and everything is confirmed in your quote before you pay.
        </p>
      </section>

      <ContentCta className={SECTION} />
    </>
  );
}
