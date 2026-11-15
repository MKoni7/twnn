"use client";

import { Star } from "lucide-react";
import { useId } from "react";
import { cn } from "@/lib/utils";

/** 1 to 5 rating as a native radio group (arrow keys work, visible focus). */
export function RatingInput({ legend, value, onChange, error }: { legend: string; value: number; onChange: (n: number) => void; error?: string }) {
  const name = useId();
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-sm font-medium">
        {legend} <span className="sr-only">(required)</span>
      </legend>
      <div className="flex gap-1.5">
        {[1, 2, 3, 4, 5].map((n) => {
          const id = `${name}-${n}`;
          const filled = value >= n;
          return (
            <div key={n}>
              <input id={id} type="radio" name={name} value={n} checked={value === n} onChange={() => onChange(n)} className="peer sr-only" />
              <label
                htmlFor={id}
                className={cn(
                  "press group flex size-11 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-lg border bg-background text-xs transition-colors duration-(--motion-fast) ease-out-soft hover:border-foreground/50 peer-focus-visible:ring-3 peer-focus-visible:ring-ring/60",
                  filled ? "border-brand/60 text-foreground" : "border-input text-muted-foreground",
                  "peer-checked:border-brand",
                )}
              >
                {/* The star fills up to the chosen value; the chosen one pops once (re-keyed on each new selection). */}
                <Star
                  key={value === n ? `on-${n}` : "off"}
                  aria-hidden
                  className={cn("size-4 transition-colors duration-(--motion-fast) ease-out-soft", filled ? "fill-brand text-brand" : "fill-transparent group-hover:fill-brand/25 group-hover:text-brand", value === n && "animate-pop")}
                />
                <span aria-hidden className="leading-none tabular-nums">
                  {n}
                </span>
                <span className="sr-only">{n} out of 5</span>
              </label>
            </div>
          );
        })}
      </div>
      {error ? <p className="animate-enter text-sm text-destructive">{error}</p> : null}
    </fieldset>
  );
}
