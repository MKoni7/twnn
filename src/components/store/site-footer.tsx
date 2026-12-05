import Link from "next/link";
import { BRAND_NAME } from "@/lib/client/brand";
import { ARCH_PIECES } from "@/components/store/home/arch-pieces";

// 44px targets; the underline grows in on hover/focus (link-underline) and the colour lifts to ink.
const linkClass =
  "link-underline [--link-underline-bottom:0.625rem] inline-flex min-h-11 items-center rounded-sm outline-none transition-colors duration-(--motion-fast) ease-(--ease-out) hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/60";

export function SiteFooter() {
  return (
    <footer className="mt-24 border-t border-border">
      <div className="page-frame mx-auto grid w-full max-w-6xl gap-8 px-4 py-10 text-sm sm:grid-cols-3">
        <div className="space-y-2">
          <p className="font-semibold tracking-tight">{BRAND_NAME}</p>
          <p className="max-w-xs text-muted-foreground">
            A request-and-quote sourcing service for lawful goods from China. Prices shown are estimates until your quote is confirmed.
          </p>
        </div>
        <nav aria-label="Footer" className="space-y-2">
          <p className="font-medium">Explore</p>
          <ul className="text-muted-foreground">
            <li><Link className={linkClass} href="/shop">Shop</Link></li>
            <li><Link className={linkClass} href="/under-50">Under $50</Link></li>
            <li><Link className={linkClass} href="/request-item">Request an Item</Link></li>
            <li><Link className={linkClass} href="/how-it-works">How it works</Link></li>
            <li><Link className={linkClass} href="/track">Track an order</Link></li>
          </ul>
        </nav>
        <nav aria-label="Legal" className="space-y-2">
          <p className="font-medium">Policies</p>
          <ul className="text-muted-foreground">
            <li><Link className={linkClass} href="/privacy">Privacy</Link></li>
            <li><Link className={linkClass} href="/terms">Terms</Link></li>
            <li><Link className={linkClass} href="/refunds">Refunds and cancellations</Link></li>
          </ul>
        </nav>
      </div>
      {/* CC BY 4.0 attribution for the home page's 3D models. */}
      <p className="page-frame mx-auto w-full max-w-6xl px-4 pb-6 text-[0.7rem] leading-relaxed text-muted-foreground">
        3D models:{" "}
        {ARCH_PIECES.map((p, i) => (
          <span key={p.id}>
            {i > 0 ? "; " : ""}
            <a href={p.credit.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-foreground">
              {p.credit.title}
            </a>{" "}
            by {p.credit.author}
            {p.credit.changed ? ` (${p.credit.changed})` : ""}
          </span>
        ))}
        . Licensed under{" "}
        <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-foreground">
          CC BY 4.0
        </a>
        .
      </p>
    </footer>
  );
}
