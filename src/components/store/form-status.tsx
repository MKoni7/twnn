import { Check, Loader2 } from "lucide-react";
import type { ReactNode, Ref } from "react";
import { cn } from "@/lib/utils";

/** Spinner shown inside a submit button only while its request is actually pending. Hidden from assistive tech. */
export function PendingSpinner({ className }: { className?: string }) {
  return <Loader2 aria-hidden className={cn("size-4 animate-spin", className)} />;
}

/**
 * Calm in-place confirmation after a successful submit: check icon in a soft circle (pops once), optional heading,
 * then the existing copy. Keeps the caller's `role="status"` focus target via `ref` + tabIndex.
 */
export function FormSuccess({ ref, title, children, className }: { ref?: Ref<HTMLDivElement>; title?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="status"
      className={cn("animate-enter rounded-lg border border-border bg-card p-5 outline-none focus-visible:ring-3 focus-visible:ring-ring/60 sm:p-6", className)}
    >
      <div className="flex items-start gap-4">
        <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground">
          <Check aria-hidden className="animate-pop size-5" />
        </span>
        <div className="min-w-0 space-y-2 pt-1.5">
          {title ? <h2 className="text-xl font-semibold tracking-tight">{title}</h2> : null}
          {children}
        </div>
      </div>
    </div>
  );
}
