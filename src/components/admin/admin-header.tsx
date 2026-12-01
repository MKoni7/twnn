import Link from "next/link";
import { ExternalLink, LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AdminNav } from "./admin-nav";

export function AdminHeader({ email, logout }: { email: string; logout: () => Promise<void> }) {
  return (
    <header className="border-b bg-background">
      <div className="mx-auto w-full max-w-6xl px-4">
        <div className="flex min-h-14 items-center gap-3 py-2">
          <Link href="/admin" className="flex items-baseline gap-2 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
            <span className="text-lg font-semibold tracking-tight">twnn</span>
            <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">Admin</span>
          </Link>
          <div className="ml-auto flex min-w-0 items-center gap-2">
            <Link
              href="/"
              target="_blank"
              rel="noopener"
              className="hidden min-h-9 items-center gap-1.5 rounded-md px-2.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:flex"
            >
              <ExternalLink aria-hidden className="size-4" />
              View site
            </Link>
            {/* Shown on phones too (truncated), so the admin can always see which account is signed in. */}
            <span className="block max-w-32 min-w-0 truncate text-sm text-muted-foreground sm:max-w-56" title={email}>
              {email}
            </span>
            <form action={logout}>
              <Button type="submit" variant="outline" size="sm">
                <LogOut aria-hidden className="size-4" />
                Sign out
              </Button>
            </form>
          </div>
        </div>
        <AdminNav />
      </div>
    </header>
  );
}
