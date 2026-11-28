"use client";

import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/contracts/results";
import { cn } from "@/lib/utils";

/**
 * Trash-can button for admin lists. The first click arms it (it turns red); a second click within 3 s runs the bound
 * delete action and refreshes the page. No dialog. The row it sits in (closest <li> or <tr>) disappears at once and
 * comes back with the error if the delete fails.
 */
export function TrashButton({ action, label }: { action: () => Promise<ActionResult<unknown>>; label: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [armed, setArmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const disarm = () => {
    if (timer.current) clearTimeout(timer.current);
    setArmed(false);
  };

  return (
    <span className="relative inline-flex">
      <Button
        ref={button}
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label={armed ? `Click again to confirm: ${label}` : label}
        title={error ?? (armed ? "Click again to delete" : label)}
        disabled={pending}
        onBlur={disarm}
        className={cn(
          "text-muted-foreground hover:bg-destructive/10 hover:text-destructive",
          armed && "bg-destructive text-white hover:bg-destructive/90 hover:text-white",
        )}
        onClick={() => {
          if (!armed) {
            setError(null);
            setArmed(true);
            timer.current = setTimeout(() => setArmed(false), 3000);
            return;
          }
          disarm();
          const row = button.current?.closest<HTMLElement>("li, tr") ?? null;
          if (row) row.style.display = "none";
          start(async () => {
            const res = await action().catch(() => null);
            if (!res || !res.ok) {
              if (row) row.style.display = "";
              setError(res ? res.error.message : "Could not delete. Check your connection and try again.");
            }
            router.refresh();
          });
        }}
      >
        <Trash2 className={pending ? "animate-pulse" : undefined} aria-hidden />
      </Button>
      {error ? (
        <span role="alert" className="absolute top-full right-0 z-10 mt-1 w-56 rounded-md border border-destructive/40 bg-background p-2 text-xs text-destructive shadow-sm">
          {error}
        </span>
      ) : null}
    </span>
  );
}
