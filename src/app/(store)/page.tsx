import Link from "next/link";
import { Suspense } from "react";
import { ArrowRight, ArrowUpRight, PackageSearch } from "lucide-react";
import { EmptyState } from "@/components/store/empty-state";
import { HomeBand, HomeHero } from "@/components/store/home/home-hero";
import { StepScale } from "@/components/store/home/step-scale";
import { ProductGrid } from "@/components/store/product-card";
import { ProductGridSkeleton, Skeleton } from "@/components/store/skeleton";
import { cn } from "@/lib/utils";
import { listCategories, listFeaturedProducts } from "@/server/public";

const STEPS = [
  { title: "Choose", text: "Pick items from the catalogue, or ask us to find something that isn't listed." },
  { title: "Request", text: "Add items to your request and send it. Nothing is charged at this point." },
  { title: "Confirm", text: "We check availability and send a confirmed quote. You decide whether to accept it." },
  { title: "Pay & track", text: "Pay by Interac e-Transfer or cash, then follow your order with a private tracking link." },
] as const;

const DOORS = [
  { href: "/shop", title: "Shop the catalogue", text: "Browse what we can source now, each piece with an estimated price in CAD.", cta: "Go to the shop" },
  { href: "/request-item", title: "Can't find something?", text: "Send a photo or a link and we will look for it and quote it. Nothing is charged until you accept.", cta: "Request an item" },
] as const;

/** Vertical rhythm between home sections (also used by the loading skeletons so nothing jumps). */
const SECTION = "mt-16 sm:mt-20";
const TILE = "min-h-24 rounded-lg";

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
      <HomeHero />
      <HomeBand />

      <Suspense fallback={<CategoriesSkeleton />}>
        <Categories />
      </Suspense>
      <Suspense fallback={<FeaturedSkeleton />}>
        <Featured />
      </Suspense>

      <section aria-labelledby="how-heading" className={SECTION}>
        <div className="flex items-end justify-between gap-4">
          <h2 id="how-heading" className="text-2xl font-semibold tracking-tight text-balance">
            From your idea to your door.
          </h2>
          <SectionLink href="/how-it-works">Full details</SectionLink>
        </div>
        <StepScale steps={STEPS} />
        <p className="mt-8 max-w-2xl text-sm text-pretty text-muted-foreground">
          Prices shown in the catalogue are estimates. Logistics is estimated separately, and everything is confirmed in your quote before you pay.
        </p>
      </section>

      <section aria-label="Where to start" className={cn(SECTION, "grid gap-3 sm:grid-cols-2")}>
        {DOORS.map((d) => (
          <Link
            key={d.href}
            href={d.href}
            className="reveal group press flex min-h-48 flex-col justify-between gap-8 rounded-xl bg-foreground p-6 text-background outline-none focus-visible:ring-3 focus-visible:ring-ring/60 sm:p-8"
          >
            <span>
              <span className="block text-2xl font-semibold tracking-tight text-balance">{d.title}</span>
              <span className="mt-2 block max-w-sm text-pretty text-background/75">{d.text}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 text-sm font-medium">
              {d.cta}
              <ArrowRight aria-hidden className="size-4 transition-transform duration-(--motion-base) group-hover:translate-x-0.5" />
            </span>
          </Link>
        ))}
      </section>
    </>
  );
}
