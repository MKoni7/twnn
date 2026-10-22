import type { Metadata } from "next";
import { Suspense } from "react";
import { dateTime } from "@/components/admin/format";
import { SettingsForm } from "@/components/admin/settings-form";
import { SettingsNav } from "@/components/admin/settings-nav";
import { InternalBadge } from "@/components/admin/fields";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { getLatestSettings, getSettingsVersionWithDiff, listSettingsVersions } from "@/server/services/settings-admin";
import { saveSettingsAction } from "./actions";

export const metadata: Metadata = { title: "Settings", robots: { index: false, follow: false } };

const show = (v: unknown) => (v === undefined ? "(none)" : typeof v === "string" ? v : JSON.stringify(v));

async function SettingsPage() {
  await requireAdminPage();
  const [latest, versions] = await Promise.all([getLatestSettings(), listSettingsVersions(20)]);
  const diffs = await Promise.all(versions.slice(0, 10).map((v) => getSettingsVersionWithDiff(v.id)));
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <h1 className="text-2xl font-semibold">Settings</h1>
        <InternalBadge />
      </div>
      <SettingsNav />
      <p className="text-sm text-muted-foreground">
        Editing version {latest.id}. Saving creates a new version and does not change any price. Use <strong>Repricing</strong> to preview and apply it. Existing orders keep the settings they were priced with.
      </p>
      <SettingsForm settings={latest.data} action={saveSettingsAction} />

      <section className="space-y-2">
        <h2 className="text-base font-semibold">Version history</h2>
        <ul className="divide-y rounded-xl border text-sm">
          {versions.map((v, i) => {
            const diff = diffs[i];
            return (
              <li key={v.id} className="px-3 py-2">
                <details>
                  <summary className="cursor-pointer">
                    <span className="font-medium">Version {v.id}</span>
                    {v.id === latest.id ? " (current)" : ""} · {dateTime(v.createdAt)} · {v.createdByEmail ?? "system"} · {v.note ?? "no note"}
                  </summary>
                  {diff ? (
                    diff.changes === null ? (
                      <p className="mt-2 text-muted-foreground">Initial version (handoff defaults).</p>
                    ) : diff.changes.length === 0 ? (
                      <p className="mt-2 text-muted-foreground">No changes from the previous version.</p>
                    ) : (
                      <table className="mt-2 w-full text-xs">
                        <thead>
                          <tr className="text-left text-muted-foreground">
                            <th className="py-1 pr-3">Setting</th>
                            <th className="py-1 pr-3">Before</th>
                            <th className="py-1">After</th>
                          </tr>
                        </thead>
                        <tbody>
                          {diff.changes.map((c) => (
                            <tr key={c.path} className="border-t">
                              <td className="py-1 pr-3 font-mono">{c.path}</td>
                              <td className="py-1 pr-3">{show(c.before)}</td>
                              <td className="py-1">{show(c.after)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )
                  ) : null}
                </details>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <SettingsPage />
    </Suspense>
  );
}
