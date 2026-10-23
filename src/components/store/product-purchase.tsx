"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { PublicProduct } from "@/contracts/public";
import { addLine, parseCart } from "./cart-storage";
import { formatMoney } from "./format";
import { CART_KEY, readRaw, writeRaw } from "./local-store";
import { OptionGroup, type Option } from "./option-group";
import { ProductImage } from "./product-image";
import { distinct, filterImages, optionAvailability, resolveVariant, selectableTiers } from "./product-selection";
import { track } from "./track";
import { WishlistButton } from "./wishlist-button";

/**
 * Gallery + purchase panel. Holds selection state only; the cart stores ids and quantity, never prices.
 * `header` is server-rendered (name, brand, badges) and slotted above the price.
 */
export function ProductPurchase({
  product,
  header,
  quantityMax,
  cartLinesMax,
  taxNote,
}: {
  product: PublicProduct;
  header: ReactNode;
  quantityMax: number;
  cartLinesMax: number;
  taxNote: string;
}) {
  const router = useRouter();
  const qtyId = useId();
  const msgId = useId();

  const { tiers, showSelector } = useMemo(() => selectableTiers(product.tiers), [product.tiers]);
  const sizes = useMemo(() => distinct(product.variants.map((v) => v.size)), [product.variants]);
  const colours = useMemo(() => distinct(product.variants.map((v) => v.colour)), [product.variants]);

  const [tierId, setTierId] = useState(tiers[0].id);
  const [size, setSize] = useState<string | null>(sizes.length === 1 ? sizes[0] : null);
  const [colour, setColour] = useState<string | null>(colours.length === 1 ? colours[0] : null);
  const [quantity, setQuantity] = useState("1");
  const [message, setMessage] = useState<string | null>(null);
  const [imageKey, setImageKey] = useState<string | null>(null);
  const actionRef = useRef<HTMLDivElement>(null);
  const [actionVisible, setActionVisible] = useState(true);

  useEffect(() => {
    const el = actionRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setActionVisible(entry.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const tier = tiers.find((t) => t.id === tierId) ?? tiers[0];
  const variant = resolveVariant(product.variants, sizes, colours, size, colour);
  const images = useMemo(() => filterImages(product.images, tier.id, colour), [product.images, tier.id, colour]);
  const mainImage = images.find((i) => i.key === imageKey) ?? images[0] ?? null;

  useEffect(() => {
    track("product_viewed", { productId: product.id, productSlug: product.slug, categorySlug: product.category.slug });
  }, [product.id, product.slug, product.category.slug]);

  function axisOptions(axis: "size" | "colour", values: string[]): Option[] {
    return values.map((value) => {
      const a = optionAvailability(product.variants, axis, value, axis === "size" ? colour : size);
      return {
        value,
        label: value,
        disabled: a === "unavailable",
        note: a === "unavailable" ? "Unavailable" : a === "check_availability" ? "Check availability" : undefined,
      };
    });
  }

  function chooseTier(id: string) {
    setTierId(id);
    setImageKey(null);
    const t = tiers.find((x) => x.id === id);
    if (t) track("quality_tier_selected", { productId: product.id, tierCode: t.code });
  }

  function addToRequest() {
    setMessage(null);
    const problem = (text: string) => {
      setMessage(text);
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      actionRef.current?.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
    };
    if (sizes.length > 0 && size === null) return problem("Choose a size.");
    if (colours.length > 0 && colour === null) return problem("Choose a colour.");
    if (!variant) return problem("That combination isn't available. Try a different option.");
    if (variant.availability === "unavailable") return problem("That option is currently unavailable.");
    const qty = Number.parseInt(quantity, 10);
    if (!Number.isInteger(qty) || qty < 1) return problem("Enter a quantity of at least 1.");
    const q = Math.min(qty, quantityMax);
    const before = parseCart(readRaw(CART_KEY));
    const result = addLine(before, { productId: product.id, tierId: tier.id, variantId: variant.id, quantity: q }, { quantityMax, cartLinesMax });
    if (result.status === "full") return setMessage(`Your request can hold up to ${cartLinesMax} different items.`);
    writeRaw(CART_KEY, JSON.stringify(result.lines));
    setQuantity(String(q));
    if (before.length === 0) track("request_started", { lineCount: result.lines.length });
    toast.success(result.status === "updated" ? "Updated in your request" : "Added to request", {
      description: product.name,
      action: { label: "View cart", onClick: () => router.push("/cart") },
    });
  }

  const unavailable = variant?.availability === "unavailable";

  return (
    <div className="grid gap-8 pb-20 md:pb-0 lg:grid-cols-2 lg:gap-14">
      <div className="space-y-3 lg:sticky lg:top-6 lg:self-start">
        <ProductImage image={mainImage} priority sizes="(min-width: 1024px) 50vw, 100vw" className="rounded-md" />
        {images.length > 1 ? (
          <ul className="flex flex-wrap gap-2" aria-label="Product photos">
            {images.map((img, i) => {
              const current = img.key === mainImage?.key;
              return (
                <li key={img.key}>
                  <button
                    type="button"
                    onClick={() => setImageKey(img.key)}
                    aria-label={`Show photo ${i + 1} of ${images.length}`}
                    aria-current={current}
                    className="block overflow-hidden rounded-md border-2 border-transparent outline-none focus-visible:ring-3 focus-visible:ring-ring/60 aria-[current=true]:border-foreground"
                  >
                    <ProductImage image={img} sizes="64px" className="w-16" />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>

      <div className="space-y-6">
        {header}

        <div>
          <p className="text-3xl font-semibold tracking-tight">{formatMoney(tier.priceCents)}</p>
          <p className="text-sm text-muted-foreground">Estimated price per item, before logistics. Confirmed in your quote.</p>
        </div>

        {showSelector ? (
          <OptionGroup
            legend="Quality"
            layout="cards"
            required
            value={tier.id}
            onChange={chooseTier}
            options={tiers.map((t) => ({ value: t.id, label: `${t.displayName} · ${formatMoney(t.priceCents)}`, description: t.description }))}
          />
        ) : null}

        {sizes.length > 0 ? <OptionGroup legend="Size" required value={size} onChange={setSize} options={axisOptions("size", sizes)} /> : null}
        {colours.length > 0 ? <OptionGroup legend="Colour" required value={colour} onChange={setColour} options={axisOptions("colour", colours)} /> : null}

        {variant?.availability === "check_availability" ? (
          <p className="text-sm text-muted-foreground">We will confirm this option is available when we prepare your quote.</p>
        ) : null}

        <div className="space-y-1.5">
          <Label htmlFor={qtyId}>Quantity</Label>
          <Input
            id={qtyId}
            type="number"
            inputMode="numeric"
            min={1}
            max={quantityMax}
            step={1}
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            className="h-11 w-24"
            aria-describedby={`${qtyId}-hint`}
          />
          <p id={`${qtyId}-hint`} className="text-xs text-muted-foreground">
            1 to {quantityMax} per item.
          </p>
        </div>

        <div ref={actionRef} className="scroll-mt-24 space-y-3">
          <div className="flex flex-wrap gap-3">
            <Button type="button" size="lg" className="h-11 flex-1 px-6 text-base sm:flex-none" onClick={addToRequest} disabled={unavailable} aria-describedby={msgId}>
              {unavailable ? "Unavailable" : "Add to request"}
            </Button>
            <WishlistButton productId={product.id} productName={product.name} variant="full" />
          </div>
          <p id={msgId} role="status" aria-live="polite" className="min-h-5 text-sm text-destructive">
            {message}
          </p>
        </div>

        <div className="space-y-2 rounded-lg border border-border p-4 text-sm">
          <p>
            <span className="font-medium">Estimated logistics for one item: {formatMoney(product.standaloneLogisticsCents)}</span>
            <span className="text-muted-foreground"> (shown separately from the price)</span>
          </p>
          <p className="text-muted-foreground">
            Logistics is estimated once for your whole request, so the figure in your request can differ from this single-item estimate.
          </p>
          {product.bestValueCombined ? <p className="font-medium">Best value when combined with other items.</p> : null}
          <p className="font-medium">Pricing and availability are confirmed before payment.</p>
          <p className="text-muted-foreground">Final price is confirmed in your quote. {taxNote}</p>
        </div>
      </div>

      {!actionVisible ? (
        <div className="fixed inset-x-0 bottom-0 z-30 flex items-center gap-3 border-t border-border bg-background/95 px-4 py-3 backdrop-blur md:hidden">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{product.name}</p>
            <p className="text-sm text-muted-foreground">{formatMoney(tier.priceCents)} est.</p>
          </div>
          <Button type="button" size="lg" className="h-11 px-5 text-base" onClick={addToRequest} disabled={unavailable}>
            {unavailable ? "Unavailable" : "Add to request"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
