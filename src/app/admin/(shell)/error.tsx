"use client";

import { RotateCw, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

// Most admin load failures are temporary (a dropped stream, a cold database connection), so the first one in a
// while is retried once without asking; the message only shows if that retry fails too. Module-level so a failed
// retry (which mounts this boundary again) does not loop.
const AUTO_RETRY_GAP_MS = 30_000;
let lastAutoRetry = 0;

/** Error screen inside the admin shell: the header stays, instead of Next's blank "This page couldn't load". */
export default function AdminError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = typeof error === "object" && error !== null ? (error as { digest?: string }).digest : undefined;
  const [retrying, setRetrying] = useState(() => Date.now() - lastAutoRetry > AUTO_RETRY_GAP_MS);

  useEffect(() => {
    if (!retrying) return;
    lastAutoRetry = Date.now();
    const t = setTimeout(() => {
      setRetrying(false);
      retry();
    }, 800);
    return () => clearTimeout(t);
  }, [retrying, retry]);

  if (retrying) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Loading again…
      </p>
    );
  }

  return (
    <div role="alert" className="mx-auto max-w-md space-y-3 rounded-xl border p-6 text-center">
      <TriangleAlert aria-hidden className="mx-auto size-6 text-muted-foreground" />
      <h2 className="font-medium">This page didn&apos;t load</h2>
      <p className="text-sm text-muted-foreground">Usually a short connection problem. Your work is saved; try again.</p>
      <div className="flex justify-center gap-2">
        <Button type="button" onClick={() => retry()}>
          <RotateCw aria-hidden />
          Try again
        </Button>
        <Button type="button" variant="outline" onClick={() => window.location.reload()}>
          Reload the page
        </Button>
      </div>
      {digest ? <p className="font-mono text-xs text-muted-foreground">Reference: {digest}</p> : null}
    </div>
  );
}
