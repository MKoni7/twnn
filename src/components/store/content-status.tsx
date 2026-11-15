import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Centred status page body for 404 and error pages: the EmptyState look (icon in a soft circle) with a real <h1>.
 * No hooks, so it works in both server not-found pages and client error boundaries.
 */
export function ContentStatus({
  icon: Icon,
  eyebrow,
  title,
  children,
  actions,
  role,
  className,
}: {
  icon: LucideIcon;
  eyebrow?: string;
  title: ReactNode;
  children?: ReactNode;
  actions: ReactNode;
  role?: "alert";
  className?: string;
}) {
  return (
    <section role={role} className={cn("mx-auto flex max-w-xl flex-col items-center py-12 text-center sm:py-20", className)}>
      <span className="inline-flex size-14 items-center justify-center rounded-full bg-accent text-accent-foreground">
        <Icon aria-hidden className="size-6" />
      </span>
      {eyebrow ? <p className="mt-6 font-mono text-xs font-semibold tracking-wide text-muted-foreground">{eyebrow}</p> : null}
      <h1 className={cn("text-3xl font-semibold tracking-tight text-balance sm:text-4xl", eyebrow ? "mt-2" : "mt-6")}>{title}</h1>
      {children ? <div className="mt-4 max-w-md text-pretty text-muted-foreground">{children}</div> : null}
      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">{actions}</div>
    </section>
  );
}
