import Link from "next/link";
import { HeartIcon } from "lucide-react";
import { BRAND_NAME } from "@/lib/client/brand";
import { CartLink } from "./cart-link";

const NAV = [
  { href: "/shop", label: "Shop" },
  { href: "/under-50", label: "Under $50" },
  { href: "/request-item", label: "Request an Item" },
  { href: "/how-it-works", label: "How It Works" },
  { href: "/track", label: "Track Order" },
] as const;

const linkClass =
  "inline-flex min-h-9 items-center rounded-md px-2 text-sm outline-none hover:text-brand focus-visible:ring-3 focus-visible:ring-ring/60";

export function SiteHeader() {
  return (
    <header className="border-b border-border bg-background">
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-3">
        <Link
          href="/"
          className="rounded-md py-1 text-lg font-semibold tracking-tight outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
        >
          {BRAND_NAME}
        </Link>
        <nav aria-label="Main" className="order-3 -mx-2 flex w-full flex-wrap items-center gap-x-1 md:order-none md:mx-0 md:w-auto">
          {NAV.map((item) => (
            <Link key={item.href} href={item.href} className={linkClass}>
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-1">
          <Link href="/wishlist" className={linkClass}>
            <HeartIcon aria-hidden className="mr-1.5 size-4" />
            Wishlist
          </Link>
          <CartLink />
        </div>
      </div>
    </header>
  );
}
