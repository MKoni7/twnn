import Link from "next/link";

const LINKS = [
  { href: "/admin/settings", label: "Pricing and shipping" },
  { href: "/admin/settings/repricing", label: "Repricing" },
  { href: "/admin/settings/categories", label: "Categories" },
  { href: "/admin/settings/routes", label: "Shipping routes" },
];

export function SettingsNav() {
  return (
    <nav aria-label="Settings" className="flex flex-wrap gap-2 border-b pb-2 text-sm">
      {LINKS.map((l) => (
        <Link key={l.href} href={l.href} className="rounded-md px-2 py-1 hover:bg-muted">
          {l.label}
        </Link>
      ))}
    </nav>
  );
}
