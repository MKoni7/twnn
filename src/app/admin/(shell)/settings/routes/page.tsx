import type { Metadata } from "next";
import { Suspense } from "react";
import { ActionForm } from "@/components/admin/action-form";
import { CheckField, InternalBadge, SelectField, TextField } from "@/components/admin/fields";
import { SettingsNav } from "@/components/admin/settings-nav";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { listShippingRoutes } from "@/server/services/settings-admin";
import { saveRouteAction } from "../actions";

export const metadata: Metadata = { title: "Shipping routes", robots: { index: false, follow: false } };

const CLASSES = [
  { value: "standard_air", label: "Standard air (customer estimates)" },
  { value: "priority", label: "Priority (quoted manually)" },
  { value: "economy", label: "Economy (hauls only)" },
];

type Route = Awaited<ReturnType<typeof listShippingRoutes>>[number];

function RouteForm({ route }: { route?: Route }) {
  return (
    <ActionForm action={saveRouteAction} submitLabel={route ? "Save" : "Add route"} success="Route saved.">
      {route ? <input type="hidden" name="id" value={route.id} /> : null}
      <div className="grid gap-3 sm:grid-cols-4">
        <TextField label="Name" name="name" defaultValue={route?.name ?? ""} required maxLength={120} />
        <SelectField label="Class" name="routeClass" defaultValue={route?.routeClass ?? "standard_air"} options={CLASSES} />
        <TextField label="Notes" name="notes" defaultValue={route?.notes ?? ""} />
        <div className="flex items-end">
          <CheckField label="Active" name="active" defaultChecked={route?.active ?? true} />
        </div>
      </div>
    </ActionForm>
  );
}

async function Routes() {
  await requireAdminPage();
  const routes = await listShippingRoutes();
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <h1 className="text-2xl font-semibold">Shipping routes</h1>
        <InternalBadge />
      </div>
      <SettingsNav />
      <ul className="space-y-3">
        {routes.map((r) => (
          <li key={r.id} className="rounded-xl border p-3">
            <RouteForm route={r} />
          </li>
        ))}
      </ul>
      <details className="rounded-xl border p-3">
        <summary className="cursor-pointer text-sm font-semibold">Add route</summary>
        <div className="mt-3">
          <RouteForm />
        </div>
      </details>
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <Routes />
    </Suspense>
  );
}
