import type { Metadata } from "next";
import { Suspense } from "react";
import { YupooReceiver } from "@/components/admin/imports/yupoo-receiver";
import { requireAdminPage } from "@/lib/auth/admin-page";
import { groupColourwaysAction, revalidateBatchAction } from "../actions";

export const metadata: Metadata = { title: "Import from Yupoo", robots: { index: false, follow: false } };

async function Receiver() {
  await requireAdminPage();
  return <YupooReceiver revalidate={revalidateBatchAction} group={groupColourwaysAction} />;
}

export default function YupooReceivePage() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Import from Yupoo</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Receiver />
      </Suspense>
    </div>
  );
}
