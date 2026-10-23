"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "../fields";

const MAX_BYTES = 10 * 1024 * 1024;

type UploadResponse = {
  batchId?: string;
  rowCount?: number;
  counts?: { valid: number; warning: number; error: number };
  unknownHeaders?: string[];
  duplicateHeaders?: string[];
  notes?: string[];
  error?: string;
};

/** Posts the file to POST /api/imports/file and opens the review screen. */
export function ImportUploadForm() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const file = new FormData(e.currentTarget).get("file");
    if (!(file instanceof File) || file.size === 0) return setError("Choose a .csv or .xlsx file.");
    if (file.size > MAX_BYTES) return setError("The file must be 10 MB or smaller.");
    setBusy(true);
    setError(null);
    try {
      const body = new FormData();
      body.set("file", file);
      const res = await fetch("/api/imports/file", { method: "POST", body });
      const json = (await res.json().catch(() => null)) as UploadResponse | null;
      if (!res.ok || !json?.batchId) return setError(json?.error ?? "Upload failed.");
      router.push(`/admin/imports/${json.batchId}`);
    } catch {
      setError("Upload failed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3 rounded-lg border border-dashed p-4">
      <Field label="Catalogue file (.csv or .xlsx, up to 10 MB and 5,000 rows)">
        <input type="file" name="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required className="text-sm" />
      </Field>
      {error ? (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <Button type="submit" size="sm" disabled={busy}>
        {busy ? "Uploading and checking…" : "Upload and review"}
      </Button>
    </form>
  );
}
