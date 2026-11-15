import Link from "next/link";
import { XIcon } from "lucide-react";
import type { ShopChip } from "./shop-chips";

/** Applied filters as plain links: each removes one parameter; "Clear all" goes back to the route's base path. */
export function ShopActiveFilters({ chips, clearHref }: { chips: ShopChip[]; clearHref: string }) {
  if (chips.length === 0) return null;
  return (
    <ul aria-label="Active filters" className="mb-4 flex flex-wrap items-center gap-x-1.5">
      {chips.map((chip) => (
        <li key={chip.key} className="animate-fade-in">
          <Link href={chip.href} className="group/chip inline-flex min-h-11 items-center rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/60">
            <span className="press inline-flex h-8 max-w-64 items-center gap-1.5 rounded-full border border-border bg-background pl-3 pr-2 text-sm group-hover/chip:border-foreground/40 group-hover/chip:bg-muted">
              <span className="sr-only">Remove filter: </span>
              <span className="truncate">{chip.label}</span>
              <XIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground group-hover/chip:text-foreground" />
            </span>
          </Link>
        </li>
      ))}
      <li className="animate-fade-in">
        <Link
          href={clearHref}
          className="inline-flex min-h-11 items-center rounded-sm px-1.5 text-sm text-muted-foreground underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/60"
        >
          Clear all
        </Link>
      </li>
    </ul>
  );
}
