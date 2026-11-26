"use client";

import { CheckIcon } from "lucide-react";
import { useId } from "react";
import type { PublicImage } from "@/contracts/public";
import { cn } from "@/lib/utils";
import { ProductImage } from "./product-image";

export type Option = { value: string; label: string; note?: string; disabled?: boolean; description?: string | null; image?: PublicImage | null };

/** Accessible single-choice group: native radios (arrow-key navigation, focus ring) styled as chips. */
export function OptionGroup({
  legend,
  options,
  value,
  onChange,
  layout = "chips",
  required = false,
}: {
  legend: string;
  options: Option[];
  value: string | null;
  onChange: (value: string) => void;
  /** "swatches": a photo above a short label per option (colourways, D-D38). */
  layout?: "chips" | "cards" | "swatches";
  required?: boolean;
}) {
  const name = useId();
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">
        {legend}
        {required ? <span className="sr-only"> (required)</span> : null}
        {layout === "swatches" && value !== null ? (
          <span className="ml-1.5 font-normal text-muted-foreground">{options.find((o) => o.value === value)?.label}</span>
        ) : null}
      </legend>
      <div className={cn(layout === "cards" ? "grid gap-2" : "flex flex-wrap gap-2")}>
        {options.map((o) => {
          const id = `${name}-${o.value}`;
          const selected = value === o.value;
          return (
            <div key={o.value}>
              <input
                id={id}
                type="radio"
                name={name}
                value={o.value}
                checked={selected}
                disabled={o.disabled}
                onChange={() => onChange(o.value)}
                className="peer sr-only"
              />
              <label
                htmlFor={id}
                className={cn(
                  "relative flex min-h-11 cursor-pointer flex-col justify-center rounded-lg border border-input bg-background px-3 py-1.5 text-sm",
                  "transition-[color,background-color,border-color,box-shadow,opacity,scale] duration-(--motion-fast) ease-out-soft",
                  "hover:border-foreground/50 peer-checked:border-foreground peer-checked:bg-accent/40 peer-checked:ring-1 peer-checked:ring-foreground",
                  "peer-focus-visible:ring-3 peer-focus-visible:ring-ring/60",
                  "peer-disabled:cursor-not-allowed peer-disabled:border-dashed peer-disabled:text-muted-foreground peer-disabled:opacity-60 peer-disabled:hover:border-input",
                  // Press feedback only on options that can be chosen.
                  !o.disabled && "press",
                  layout === "cards" && "py-2.5 pr-10",
                  layout === "swatches" && "w-14 justify-start gap-1 overflow-hidden p-0.5 text-center text-[10px] sm:w-16",
                )}
              >
                {layout === "swatches" ? <ProductImage image={o.image ?? null} sizes="64px" className="rounded-md" /> : null}
                {layout === "cards" && selected ? (
                  // Mounted on selection, so the pop plays once each time a card becomes selected.
                  <span aria-hidden className="absolute right-3 top-3 inline-flex size-5 items-center justify-center rounded-full bg-foreground text-background">
                    <CheckIcon className="animate-pop size-3.5" strokeWidth={2.5} />
                  </span>
                ) : null}
                <span className={cn(layout === "swatches" && "line-clamp-2 leading-tight")}>
                  {o.label}
                  {o.note && layout !== "swatches" ? <span className="ml-1.5 text-xs text-muted-foreground no-underline">{o.note}</span> : null}
                </span>
                {o.note && layout === "swatches" ? <span className="text-muted-foreground">{o.note}</span> : null}
                {o.description ? <span className="mt-0.5 text-xs text-muted-foreground">{o.description}</span> : null}
              </label>
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}
