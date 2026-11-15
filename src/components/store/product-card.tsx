import Link from "next/link";
import type { CSSProperties } from "react";
import type { PublicProductCard } from "@/contracts/public";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { AUDIENCE_LABEL, formatMoney } from "./format";
import { ProductImage } from "./product-image";
import { WishlistButton } from "./wishlist-button";

export function ProductCard({ product, priority = false }: { product: PublicProductCard; priority?: boolean }) {
  const unavailable = !product.hasAvailableVariant;
  return (
    <article className="relative flex flex-col gap-3">
      <Link
        href={`/product/${product.slug}`}
        className="group/card flex flex-col gap-3 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
      >
        {/* Clipped frame: the hover zoom (hover-capable pointers only; Tailwind's hover variant) never moves layout. */}
        <div className="relative overflow-hidden rounded-md bg-muted">
          <ProductImage
            image={product.image}
            priority={priority}
            sizes="(min-width: 1024px) 25vw, (min-width: 640px) 33vw, 50vw"
            className={cn(
              "transition-[scale,opacity,filter] duration-500 ease-out-soft group-hover/card:scale-[1.04] motion-reduce:group-hover/card:scale-100",
              unavailable && "opacity-60 saturate-50",
            )}
          />
          {unavailable ? (
            <Badge variant="outline" className="absolute bottom-2 left-2 bg-background/90 text-foreground">
              Currently unavailable
            </Badge>
          ) : null}
        </div>
        <div className="space-y-1">
          {/* Imported titles can run long; two lines keeps the grid even (the full name is on the product page). */}
          <h3 className="line-clamp-2 text-sm font-medium leading-snug tracking-tight underline decoration-transparent decoration-1 underline-offset-4 transition-[text-decoration-color] duration-(--motion-base) ease-out-soft group-hover/card:decoration-current group-focus-visible/card:decoration-current">
            {product.name}
          </h3>
          <p className="truncate text-xs text-muted-foreground">
            {[product.brand, AUDIENCE_LABEL[product.audience]].filter(Boolean).join(" · ")}
          </p>
          <p className="text-sm">
            <span className="text-muted-foreground">From </span>
            <span className="font-medium">{formatMoney(product.fromPriceCents)}</span>
          </p>
        </div>
      </Link>
      {product.isVerifiedQuality ? (
        <Badge variant="secondary" className="pointer-events-none absolute left-2 top-2">
          Quality Verified
        </Badge>
      ) : null}
      <WishlistButton productId={product.id} productName={product.name} className="absolute right-0.5 top-0.5" />
    </article>
  );
}

/**
 * Cards fade up as their row scrolls in (`reveal`; plainly visible without scroll-timeline support or under reduced
 * motion, and cards already in view on load are at their end state). The stagger offset is the card's column, not its
 * list index, so every row gets the same left-to-right offset at 2, 3 and 4 columns.
 */
export function ProductGrid({ products }: { products: PublicProductCard[] }) {
  return (
    <ul className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-4">
      {products.map((p, i) => (
        <li
          key={p.id}
          className="reveal [--stagger-i:var(--col-2)] sm:[--stagger-i:var(--col-3)] lg:[--stagger-i:var(--col-4)]"
          style={{ "--col-2": i % 2, "--col-3": i % 3, "--col-4": i % 4 } as CSSProperties}
        >
          <ProductCard product={p} priority={i < 4} />
        </li>
      ))}
    </ul>
  );
}
