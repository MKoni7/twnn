"use client";

import { XIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useOptimistic, useRef, useState, useTransition } from "react";
import type { ActionResult } from "@/contracts/results";
import { cn } from "@/lib/utils";
import { ResultMessage } from "./action-form";

export type PickerImage = { id: string; url: string; alt: string; label?: string };
type SetCover = (input: { productId: string; imageId: string; scope: "product" | "tier" }) => Promise<ActionResult<unknown>>;

/**
 * One small photo (the current cover, or a colour's thumbnail). Clicking it opens a pop-up with the photos to choose
 * from; choosing one saves it and closes the pop-up. scope "product": the product cover (on colourway products its
 * colour also moves first); "tier": that colour's thumbnail (D-D38).
 */
export function CoverPicker({
  productId,
  scope,
  current,
  choices,
  title,
  setCover,
  size = "md",
  leadImageId,
}: {
  productId: string;
  scope: "product" | "tier";
  current: PickerImage;
  choices: PickerImage[];
  title: string;
  setCover: SetCover;
  size?: "sm" | "md";
  /** Colourway card: offers "Show this colour first" in the pop-up (makes this image the product cover). */
  leadImageId?: string;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult<unknown> | null>(null);
  // Optimistic: the chosen photo shows at once and the pop-up closes. When the save ends, `current` (re-rendered by
  // the action's revalidation) takes over again, or the old photo comes back if the save failed.
  const [display, setDisplay] = useOptimistic(current);

  function choose(imageId: string, chosenScope: "product" | "tier" = scope) {
    if (imageId === display.id && chosenScope === scope) return dialog.current?.close();
    const picked = choices.find((c) => c.id === imageId);
    setResult(null);
    dialog.current?.close();
    start(async () => {
      if (picked && chosenScope === scope) setDisplay(picked);
      const res = await setCover({ productId, imageId, scope: chosenScope });
      if (!res.ok) {
        setResult(res);
        router.refresh();
      }
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        title={`${title}: click to change`}
        aria-label={`${title}: change photo`}
        className="group relative block w-full shrink-0 overflow-hidden rounded-md border hover:ring-2 hover:ring-ring/50 focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={display.url} alt={display.alt} width={96} height={120} className={cn("object-cover", size === "sm" ? "h-20 w-16" : "aspect-[4/5] w-full")} />
        <span className="absolute inset-x-0 bottom-0 bg-black/60 text-center text-[10px] text-white opacity-0 group-hover:opacity-100">Change</span>
      </button>
      <dialog
        ref={dialog}
        onClick={(e) => e.target === dialog.current && dialog.current?.close()}
        className="m-auto max-h-[85vh] w-[min(92vw,720px)] rounded-xl border bg-background p-0 text-foreground backdrop:bg-black/50"
      >
        <div className="sticky top-0 flex items-center justify-between gap-2 border-b bg-background px-4 py-3">
          <p className="text-sm font-medium">
            {title}
            <span className="ml-2 font-normal text-muted-foreground">{pending ? "Saving…" : "Click a photo to use it"}</span>
          </p>
          <div className="flex items-center gap-2">
            {leadImageId ? (
              <button
                type="button"
                disabled={pending}
                onClick={() => choose(leadImageId, "product")}
                className="rounded-md border px-2 py-1 text-xs font-medium hover:bg-muted disabled:opacity-50"
              >
                Show this colour first
              </button>
            ) : null}
            <button type="button" onClick={() => dialog.current?.close()} aria-label="Close" className="rounded-md p-1 hover:bg-muted">
              <XIcon className="size-4" />
            </button>
          </div>
        </div>
        <ul className="grid grid-cols-4 gap-2 p-4 sm:grid-cols-6">
          {choices.map((img) => (
            <li key={img.id}>
              <button
                type="button"
                disabled={pending}
                onClick={() => choose(img.id)}
                className={cn(
                  "block w-full overflow-hidden rounded-md border-2",
                  img.id === display.id ? "border-primary" : "border-transparent hover:border-muted-foreground/50",
                )}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={img.url} alt={img.alt} width={96} height={120} loading="lazy" className="aspect-[4/5] w-full object-cover" />
                {img.label ? <span className="block truncate px-1 py-0.5 text-[10px] text-muted-foreground">{img.label}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      </dialog>
      {result ? <ResultMessage result={result} /> : null}
    </>
  );
}
