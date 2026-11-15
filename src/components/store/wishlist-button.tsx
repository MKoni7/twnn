"use client";

import { HeartIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { parseWishlist } from "./cart-storage";
import { readRaw, useRawStore, writeRaw, WISHLIST_KEY } from "./local-store";
import { track } from "./track";

export function useWishlist() {
  const raw = useRawStore(WISHLIST_KEY);
  return useMemo(() => parseWishlist(raw), [raw]);
}

export function toggleWishlist(productId: string): boolean {
  const current = parseWishlist(readRaw(WISHLIST_KEY));
  const saved = current.includes(productId);
  const next = saved ? current.filter((id) => id !== productId) : [...current, productId].slice(-100);
  writeRaw(WISHLIST_KEY, JSON.stringify(next));
  if (!saved) track("wishlist_added", { productId });
  return !saved;
}

export function WishlistButton({
  productId,
  productName,
  variant = "icon",
  className,
}: {
  productId: string;
  productName: string;
  variant?: "icon" | "full";
  className?: string;
}) {
  const ids = useWishlist();
  const saved = ids.includes(productId);
  const label = saved ? `Remove ${productName} from wishlist` : `Save ${productName} to wishlist`;
  // Bumped only by a user save: the heart remounts and pops. Already-saved items render still; removal just fades.
  const [popKey, setPopKey] = useState(0);
  const heartClass = cn(
    "fill-transparent transition-[fill,color] duration-(--motion-fast) ease-(--ease-out)",
    saved && "fill-brand text-brand",
    saved && popKey > 0 && "animate-pop",
  );

  function onClick() {
    const nowSaved = toggleWishlist(productId);
    if (nowSaved) setPopKey((k) => k + 1);
    toast(nowSaved ? "Saved to your wishlist" : "Removed from your wishlist");
  }

  if (variant === "full") {
    return (
      <Button type="button" variant="outline" size="lg" className={cn("h-11 px-4", className)} aria-pressed={saved} onClick={onClick}>
        <HeartIcon key={popKey} aria-hidden className={heartClass} />
        {saved ? "Saved to wishlist" : "Save to wishlist"}
      </Button>
    );
  }
  return (
    <button
      type="button"
      aria-pressed={saved}
      aria-label={label}
      onClick={onClick}
      className={cn("press group/heart inline-flex size-11 items-center justify-center rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/60", className)}
    >
      <span className="inline-flex size-9 items-center justify-center rounded-full bg-background/90 shadow-sm transition-colors group-hover/heart:bg-background">
        <HeartIcon key={popKey} aria-hidden className={cn("size-4", heartClass)} />
      </span>
    </button>
  );
}
