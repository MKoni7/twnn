import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/**
 * One fact from a form page's intro copy, shown with an icon. Use inside a `<ul className="stagger ...">`.
 * Only restate what the page already says: no new promises.
 */
export function IntroFact({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <li className="animate-enter flex items-start gap-3 rounded-lg border border-border bg-card p-3">
      <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground">
        <Icon aria-hidden className="size-4" />
      </span>
      <span className="pt-1.5 text-muted-foreground">{children}</span>
    </li>
  );
}
