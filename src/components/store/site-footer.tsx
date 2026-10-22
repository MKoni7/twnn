import Link from "next/link";
import { BRAND_NAME } from "@/lib/client/brand";

const linkClass = "rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/60";

export function SiteFooter() {
  return (
    <footer className="mt-24 border-t border-border">
      <div className="mx-auto grid w-full max-w-6xl gap-8 px-4 py-10 text-sm sm:grid-cols-3">
        <div className="space-y-2">
          <p className="font-semibold tracking-tight">{BRAND_NAME}</p>
          <p className="max-w-xs text-muted-foreground">
            A request-and-quote sourcing service for lawful goods from China. Prices shown are estimates until your quote is confirmed.
          </p>
        </div>
        <nav aria-label="Footer" className="space-y-2">
          <p className="font-medium">Explore</p>
          <ul className="space-y-1.5 text-muted-foreground">
            <li><Link className={linkClass} href="/shop">Shop</Link></li>
            <li><Link className={linkClass} href="/under-50">Under $50</Link></li>
            <li><Link className={linkClass} href="/request-item">Request an Item</Link></li>
            <li><Link className={linkClass} href="/how-it-works">How it works</Link></li>
            <li><Link className={linkClass} href="/track">Track an order</Link></li>
          </ul>
        </nav>
        <nav aria-label="Legal" className="space-y-2">
          <p className="font-medium">Policies</p>
          <ul className="space-y-1.5 text-muted-foreground">
            <li><Link className={linkClass} href="/privacy">Privacy</Link></li>
            <li><Link className={linkClass} href="/terms">Terms</Link></li>
            <li><Link className={linkClass} href="/refunds">Refunds and cancellations</Link></li>
          </ul>
        </nav>
      </div>
    </footer>
  );
}
