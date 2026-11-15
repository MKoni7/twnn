"use client";

import Link from "next/link";
import { ShoppingBagIcon } from "lucide-react";
import { useMemo, useState, useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";
import { cartItemCount, parseCart } from "./cart-storage";
import { CART_KEY, useRawStore } from "./local-store";

const noopSubscribe = () => () => {};

/** Header link to the request cart at /cart (page built in M4) with a count read from localStorage. */
export function CartLink() {
  const raw = useRawStore(CART_KEY);
  const count = useMemo(() => cartItemCount(parseCart(raw)), [raw]);
  // false while hydrating (server snapshot), true after: the stored count appearing on first paint is not a "change".
  const hydrated = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const [last, setLast] = useState({ count, hydrated });
  const [bump, setBump] = useState(false);
  if (last.count !== count || last.hydrated !== hydrated) {
    setLast({ count, hydrated });
    setBump(last.hydrated && hydrated && last.count !== count);
  }
  return (
    <Link
      href="/cart"
      className="press relative inline-flex min-h-11 items-center gap-1.5 rounded-md px-2.5 text-sm outline-none hover:text-brand focus-visible:ring-3 focus-visible:ring-ring/60"
    >
      <ShoppingBagIcon aria-hidden className="size-4" />
      <span className="sr-only md:not-sr-only">Cart</span>
      {count > 0 ? (
        // Remounting on each changed count replays the bump.
        <span
          key={bump ? count : "initial"}
          className={cn(
            "inline-flex min-w-5 items-center justify-center rounded-full bg-foreground px-1.5 text-xs font-medium text-background",
            bump && "animate-bump",
          )}
        >
          {count}
          <span className="sr-only"> {count === 1 ? "item" : "items"} in your cart</span>
        </span>
      ) : null}
    </Link>
  );
}
