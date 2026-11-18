"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/contracts/results";
import { Field } from "../fields";
import { fitForUpload } from "./fit-for-upload";

type Revalidate = (input: unknown) => Promise<ActionResult<{ changed: number }>>;

/** Uploads images one request at a time (shrunk below 4 MB when larger) so rows can reference them by file name, then re-checks the rows. */
export function ImageBulkUpload({ batchId, revalidate, existing }: { batchId: string; revalidate: Revalidate; existing: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [failures, setFailures] = useState<string[]>([]);
  const [message, setMessage] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = e.currentTarget.elements.namedItem("files") as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    if (files.length === 0) return setMessage("Choose one or more images.");
    setBusy(true);
    setFailures([]);
    setMessage(null);
    const failed: string[] = [];
    let ok = 0;
    for (const [i, file] of files.entries()) {
      setProgress({ done: i, total: files.length });
      const fitted = await fitForUpload(file);
      if (!fitted) {
        failed.push(`${file.name}: could not be read or made smaller than 4 MB`);
        continue;
      }
      const body = new FormData();
      body.set("batchId", batchId);
      body.set("file", fitted === file ? file : new File([fitted], file.name, { type: fitted.type }));
      try {
        const res = await fetch("/api/imports/images", { method: "POST", body });
        if (res.ok) ok++;
        else failed.push(`${file.name}: ${((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "upload failed"}`);
      } catch {
        failed.push(`${file.name}: network error`);
      }
    }
    setProgress({ done: files.length, total: files.length });
    setFailures(failed);
    const result = await revalidate({ batchId });
    setMessage(`${ok} of ${files.length} image(s) uploaded.${result.ok ? ` ${result.data.changed} row(s) re-checked.` : ""}`);
    setBusy(false);
    input.value = "";
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Upload the image files your sheet names in <code>image_refs</code> (JPEG, PNG or WebP; large photos are made smaller automatically). Matching ignores upper/lower case. {existing} uploaded so far.
      </p>
      <Field label="Images">
        <input type="file" name="files" multiple accept="image/jpeg,image/png,image/webp" className="text-sm" />
      </Field>
      {progress && busy ? (
        <p role="status" className="text-sm">
          Uploading {progress.done + 1} of {progress.total}…
        </p>
      ) : null}
      {message ? <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">{message}</p> : null}
      {failures.length ? (
        <ul role="alert" className="list-disc rounded-lg border border-destructive/40 bg-destructive/5 p-3 pl-7 text-sm text-destructive">
          {failures.slice(0, 20).map((f) => (
            <li key={f}>{f}</li>
          ))}
          {failures.length > 20 ? <li>and {failures.length - 20} more</li> : null}
        </ul>
      ) : null}
      <Button type="submit" size="sm" variant="outline" disabled={busy}>
        {busy ? "Uploading…" : "Upload images"}
      </Button>
    </form>
  );
}
