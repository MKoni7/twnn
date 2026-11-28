"use client";

import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/contracts/results";

/** Trash-can button for admin lists: asks first, runs the bound delete action, refreshes the page, shows an error inline. */
export function TrashButton({ action, label, confirmText }: { action: () => Promise<ActionResult<unknown>>; label: string; confirmText: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-2">
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label={label}
        title={label}
        disabled={pending}
        className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
        onClick={() => {
          if (!window.confirm(confirmText)) return;
          setError(null);
          start(async () => {
            const res = await action().catch(() => null);
            if (!res || !res.ok) setError(res ? res.error.message : "Could not delete. Check your connection and try again.");
            router.refresh();
          });
        }}
      >
        <Trash2 className={pending ? "animate-pulse" : undefined} aria-hidden />
      </Button>
      {error ? (
        <span role="alert" className="max-w-64 text-xs text-destructive">
          {error}
        </span>
      ) : null}
    </span>
  );
}
