import Link from "next/link";
import { HeartIcon } from "lucide-react";
import { Suspense } from "react";
import { BRAND_NAME } from "@/lib/client/brand";
import { BrandLogo } from "./brand-logo";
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

const linkBase =
  "inline-flex min-h-11 items-center rounded-md px-2.5 text-sm outline-none hover:text-brand focus-visible:ring-3 focus-visible:ring-ring/60";
// Icon links (wishlist, cart) and the wordmark: colour transition plus a small press.
const headerIconLinkClass = `${linkBase} press`;
// Section links: hover underline grows from the left (link-underline). The current section keeps the ink colour
// (contrast) and a static terracotta underline (D-D7 accent); link-underline hides its own line on aria-current=page.
const navLinkClass = `${linkBase} link-underline [--link-underline-inset:0.625rem] [--link-underline-bottom:0.625rem] transition-colors duration-(--motion-fast) ease-(--ease-out) aria-[current=page]:font-medium aria-[current=page]:underline aria-[current=page]:decoration-brand aria-[current=page]:decoration-2 aria-[current=page]:underline-offset-8`;

export function SiteHeader() {
  return (
    // Sticky and translucent where backdrop-filter works (solid otherwise); a shadow fades in once the page scrolls.
    <header className="header-scroll-shadow sticky top-0 z-40 border-b border-border bg-background supports-[backdrop-filter]:bg-background/85 supports-[backdrop-filter]:backdrop-blur-md">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-4 px-4">
        <Link
          href="/"
          aria-label={BRAND_NAME}
          className="press inline-flex min-h-11 items-center rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
        >
          {/* The embossed mark sits on its own beige plate (as in the source artwork) so it reads on light and dark headers. */}
          <span className="logo-plate inline-flex h-10 items-center rounded-md px-2.5">
            <BrandLogo id="hdr-logo" title={null} className="w-16" />
          </span>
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
          <Link href="/wishlist" className={`${headerIconLinkClass} gap-1.5`}>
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
