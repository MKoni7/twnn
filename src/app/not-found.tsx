import Link from "next/link";
import { SearchX } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { ContentStatus } from "@/components/store/content-status";
import { StoreShell } from "@/components/store/store-shell";
import { cn } from "@/lib/utils";

// Root 404 for URLs outside any route group (store and order groups have their own).
export default function NotFound() {
  return (
    <StoreShell>
      <ContentStatus
        icon={SearchX}
        eyebrow="404"
        title={<>We couldn&apos;t find that page</>}
        actions={
          <>
            <Link href="/shop" className={cn(buttonVariants({ size: "lg" }), "press h-11 px-6 text-base")}>
              Browse the shop
            </Link>
            <Link href="/request-item" className={cn(buttonVariants({ variant: "outline", size: "lg" }), "press h-11 px-6 text-base")}>
              Request an item
            </Link>
            <Link href="/" className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "h-11 px-4 text-base")}>
              Back to home
            </Link>
          </>
        }
      >
        <p>The link may be out of date, or the page may have moved.</p>
      </ContentStatus>
    </StoreShell>
  );
}
