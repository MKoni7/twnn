import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export default function NotFound() {
  return (
    <section className="max-w-xl py-12">
      <p className="text-sm text-muted-foreground">404</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">We couldn&apos;t find that page</h1>
      <p className="mt-4 text-muted-foreground">The link may be old, or the item may no longer be listed.</p>
      <div className="mt-8 flex flex-wrap gap-3">
        <Link href="/shop" className={cn(buttonVariants({ size: "lg" }), "h-11 px-6 text-base")}>
          Browse the shop
        </Link>
        <Link href="/request-item" className={cn(buttonVariants({ variant: "outline", size: "lg" }), "h-11 px-6 text-base")}>
          Request an Item
        </Link>
      </div>
    </section>
  );
}
