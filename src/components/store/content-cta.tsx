import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Closing call to action for the home and How it works pages: inverted panel pointing to Request an Item.
 * The copy only restates the existing request-an-item promise. Contrast: background on foreground is about 17:1.
 */
export function ContentCta({ className, secondary }: { className?: string; secondary?: { href: string; label: string } }) {
  return (
    <section
      aria-labelledby="closing-cta-heading"
      className={cn("reveal rounded-xl bg-foreground px-6 py-10 text-background sm:px-10 sm:py-14", className)}
    >
      <div className="max-w-2xl">
        <h2 id="closing-cta-heading" className="text-2xl font-semibold tracking-tight text-balance sm:text-3xl">
          Can&apos;t find what you&apos;re looking for?
        </h2>
        <p className="mt-3 text-pretty text-background/75 sm:text-lg">
          Tell us what you are after and we will look for it and send you a quote. Nothing is charged until you accept it.
        </p>
      </div>
      <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
        <Link
          href="/request-item"
          className={cn(
            buttonVariants({ size: "lg" }),
            "group press h-11 bg-background px-6 text-base text-foreground hover:bg-background/90 focus-visible:ring-ring",
          )}
        >
          Request an Item
          <ArrowRight
            aria-hidden
            className="transition-transform duration-(--motion-base) ease-out-soft group-hover:translate-x-0.5 group-focus-visible:translate-x-0.5"
          />
        </Link>
        {secondary ? (
          <Link
            href={secondary.href}
            className="inline-flex min-h-11 items-center rounded-md px-1 text-base font-medium underline underline-offset-4 outline-none hover:text-background/80 focus-visible:ring-3 focus-visible:ring-ring"
          >
            {secondary.label}
          </Link>
        ) : null}
      </div>
    </section>
  );
}
