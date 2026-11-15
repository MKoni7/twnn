"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { MenuIcon, XIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { cn } from "@/lib/utils";
import { isCurrent } from "./nav-current";

const iconClass = "col-start-1 row-start-1 size-5 transition-[opacity,rotate] duration-(--motion-base) ease-(--ease-out)";

/** Mobile navigation panel (md:hidden). Closes on route change and on Escape; plain links, no focus trap needed. */
export function MobileMenu({ items }: { items: readonly { href: string; label: string }[] }) {
  const pathname = usePathname();
  const [openFor, setOpenFor] = useState<string | null>(null);
  const open = openFor === pathname;
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenFor(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="md:hidden">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpenFor(open ? null : pathname)}
        className="press inline-flex size-11 items-center justify-center rounded-md outline-none hover:text-brand focus-visible:ring-3 focus-visible:ring-ring/60"
      >
        {/* Both icons stay mounted and crossfade/rotate. */}
        <span aria-hidden className="grid">
          <MenuIcon className={cn(iconClass, open ? "-rotate-90 opacity-0" : "rotate-0 opacity-100")} />
          <XIcon className={cn(iconClass, open ? "rotate-0 opacity-100" : "rotate-90 opacity-0")} />
        </span>
        <span className="sr-only">{open ? "Close menu" : "Open menu"}</span>
      </button>
      {/* `hidden` still drives visibility; @starting-style + allow-discrete let it fade/slide in and out where supported
          (other browsers snap). Exit is shorter than enter. Capped to the viewport below the sticky header. */}
      <nav
        id={panelId}
        aria-label="Main"
        hidden={!open}
        className="absolute inset-x-0 top-full z-40 max-h-[calc(100dvh-4rem)] overflow-y-auto overscroll-contain border-b border-border bg-background px-4 pb-4 pt-1 shadow-sm transition-[opacity,translate,display] transition-discrete duration-(--motion-base) ease-(--ease-out) starting:-translate-y-2 starting:opacity-0 [&[hidden]]:-translate-y-2 [&[hidden]]:opacity-0 [&[hidden]]:duration-(--motion-fast) [&[hidden]]:ease-(--ease-in)"
      >
        <ul className="divide-y divide-border">
          {items.map((item, i) => (
            <li
              key={item.href}
              className="transition-[opacity,translate] duration-(--motion-base) ease-(--ease-out) starting:-translate-y-1 starting:opacity-0"
              style={{ transitionDelay: `${Math.min(i, 7) * 30}ms` }}
            >
              <Link
                href={item.href}
                aria-current={isCurrent(pathname, item.href) ? "page" : undefined}
                className="flex min-h-12 items-center text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/60 aria-[current=page]:font-medium aria-[current=page]:underline aria-[current=page]:decoration-brand aria-[current=page]:decoration-2 aria-[current=page]:underline-offset-8"
              >
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
