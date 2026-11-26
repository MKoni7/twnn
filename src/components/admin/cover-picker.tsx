"use client";

import { XIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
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
}: {
  productId: string;
  scope: "product" | "tier";
  current: PickerImage;
  choices: PickerImage[];
  title: string;
  setCover: SetCover;
  size?: "sm" | "md";
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult<unknown> | null>(null);

  function choose(imageId: string) {
    if (imageId === current.id) return dialog.current?.close();
    start(async () => {
      const res = await setCover({ productId, imageId, scope });
      setResult(res.ok ? null : res);
      if (res.ok) dialog.current?.close();
      router.refresh();
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        title={`${title}: click to change`}
        aria-label={`${title}: change photo`}
        className="group relative shrink-0 overflow-hidden rounded-md border hover:ring-2 hover:ring-ring/50 focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={current.url} alt={current.alt} width={64} height={80} className={cn("object-cover", size === "sm" ? "h-12 w-10" : "h-20 w-16")} />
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
          <button type="button" onClick={() => dialog.current?.close()} aria-label="Close" className="rounded-md p-1 hover:bg-muted">
            <XIcon className="size-4" />
          </button>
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
                  img.id === current.id ? "border-primary" : "border-transparent hover:border-muted-foreground/50",
                )}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={img.url} alt={img.alt} width={96} height={120} loading="lazy" className="aspect-[4/5] w-full object-cover" />
                {img.label ? <span className="block truncate px-1 py-0.5 text-[10px] text-muted-foreground">{img.label}</span> : null}
              </button>
            </li>
          ))}
        </ul>
        {result ? (
          <div className="px-4 pb-4">
            <ResultMessage result={result} />
          </div>
        ) : null}
      </dialog>
    </>
  );
}
