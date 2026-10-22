"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/contracts/results";
import { ResultMessage } from "./action-form";
import { Field, SelectField, TextField } from "./fields";

type Attach = (prev: ActionResult<unknown> | null, fd: FormData) => Promise<ActionResult<unknown>>;

const MAX_BYTES = 4 * 1024 * 1024;

/** Uploads to POST /api/uploads/public-image (server re-encodes), then attaches the returned upload id. */
export function ImageUploader({ productId, tiers, attach }: { productId: string; tiers: { id: string; name: string }[]; attach: Attach }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ActionResult<unknown> | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const file = data.get("file");
    if (!(file instanceof File) || file.size === 0) return setResult({ ok: false, error: { code: "VALIDATION", message: "Choose an image file." } });
    if (file.size > MAX_BYTES) return setResult({ ok: false, error: { code: "VALIDATION", message: "Image must be 4 MB or smaller." } });
    setBusy(true);
    setResult(null);
    try {
      const up = new FormData();
      up.set("file", file);
      const res = await fetch("/api/uploads/public-image", { method: "POST", body: up });
      const json = (await res.json().catch(() => null)) as { uploadId?: string; error?: string } | null;
      if (!res.ok || !json?.uploadId) {
        return setResult({ ok: false, error: { code: "VALIDATION", message: json?.error ?? "Upload failed." } });
      }
      const fd = new FormData();
      fd.set("productId", productId);
      fd.set("uploadId", json.uploadId);
      fd.set("alt", String(data.get("alt") ?? ""));
      fd.set("tierId", String(data.get("tierId") ?? ""));
      fd.set("colour", String(data.get("colour") ?? ""));
      const attached = await attach(null, fd);
      setResult(attached);
      if (attached.ok) {
        form.reset();
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3 rounded-lg border border-dashed p-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Image (JPEG, PNG or WebP, up to 4 MB)">
          <input type="file" name="file" accept="image/jpeg,image/png,image/webp" required className="text-sm" />
        </Field>
        <TextField label="Alt text" name="alt" required maxLength={200} hint="Describe what the photo shows." />
        <SelectField label="Applies to tier" name="tierId" options={[{ value: "", label: "All tiers" }, ...tiers.map((t) => ({ value: t.id, label: t.name }))]} />
        <TextField label="Colour (optional)" name="colour" maxLength={40} />
      </div>
      <ResultMessage result={result} success="Image added." />
      <Button type="submit" size="sm" disabled={busy}>
        {busy ? "Uploading…" : "Upload and attach"}
      </Button>
    </form>
  );
}
