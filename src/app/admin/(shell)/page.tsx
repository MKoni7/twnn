import type { Metadata } from "next";
import { Suspense } from "react";
import { requireAdminPage } from "@/lib/auth/admin-page";

export const metadata: Metadata = { title: "Dashboard", robots: { index: false, follow: false } };

async function Dashboard() {
  const admin = await requireAdminPage();
  return (
    <>
      <h1 className="text-2xl font-semibold">Dashboard</h1>
      <p className="mt-2 text-muted-foreground">Signed in as {admin.email}</p>
    </>
  );
}

export default function AdminDashboardPage() {
  return (
    <Suspense fallback={null}>
      <Dashboard />
    </Suspense>
  );
}
