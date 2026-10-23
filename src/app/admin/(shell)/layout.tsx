import { Suspense } from "react";
import { AdminHeader } from "@/components/admin/admin-header";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { logoutAction } from "../actions";

// Runtime session access must be inside Suspense (cacheComponents). Pages call requireAdmin themselves too:
// layouts do not re-run on client navigations, so this gate is not the only check.
async function Shell({ children }: { children: React.ReactNode }) {
  const admin = await requireAdminPage();
  return (
    <>
      <AdminHeader email={admin.email} logout={logoutAction} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">{children}</main>
    </>
  );
}

export default function AdminShellLayout({ children }: LayoutProps<"/admin">) {
  return (
    <Suspense fallback={<p className="p-8 text-sm text-muted-foreground">Loading…</p>}>
      <Shell>{children}</Shell>
    </Suspense>
  );
}
