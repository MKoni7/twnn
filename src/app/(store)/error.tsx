"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function StoreError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = typeof error === "object" && error !== null ? (error as { digest?: string }).digest : undefined;
  return (
    <section className="max-w-xl py-12" role="alert">
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Something went wrong</h1>
      <p className="mt-4 text-muted-foreground">We couldn&apos;t load this page. Please try again; if it keeps happening, come back a little later.</p>
      {digest ? <p className="mt-2 text-xs text-muted-foreground">Reference: {digest}</p> : null}
      <div className="mt-8 flex flex-wrap items-center gap-4">
        <Button type="button" size="lg" className="h-11 px-6 text-base" onClick={() => retry()}>
          Try again
        </Button>
        <Link href="/" className="text-sm underline underline-offset-4">
          Back to home
        </Link>
      </div>
    </section>
  );
}
