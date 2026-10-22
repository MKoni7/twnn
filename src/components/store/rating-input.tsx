"use client";

import { useId } from "react";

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
          return (
            <div key={n}>
              <input id={id} type="radio" name={name} value={n} checked={value === n} onChange={() => onChange(n)} className="peer sr-only" />
              <label
                htmlFor={id}
                className="flex size-10 cursor-pointer items-center justify-center rounded-lg border border-input bg-background text-sm transition-colors hover:border-foreground/50 peer-checked:border-foreground peer-checked:bg-foreground peer-checked:text-background peer-focus-visible:ring-3 peer-focus-visible:ring-ring/60"
              >
                <span aria-hidden>{n}</span>
                <span className="sr-only">{n} out of 5</span>
              </label>
            </div>
          );
        })}
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </fieldset>
  );
}
