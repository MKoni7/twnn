import { BRAND_TEXT } from "@/components/store/content-tokens";
import { cn } from "@/lib/utils";

/**
 * Decorative hero card (lg and up): the request steps as nodes on a line that draws down once when the card first
 * renders, nodes appearing as it reaches them. Uses @starting-style transitions (Tailwind `starting:`), transform and
 * opacity only; where unsupported, or under reduced motion, the card is simply shown complete. It repeats the
 * "How it works" section further down, so it is hidden from assistive tech.
 */
export function HomeRequestFlow({ steps, className }: { steps: readonly string[]; className?: string }) {
  return (
    <div aria-hidden className={cn("rounded-xl border border-border bg-card p-6", className)}>
      <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">How a request moves</p>
      <div className="relative mt-5">
        {/* Runs between the first and last node centres (size-9 = 2.25rem), behind the nodes. */}
        <span className="absolute top-[1.125rem] bottom-[1.125rem] left-[calc(1.125rem-0.5px)] w-px origin-top bg-brand/50 transition-[scale] delay-200 duration-[760ms] ease-in-out-soft starting:scale-y-0" />
        {/* `stagger` sets --stagger-i on each node, which spaces the node delays along the line. */}
        <ol className="stagger relative space-y-6">
          {steps.map((title, i) => (
            <li
              key={title}
              className="flex items-center gap-4 transition-[opacity,translate] delay-[calc(200ms+var(--stagger-i)*220ms)] duration-(--motion-slow) ease-out-soft starting:translate-y-1.5 starting:opacity-0"
            >
              <span
                className={cn(
                  "inline-flex size-9 shrink-0 items-center justify-center rounded-full border bg-card font-mono text-xs font-semibold",
                  i === steps.length - 1 ? "border-brand" : "border-border",
                  BRAND_TEXT,
                )}
              >
                {String(i + 1).padStart(2, "0")}
              </span>
              <span className="font-medium tracking-tight">{title}</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
