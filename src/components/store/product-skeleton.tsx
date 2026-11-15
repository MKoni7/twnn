import { Skeleton } from "./skeleton";

/** Loading placeholder for the product page: mirrors ProductPurchase's two columns (gallery, then purchase panel). */
export function ProductPageSkeleton() {
  return (
    <div>
      <p className="sr-only" role="status">
        Loading product
      </p>
      <div aria-hidden className="grid gap-8 lg:grid-cols-2 lg:gap-14">
        <Skeleton className="aspect-[4/5] w-full" />
        <div className="space-y-6">
          <div className="space-y-3">
            <div className="flex min-h-11 items-center">
              <Skeleton className="h-4 w-40 rounded-sm" />
            </div>
            <Skeleton className="h-9 w-4/5" />
            <Skeleton className="h-4 w-32 rounded-sm" />
          </div>
          <div className="space-y-2">
            <Skeleton className="h-9 w-24" />
            <Skeleton className="h-4 w-3/4 rounded-sm" />
          </div>
          <div className="space-y-2">
            <Skeleton className="h-4 w-14 rounded-sm" />
            <div className="flex flex-wrap gap-2">
              {Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} className="h-11 w-14 rounded-lg" />
              ))}
            </div>
          </div>
          <Skeleton className="h-11 w-full rounded-lg sm:w-48" />
          <Skeleton className="h-36 w-full rounded-lg" />
        </div>
      </div>
    </div>
  );
}
