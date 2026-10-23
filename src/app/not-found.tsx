import Link from "next/link";
import { StoreShell } from "@/components/store/store-shell";

// Root 404 for URLs outside any route group (store and order groups have their own).
export default function NotFound() {
  return (
    <StoreShell>
      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-4 py-16">
        <p className="text-sm text-muted-foreground">404</p>
        <h1 className="text-3xl font-semibold tracking-tight">We couldn&apos;t find that page</h1>
        <p className="text-muted-foreground">The link may be out of date, or the page may have moved.</p>
        <div className="flex flex-wrap gap-3 pt-2">
          <Link href="/shop" className="inline-flex min-h-11 items-center rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground">
            Browse the shop
          </Link>
          <Link href="/request-item" className="inline-flex min-h-11 items-center rounded-md border px-5 text-sm font-medium">
            Request an item
          </Link>
        </div>
      </div>
    </StoreShell>
  );
}
