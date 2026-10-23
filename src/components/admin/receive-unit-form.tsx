"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/contracts/results";
import { ResultMessage } from "./action-form";
import { CheckField, Field, SelectField, TextField } from "./fields";

type Receive = (prev: ActionResult<unknown> | null, fd: FormData) => Promise<ActionResult<unknown>>;

const MAX_BYTES = 4 * 1024 * 1024;
const MAX_PHOTOS = 6;

/**
 * Receiving form for one warehouse unit. Photos go to POST /api/uploads/warehouse-photo first (the server re-encodes
 * them into the private bucket and returns upload ids), then the receive action consumes the ids.
 */
export function ReceiveUnitForm({
  unitId,
  defaults,
  submitLabel = "Save receipt",
  receive,
}: {
  unitId: string;
  defaults: { weightG: number | null; qcStatus: "arrived" | "qc_issue" | "ready"; qcNotes: string | null; boxRemoved: boolean };
  submitLabel?: string;
  receive: Receive;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ActionResult<unknown> | null>(null);

  const fail = (message: string) => setResult({ ok: false, error: { code: "VALIDATION", message } });

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const files = data.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0);
    if (files.length > MAX_PHOTOS) return fail(`Attach at most ${MAX_PHOTOS} photos.`);
    if (files.some((f) => f.size > MAX_BYTES)) return fail("Each photo must be 4 MB or smaller.");
    setBusy(true);
    setResult(null);
    try {
      const ids: string[] = [];
      for (const file of files) {
        const up = new FormData();
        up.set("file", file);
        const res = await fetch("/api/uploads/warehouse-photo", { method: "POST", body: up });
        const json = (await res.json().catch(() => null)) as { uploadId?: string; error?: string } | null;
        if (!res.ok || !json?.uploadId) return fail(json?.error ?? "Photo upload failed.");
        ids.push(json.uploadId);
      }
      data.delete("photos");
      data.set("photoUploadIds", ids.join(","));
      const r = await receive(null, data);
      setResult(r);
      if (r.ok) {
        form.reset();
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3 rounded-lg border border-dashed p-3">
      <input type="hidden" name="warehouseItemId" value={unitId} />
      <div className="grid gap-3 sm:grid-cols-3">
        <TextField label="Weight (g)" name="weightG" type="number" min={1} max={50000} required defaultValue={defaults.weightG ?? ""} />
        <SelectField
          label="Condition"
          name="qcStatus"
          defaultValue={defaults.qcStatus}
          options={[
            { value: "ready", label: "OK, ready for consolidation" },
            { value: "arrived", label: "Arrived, not checked yet" },
            { value: "qc_issue", label: "Quality issue" },
          ]}
        />
        <TextField label="QC notes" name="qcNotes" defaultValue={defaults.qcNotes ?? ""} maxLength={2000} hint="Required for a quality issue." />
      </div>
      <CheckField label="Box removed" name="boxRemoved" defaultChecked={defaults.boxRemoved} />
      <Field label={`Photos (up to ${MAX_PHOTOS}, JPEG/PNG/WebP, 4 MB each)`}>
        <input type="file" name="photos" accept="image/jpeg,image/png,image/webp" multiple className="text-sm" />
      </Field>
      <ResultMessage result={result} success="Saved." />
      <Button type="submit" size="sm" disabled={busy}>
        {busy ? "Saving…" : submitLabel}
      </Button>
    </form>
  );
}
