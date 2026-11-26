"use client";

import { type ReactNode, useState } from "react";

/**
 * A <details> whose content mounts only after the first open. Used for the colour rows' Details: each closed tier
 * form used to run its live price preview on load, and 23 of them queued ahead of every other action on the page
 * (server actions from one page run one at a time), so a cover change waited 15-20 s.
 */
export function LazyDetails({ summary, className, children }: { summary: ReactNode; className?: string; children: ReactNode }) {
  const [opened, setOpened] = useState(false);
  return (
    <details className={className} onToggle={(e) => e.currentTarget.open && setOpened(true)}>
      <summary className="cursor-pointer text-xs text-muted-foreground">{summary}</summary>
      {opened ? children : null}
    </details>
  );
}
