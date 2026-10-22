import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/admin/action-form";
import { cad } from "@/components/admin/format";
import { InternalBadge, StatusChip } from "@/components/admin/fields";
import { SettingsNav } from "@/components/admin/settings-nav";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { previewRepricing } from "@/server/services/settings-admin";
import { applyRepricingAction } from "../actions";

export const metadata: Metadata = { title: "Repricing", robots: { index: false, follow: false } };

async function Repricing() {
  await requireAdminPage();
  const preview = await previewRepricing();
  const affected = preview.changes.filter((c) => !c.overridden);
  const unaffected = preview.changes.filter((c) => c.overridden);
  const notCurrent = preview.pricedWithVersions.some((v) => v !== preview.latestVersionId);
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <h1 className="text-2xl font-semibold">Repricing</h1>
        <InternalBadge />
      </div>
      <SettingsNav />
      <p className="text-sm text-muted-foreground">
        Preview of the latest settings version ({preview.latestVersionId}) against the stored prices. {preview.totalTiers} tiers, {preview.unpricedTiers} without a primary source.
        Applying updates recommended and current prices (manual overrides are kept) and the standalone logistics estimates. Orders already placed are never changed.
      </p>

      <section className="space-y-2">
        <h2 className="text-base font-semibold">Prices that change ({affected.length})</h2>
        <div className="overflow-x-auto rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Product</TableHead>
                <TableHead>Tier</TableHead>
                <TableHead>Current (CAD)</TableHead>
                <TableHead>Recommended now (CAD)</TableHead>
                <TableHead>New price (CAD)</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {affected.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="py-6 text-center text-muted-foreground">
                    No recommended price changes.
                  </TableCell>
                </TableRow>
              ) : null}
              {affected.map((c) => (
                <TableRow key={c.tierId}>
                  <TableCell>
                    <Link href={`/admin/products/${c.productId}`} className="underline-offset-4 hover:underline">
                      {c.productName}
                    </Link>
                  </TableCell>
                  <TableCell>{c.tierName}</TableCell>
                  <TableCell>{cad(c.currentCents)}</TableCell>
                  <TableCell>{cad(c.oldRecommendedCents)}</TableCell>
                  <TableCell className="font-semibold">{cad(c.newRecommendedCents)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>

      {unaffected.length ? (
        <section className="space-y-2">
          <h2 className="text-base font-semibold">Manual overrides (price unaffected, {unaffected.length})</h2>
          <ul className="divide-y rounded-xl border text-sm">
            {unaffected.map((c) => (
              <li key={c.tierId} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <StatusChip value="inactive" label="Override" />
                {c.productName} / {c.tierName}: stays {cad(c.currentCents)} (recommended {cad(c.oldRecommendedCents)} to {cad(c.newRecommendedCents)})
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <ActionForm
        action={applyRepricingAction}
        submitLabel={notCurrent || preview.changes.length ? "Apply to prices" : "Apply (refresh pricing version)"}
        success="Repricing applied."
      >
        <input type="hidden" name="settingsVersionId" value={preview.latestVersionId} />
        <p className="text-sm text-muted-foreground">
          {notCurrent ? "Some tiers are priced with an older settings version; applying brings all of them to the latest. " : ""}
          Rejected if a newer settings version is saved after this preview.
        </p>
      </ActionForm>
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <Repricing />
    </Suspense>
  );
}
