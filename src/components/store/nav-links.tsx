"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { isCurrent } from "./nav-current";

export type NavItem = { href: string; label: string };

/** Desktop header links that mark the current section (aria-current plus an underline). */
export function NavLinks({ items, className }: { items: readonly NavItem[]; className: string }) {
  const pathname = usePathname();
  return items.map((item) => (
    <Link key={item.href} href={item.href} aria-current={isCurrent(pathname, item.href) ? "page" : undefined} className={className}>
      {item.label}
    </Link>
  ));
}
