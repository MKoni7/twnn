"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getWishlistProducts } from "@/app/(store)/wishlist/actions";
import type { PublicProductCard } from "@/contracts/public";
import { ProductGrid } from "./product-card";
import { useWishlist } from "./wishlist-button";

type State = { key: string; status: "ok" | "error"; items: PublicProductCard[] };

/** Browser-local wishlist: ids from localStorage, current public data from a server action. */
export function WishlistView() {
  const ids = useWishlist();
  const key = ids.join(",");
  const [state, setState] = useState<State | null>(null);

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    void getWishlistProducts({ ids: key.split(",") })
      .then((res) => {
        if (!cancelled) setState({ key, status: res.ok ? "ok" : "error", items: res.ok ? res.data : [] });
      })
      .catch(() => {
        if (!cancelled) setState({ key, status: "error", items: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [key]);

  if (ids.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-border px-6 py-14 text-center">
        <p className="font-medium">Your wishlist is empty.</p>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
          Use the heart on any product to save it here. Your wishlist is stored in this browser only.{" "}
          <Link href="/shop" className="underline underline-offset-4">
            Browse the shop
          </Link>
          .
        </p>
      </div>
    );
  }

  if (!state || state.key !== key) {
    return (
      <p role="status" className="text-muted-foreground">
        Loading your saved items…
      </p>
    );
  }
  if (state.status === "error") {
    return (
      <p role="alert" className="text-destructive">
        We couldn&apos;t load your wishlist. Please refresh and try again.
      </p>
    );
  }
  if (state.items.length === 0) {
    return (
      <p className="text-muted-foreground">
        None of your saved items are listed any more.{" "}
        <Link href="/shop" className="underline underline-offset-4">
          Browse the shop
        </Link>
        .
      </p>
    );
  }
  const order = new Map(ids.map((id, i) => [id, i]));
  const items = [...state.items].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  return (
    <>
      <p className="mb-6 text-sm text-muted-foreground">Open a product to choose its options and add it to your request.</p>
      <ProductGrid products={items} />
    </>
  );
}
