"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/contracts/results";
import { cn } from "@/lib/utils";
import { ResultMessage } from "./action-form";

export type PickerImage = { id: string; url: string; alt: string };
export type PickerGroup = { tierId: string | null; name: string; images: PickerImage[] };
type SetCover = (input: { productId: string; imageId: string; scope: "product" | "tier" }) => Promise<ActionResult<unknown>>;

/**
 * What customers see first, chosen by clicking a photo. Plain products: the clicked photo becomes the cover.
 * Colourway products (D-D38): a click makes the photo that colour's thumbnail; "Lead with this colour" makes the
 * colour's thumbnail the product cover and opens the product page on that colour.
 */
export function CoverPicker({
  productId,
  colourway,
  cover,
  groups,
  setCover,
}: {
  productId: string;
  colourway: boolean;
  /** The product's first photo overall (the shop card). */
  cover: PickerImage | null;
  groups: PickerGroup[];
  setCover: SetCover;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<ActionResult<unknown> | null>(null);

  function choose(imageId: string, scope: "product" | "tier") {
    setBusy(imageId);
    start(async () => {
      const res = await setCover({ productId, imageId, scope });
      setResult(res.ok ? null : res);
      router.refresh();
      setBusy(null);
    });
  }

  if (!cover) return null;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={cover.url} alt={cover.alt} width={112} height={140} className="h-36 w-28 rounded-lg border object-cover" />
        <div className="space-y-1 text-sm">
          <p className="font-medium">Cover photo</p>
          <p className="text-muted-foreground">
            What customers see first: the shop card and the first photo on the product page.
            {colourway ? " It is the thumbnail of the first colour below." : " Click any photo below to use it instead."}
          </p>
          {pending ? <p className="text-xs text-muted-foreground">Saving…</p> : null}
        </div>
      </div>

      {groups.map((g, gi) =>
        g.images.length === 0 ? null : (
          <div key={g.tierId ?? "none"} className="space-y-2">
            {colourway ? (
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-medium">{g.name}</p>
                {gi === 0 ? (
                  <span className="rounded-full bg-muted px-2 py-0.5 text-xs">Shown first</span>
                ) : g.tierId ? (
                  <Button type="button" size="xs" variant="outline" disabled={pending} onClick={() => choose(g.images[0]!.id, "product")}>
                    Lead with this colour
                  </Button>
                ) : null}
              </div>
            ) : null}
            <ul className="flex gap-2 overflow-x-auto pb-1">
              {g.images.map((img, i) => {
                const isFirst = i === 0;
                return (
                  <li key={img.id} className="shrink-0">
                    <button
                      type="button"
                      disabled={pending || isFirst}
                      onClick={() => choose(img.id, colourway && g.tierId ? "tier" : "product")}
                      title={isFirst ? (colourway && g.tierId ? "This colour's thumbnail" : "Cover") : colourway && g.tierId ? "Use as this colour's thumbnail" : "Use as cover"}
                      className={cn(
                        "relative block overflow-hidden rounded-md border-2 transition-opacity",
                        isFirst ? "border-primary" : "border-transparent hover:border-muted-foreground/50",
                        busy === img.id && "opacity-50",
                      )}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={img.url} alt={img.alt} width={64} height={80} loading="lazy" className="h-20 w-16 object-cover" />
                      {isFirst ? (
                        <span className="absolute inset-x-0 bottom-0 bg-primary/90 text-center text-[10px] font-medium text-primary-foreground">
                          {colourway && g.tierId ? "Thumbnail" : "Cover"}
                        </span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ),
      )}
      {colourway ? <p className="text-xs text-muted-foreground">Click a photo to make it that colour&apos;s thumbnail.</p> : null}
      <ResultMessage result={result} />
    </div>
  );
}
