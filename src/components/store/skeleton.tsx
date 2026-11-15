import { cn } from "@/lib/utils";

/** Loading placeholder block (muted with a soft shimmer; static under reduced motion). Hidden from assistive tech. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("skeleton rounded-md", className)} />;
}

/**
 * Placeholder for a ProductGrid (product-card.tsx): same columns, gaps, 4:5 image and text line heights, so the
 * real grid replaces it without layout shift. Pass spacing (e.g. "mt-8") through className.
 */
export function ProductGridSkeleton({ count = 8, className }: { count?: number; className?: string }) {
  return (
    <div aria-hidden className={cn("grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-4", className)}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex flex-col gap-3">
          <Skeleton className="aspect-[4/5]" />
          <div className="space-y-1">
            {/* Each row keeps the real text's line height: title (text-sm snug), meta (text-xs), price (text-sm). */}
            <div className="flex items-center text-sm leading-snug">
              <span className="invisible w-0">&nbsp;</span>
              <Skeleton className="h-[0.9em] w-3/4 rounded-sm" />
            </div>
            <div className="flex items-center text-xs">
              <span className="invisible w-0">&nbsp;</span>
              <Skeleton className="h-[0.9em] w-1/2 rounded-sm" />
            </div>
            <div className="flex items-center text-sm">
              <span className="invisible w-0">&nbsp;</span>
              <Skeleton className="h-[0.9em] w-1/3 rounded-sm" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
