import Link from "next/link";
import { Suspense } from "react";
import { buttonVariants } from "@/components/ui/button";
import { ProductGrid } from "@/components/store/product-card";
import { cn } from "@/lib/utils";
import { listCategories, listFeaturedProducts } from "@/server/public";

const STEPS = [
  { title: "Choose", text: "Pick items from the catalogue, or ask us to find something that isn't listed." },
  { title: "Send a request", text: "Add items to your request and send it. Nothing is charged at this point." },
  { title: "Confirm your quote", text: "We check availability and send a confirmed quote. You decide whether to accept it." },
  { title: "Pay and track", text: "Pay by Interac e-Transfer or cash, then follow your order with a private tracking link." },
] as const;

async function Categories() {
  const categories = (await listCategories()).filter((c) => c.parentId === null);
  if (categories.length === 0) return null;
  return (
    <section aria-labelledby="categories-heading" className="mt-20">
      <h2 id="categories-heading" className="text-2xl font-semibold tracking-tight">
        Shop by category
      </h2>
      <ul className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {categories.map((c) => (
          <li key={c.id}>
            <Link
              href={`/shop/${c.slug}`}
              className="flex min-h-24 items-end rounded-lg border border-border p-4 text-base font-medium tracking-tight outline-none transition-colors hover:border-brand hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/60"
            >
              {c.name}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

async function Featured() {
  const products = await listFeaturedProducts(8);
  return (
    <section aria-labelledby="featured-heading" className="mt-20">
      <div className="flex items-end justify-between gap-4">
        <h2 id="featured-heading" className="text-2xl font-semibold tracking-tight">
          New in the catalogue
        </h2>
        <Link href="/shop" className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">
          See everything
        </Link>
      </div>
      <div className="mt-6">
        {products.length > 0 ? (
          <ProductGrid products={products} />
        ) : (
          <div className="rounded-lg border border-dashed border-border px-6 py-14 text-center">
            <p className="font-medium">The catalogue is being prepared.</p>
            <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
              In the meantime you can{" "}
              <Link href="/request-item" className="underline underline-offset-4">
                request an item
              </Link>{" "}
              and we will look for it.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

export default function Page() {
  return (
    <>
      <section className="max-w-4xl py-6 sm:py-14">
        <p className="text-sm font-medium text-muted-foreground">Request and quote sourcing</p>
        <h1 className="mt-3 text-4xl font-semibold leading-[1.05] tracking-tight sm:text-6xl">
          Find it. Request it. Pay only once your quote is confirmed.
        </h1>
        <p className="mt-6 max-w-xl text-lg text-muted-foreground">
          We source lawful goods from China for customers in Canada. Browse the catalogue or tell us what you are looking for. You send a request,
          we confirm a quote, and you only pay after you accept it.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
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

      <Suspense fallback={<div aria-hidden className="mt-20 h-40" />}>
        <Categories />
      </Suspense>
      <Suspense fallback={<div aria-hidden className="mt-20 h-96" />}>
        <Featured />
      </Suspense>

      <section aria-labelledby="how-heading" className="mt-20">
        <div className="flex items-end justify-between gap-4">
          <h2 id="how-heading" className="text-2xl font-semibold tracking-tight">
            How it works
          </h2>
          <Link href="/how-it-works" className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">
            Full details
          </Link>
        </div>
        <ol className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s, i) => (
            <li key={s.title} className="border-t border-foreground pt-4">
              <p className="text-sm text-muted-foreground">Step {i + 1}</p>
              <h3 className="mt-1 font-medium tracking-tight">{s.title}</h3>
              <p className="mt-2 text-sm text-muted-foreground">{s.text}</p>
            </li>
          ))}
        </ol>
        <p className="mt-6 max-w-2xl text-sm text-muted-foreground">
          Prices shown in the catalogue are estimates. Logistics is estimated separately, and everything is confirmed in your quote before you pay.
        </p>
      </section>
    </>
  );
}
