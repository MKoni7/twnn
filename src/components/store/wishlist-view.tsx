"use client";

import Link from "next/link";
import { HeartIcon, PackageOpenIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { getWishlistProducts } from "@/app/(store)/wishlist/actions";
import { Button } from "@/components/ui/button";
import type { PublicProductCard } from "@/contracts/public";
import { EmptyState } from "./empty-state";
import { ProductGrid } from "./product-card";
import { ProductGridSkeleton } from "./skeleton";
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
      <EmptyState icon={HeartIcon} title="Your wishlist is empty." action={<BrowseShop />}>
        Use the heart on any product to save it here. Your wishlist is stored in this browser only.
      </EmptyState>
    );
  }

  if (!state || state.key !== key) {
    return (
      <>
        <p role="status" className="sr-only">
          Loading your saved items…
        </p>
        {/* Room for the intro line above the grid, so the loaded view does not shift. */}
        <div aria-hidden className="mb-6 h-5" />
        <ProductGridSkeleton count={Math.min(ids.length, 8)} />
      </>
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
      <EmptyState icon={PackageOpenIcon} title="None of your saved items are listed any more." action={<BrowseShop />} />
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

function BrowseShop() {
  return (
    <Button asChild size="lg" className="h-11 px-5">
      <Link href="/shop">Browse the shop</Link>
    </Button>
  );
}
