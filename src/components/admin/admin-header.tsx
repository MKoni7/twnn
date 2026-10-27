import Link from "next/link";
import { Button } from "@/components/ui/button";

/** Only screens that exist are listed; add entries as screens ship. */
const NAV: { href: string; label: string }[] = [
  { href: "/admin", label: "Dashboard" },
  { href: "/admin/products", label: "Products" },
  { href: "/admin/imports", label: "Imports" },
  { href: "/admin/orders", label: "Orders" },
  { href: "/admin/custom-requests", label: "Custom Requests" },
  { href: "/admin/customers", label: "Customers" },
  { href: "/admin/batches", label: "Purchasing Batches" },
  { href: "/admin/warehouse", label: "Warehouse" },
  { href: "/admin/hauls", label: "Hauls" },
  { href: "/admin/suppliers", label: "Suppliers" },
  { href: "/admin/reviews", label: "Reviews" },
  { href: "/admin/analytics", label: "Analytics" },
  { href: "/admin/settings", label: "Settings" },
];

export function AdminHeader({ email, logout }: { email: string; logout: () => Promise<void> }) {
  return (
    <header className="border-b">
      <div className="mx-auto flex w-full max-w-6xl items-center gap-6 px-4 py-3">
        <nav aria-label="Admin" className="flex flex-1 flex-wrap items-center gap-x-4 gap-y-1 text-sm font-medium">
          {NAV.map((item) => (
            <Link key={item.href} href={item.href} className="hover:underline">
              {item.label}
            </Link>
          ))}
        </nav>
        <span className="text-sm text-muted-foreground">{email}</span>
        <form action={logout}>
          <Button type="submit" variant="outline" size="sm">
            Sign out
          </Button>
        </form>
      </div>
    </header>
  );
}
