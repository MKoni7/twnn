import Link from "next/link";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const baseClass =
  "press inline-flex h-11 items-center justify-center rounded-lg border text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/60";
const stepClass = cn(baseClass, "min-w-28 gap-1 border-border px-4 hover:border-foreground/40 hover:bg-muted");

/** Page numbers to show: first, last and the current page with one neighbour each side; null marks a gap. */
function pageWindow(page: number, pages: number): (number | null)[] {
  const keep = new Set([1, pages, page - 1, page, page + 1].filter((p) => p >= 1 && p <= pages));
  const sorted = [...keep].sort((a, b) => a - b);
  const out: (number | null)[] = [];
  sorted.forEach((p, i) => {
    const prev = sorted[i - 1];
    if (prev !== undefined && p - prev > 1) out.push(p - prev === 2 ? prev + 1 : null);
    out.push(p);
  });
  return out;
}

export function Pagination({
  page,
  pageSize,
  total,
  hrefFor,
}: {
  page: number;
  pageSize: number;
  total: number;
  hrefFor: (page: number) => string;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <nav aria-label="Pagination" className="mt-12 flex items-center justify-between gap-4">
      {page > 1 ? (
        <Link href={hrefFor(page - 1)} rel="prev" className={stepClass}>
          <ChevronLeftIcon aria-hidden className="-ml-1 size-4" />
          Previous
        </Link>
      ) : (
        <span aria-hidden className="min-w-28" />
      )}
      <p className="text-sm text-muted-foreground sm:sr-only" aria-live="polite">
        Page {page} of {pages}
      </p>
      <ul className="hidden items-center gap-1.5 sm:flex">
        {pageWindow(page, pages).map((p, i) =>
          p === null ? (
            <li key={`gap-${i}`} aria-hidden className="px-1 text-sm text-muted-foreground">
              …
            </li>
          ) : (
            <li key={p}>
              <Link
                href={hrefFor(p)}
                aria-label={`Page ${p}`}
                aria-current={p === page ? "page" : undefined}
                className={cn(
                  baseClass,
                  "min-w-11 px-3 tabular-nums",
                  p === page
                    ? "border-foreground bg-foreground font-medium text-background"
                    : "border-transparent hover:border-border hover:bg-muted",
                )}
              >
                {p}
              </Link>
            </li>
          ),
        )}
      </ul>
      {page < pages ? (
        <Link href={hrefFor(page + 1)} rel="next" className={stepClass}>
          Next
          <ChevronRightIcon aria-hidden className="-mr-1 size-4" />
        </Link>
      ) : (
        <span aria-hidden className="min-w-28" />
      )}
    </nav>
  );
}
