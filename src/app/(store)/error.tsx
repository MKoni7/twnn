"use client";

import Link from "next/link";
import { RotateCw, TriangleAlert } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { ContentStatus } from "@/components/store/content-status";
import { cn } from "@/lib/utils";

export default function StoreError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = typeof error === "object" && error !== null ? (error as { digest?: string }).digest : undefined;
  return (
    <ContentStatus
      role="alert"
      icon={TriangleAlert}
      title="Something went wrong"
      actions={
        <>
          <Button type="button" size="lg" className="press h-11 px-6 text-base" onClick={() => retry()}>
            <RotateCw aria-hidden />
            Try again
          </Button>
          <Link href="/" className={cn(buttonVariants({ variant: "outline", size: "lg" }), "press h-11 px-6 text-base")}>
            Back to home
          </Link>
        </>
      }
    >
      <p>We couldn&apos;t load this page. Please try again; if it keeps happening, come back a little later.</p>
      {digest ? <p className="mt-2 font-mono text-xs">Reference: {digest}</p> : null}
    </ContentStatus>
  );
}
