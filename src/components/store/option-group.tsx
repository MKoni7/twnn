"use client";

import { useId } from "react";
import { cn } from "@/lib/utils";

export type Option = { value: string; label: string; note?: string; disabled?: boolean; description?: string | null };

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
  layout?: "chips" | "cards";
  required?: boolean;
}) {
  const name = useId();
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">
        {legend}
        {required ? <span className="sr-only"> (required)</span> : null}
      </legend>
      <div className={cn(layout === "chips" ? "flex flex-wrap gap-2" : "grid gap-2")}>
        {options.map((o) => {
          const id = `${name}-${o.value}`;
          return (
            <div key={o.value}>
              <input
                id={id}
                type="radio"
                name={name}
                value={o.value}
                checked={value === o.value}
                disabled={o.disabled}
                onChange={() => onChange(o.value)}
                className="peer sr-only"
              />
              <label
                htmlFor={id}
                className={cn(
                  "flex min-h-10 cursor-pointer flex-col justify-center rounded-lg border border-input bg-background px-3 py-1.5 text-sm transition-colors",
                  "hover:border-foreground/50 peer-checked:border-foreground peer-checked:ring-1 peer-checked:ring-foreground",
                  "peer-focus-visible:ring-3 peer-focus-visible:ring-ring/60",
                  "peer-disabled:cursor-not-allowed peer-disabled:text-muted-foreground peer-disabled:opacity-60",
                )}
              >
                <span>
                  {o.label}
                  {o.note ? <span className="ml-1.5 text-xs text-muted-foreground no-underline">{o.note}</span> : null}
                </span>
                {o.description ? <span className="mt-0.5 text-xs text-muted-foreground">{o.description}</span> : null}
              </label>
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}
