"use client";

import Link from "next/link";
import { ShoppingBagIcon } from "lucide-react";
import { useMemo } from "react";
import { cartItemCount, parseCart } from "./cart-storage";
import { CART_KEY, useRawStore } from "./local-store";

/** Header link to the request cart at /cart (page built in M4) with a count read from localStorage. */
export function CartLink() {
  const raw = useRawStore(CART_KEY);
  const count = useMemo(() => cartItemCount(parseCart(raw)), [raw]);
  return (
    <Link
      href="/cart"
      className="relative inline-flex min-h-11 items-center gap-1.5 rounded-md px-2.5 text-sm outline-none hover:text-brand focus-visible:ring-3 focus-visible:ring-ring/60"
    >
      <ShoppingBagIcon aria-hidden className="size-4" />
      <span className="sr-only md:not-sr-only">Cart</span>
      {count > 0 ? (
        <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-foreground px-1.5 text-xs font-medium text-background">
          {count}
          <span className="sr-only"> {count === 1 ? "item" : "items"} in your cart</span>
        </span>
      ) : null}
    </Link>
  );
}
