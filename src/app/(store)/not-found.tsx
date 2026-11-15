import Link from "next/link";
import { SearchX } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { ContentStatus } from "@/components/store/content-status";
import { cn } from "@/lib/utils";

export default function NotFound() {
  return (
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
            Request an Item
          </Link>
          <Link href="/" className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "h-11 px-4 text-base")}>
            Back to home
          </Link>
        </>
      }
    >
      <p>The link may be old, or the item may no longer be listed.</p>
    </ContentStatus>
  );
}
