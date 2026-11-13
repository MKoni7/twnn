import Link from "next/link";
import { HeartIcon } from "lucide-react";
import { Suspense } from "react";
import { BRAND_NAME } from "@/lib/client/brand";
import { CartLink } from "./cart-link";
import { MobileMenu } from "./mobile-menu";
import { NavLinks } from "./nav-links";

const NAV = [
  { href: "/shop", label: "Shop" },
  { href: "/under-50", label: "Under $50" },
  { href: "/request-item", label: "Request an Item" },
  { href: "/how-it-works", label: "How It Works" },
  { href: "/track", label: "Track Order" },
] as const;

const linkClass =
  "inline-flex min-h-11 items-center rounded-md px-2.5 text-sm outline-none hover:text-brand focus-visible:ring-3 focus-visible:ring-ring/60";
// The current section keeps the ink colour (contrast) and gets a terracotta underline (D-D7 accent).
const navLinkClass = `${linkClass} aria-[current=page]:font-medium aria-[current=page]:underline aria-[current=page]:decoration-brand aria-[current=page]:decoration-2 aria-[current=page]:underline-offset-8`;

export function SiteHeader() {
  return (
    <header className="relative border-b border-border bg-background">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-4 px-4">
        <Link
          href="/"
          className="inline-flex min-h-11 items-center rounded-md text-lg font-semibold tracking-tight outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
        >
          {BRAND_NAME}
        </Link>
        <nav aria-label="Main" className="hidden items-center md:flex">
          {/* usePathname() is request data: the static links render first, the current-page marker streams in. */}
          <Suspense
            fallback={NAV.map((item) => (
              <Link key={item.href} href={item.href} className={navLinkClass}>
                {item.label}
              </Link>
            ))}
          >
            <NavLinks items={NAV} className={navLinkClass} />
          </Suspense>
        </nav>
        <div className="flex items-center">
          <Link href="/wishlist" className={`${linkClass} gap-1.5`}>
            <HeartIcon aria-hidden className="size-4" />
            <span className="sr-only md:not-sr-only">Wishlist</span>
          </Link>
          <CartLink />
          {/* usePathname() is request data under cacheComponents: stream it in behind a same-size placeholder. */}
          <Suspense fallback={<div aria-hidden className="size-11 md:hidden" />}>
            <MobileMenu items={NAV} />
          </Suspense>
        </div>
      </div>
    </header>
  );
}
