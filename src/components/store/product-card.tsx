import Link from "next/link";
import type { PublicProductCard } from "@/contracts/public";
import { Badge } from "@/components/ui/badge";
import { AUDIENCE_LABEL, formatMoney } from "./format";
import { ProductImage } from "./product-image";
import { WishlistButton } from "./wishlist-button";

export function ProductCard({ product, priority = false }: { product: PublicProductCard; priority?: boolean }) {
  return (
    <article className="group relative flex flex-col gap-3">
      <Link
        href={`/product/${product.slug}`}
        className="flex flex-col gap-3 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
      >
        <div className="overflow-hidden rounded-md">
          <ProductImage
            image={product.image}
            priority={priority}
            sizes="(min-width: 1024px) 25vw, (min-width: 640px) 33vw, 50vw"
            className="transition-transform duration-300 group-hover:scale-[1.02] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
          />
        </div>
        <div className="space-y-1">
          {/* Imported titles can run long; two lines keeps the grid even (the full name is on the product page). */}
          <h3 className="line-clamp-2 text-sm font-medium leading-snug tracking-tight">{product.name}</h3>
          <p className="truncate text-xs text-muted-foreground">
            {[product.brand, AUDIENCE_LABEL[product.audience]].filter(Boolean).join(" · ")}
          </p>
          <p className="text-sm">
            <span className="text-muted-foreground">From </span>
            <span className="font-medium">{formatMoney(product.fromPriceCents)}</span>
          </p>
          {!product.hasAvailableVariant ? <p className="text-xs text-muted-foreground">Currently unavailable</p> : null}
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

export function ProductGrid({ products }: { products: PublicProductCard[] }) {
  return (
    <ul className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-4">
      {products.map((p, i) => (
        <li key={p.id}>
          <ProductCard product={p} priority={i < 4} />
        </li>
      ))}
    </ul>
  );
}
