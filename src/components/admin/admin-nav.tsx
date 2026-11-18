"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import {
  ChartColumn,
  ClipboardList,
  Factory,
  FileUp,
  LayoutDashboard,
  MessageSquarePlus,
  Package,
  Settings,
  ShoppingCart,
  Star,
  Truck,
  Users,
  Warehouse,
  type LucideIcon,
} from "lucide-react";
import { isCurrent } from "@/components/store/nav-current";

type Item = { href: string; label: string; icon: LucideIcon };
type Group = { label: string; items: Item[] };

/** Only screens that exist are listed; add entries as screens ship. Grouped by the job they serve. */
const GROUPS: Group[] = [
  {
    label: "Overview",
    items: [
      { href: "/admin", label: "Dashboard", icon: LayoutDashboard },
      { href: "/admin/analytics", label: "Analytics", icon: ChartColumn },
    ],
  },
  {
    label: "Catalogue",
    items: [
      { href: "/admin/products", label: "Products", icon: Package },
      { href: "/admin/imports", label: "Imports", icon: FileUp },
      { href: "/admin/suppliers", label: "Suppliers", icon: Factory },
      { href: "/admin/reviews", label: "Reviews", icon: Star },
    ],
  },
  {
    label: "Sales",
    items: [
      { href: "/admin/orders", label: "Orders", icon: ShoppingCart },
      { href: "/admin/custom-requests", label: "Custom requests", icon: MessageSquarePlus },
      { href: "/admin/customers", label: "Customers", icon: Users },
    ],
  },
  {
    label: "Fulfilment",
    items: [
      { href: "/admin/batches", label: "Purchasing", icon: ClipboardList },
      { href: "/admin/warehouse", label: "Warehouse", icon: Warehouse },
      { href: "/admin/hauls", label: "Hauls", icon: Truck },
    ],
  },
  {
    label: "System",
    items: [{ href: "/admin/settings", label: "Settings", icon: Settings }],
  },
];

/** The dashboard is the /admin root, so it only matches exactly; every other entry also covers its sub-pages. */
const active = (pathname: string | null, href: string) => (href === "/admin" ? pathname === href : isCurrent(pathname, href));

export function AdminNav() {
  const pathname = usePathname();
  const navRef = useRef<HTMLElement>(null);

  // On narrow screens the row scrolls sideways; bring the current page into view so it is never hidden off-screen.
  useEffect(() => {
    const nav = navRef.current;
    const current = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !current || nav.scrollWidth <= nav.clientWidth) return;
    nav.scrollLeft = Math.max(0, current.offsetLeft - (nav.clientWidth - current.offsetWidth) / 2);
  }, [pathname]);

  return (
    <nav
      ref={navRef}
      aria-label="Admin"
      className="relative -mx-4 overflow-x-auto px-4 [mask-image:linear-gradient(to_right,black_88%,transparent)] [scrollbar-width:none] lg:[mask-image:none]"
    >
      <ul className="flex w-max items-stretch gap-x-5 pb-2 lg:w-auto lg:flex-wrap lg:gap-y-1">
        {GROUPS.map((group) => (
          <li key={group.label} className="flex items-stretch">
            <span className="sr-only">{group.label}</span>
            <span aria-hidden className="hidden self-center px-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground xl:inline">
              {group.label}
            </span>
            <ul className="flex items-stretch gap-1">
              {group.items.map(({ href, label, icon: Icon }) => {
                const current = active(pathname, href);
                return (
                  <li key={href}>
                    <Link
                      href={href}
                      aria-current={current ? "page" : undefined}
                      className={
                        "flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-sm font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring " +
                        (current ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground")
                      }
                    >
                      <Icon aria-hidden className="size-4 shrink-0" />
                      {label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>
    </nav>
  );
}
