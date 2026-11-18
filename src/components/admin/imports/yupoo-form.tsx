"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/contracts/results";
import { Field } from "../fields";
import { fitForUpload } from "./fit-for-upload";

// Yupoo album assist (D-D31). Per album: the link (title, yuan price and link are read from the public page)
// and the photos the admin saved from that album in their own browser. Creates one import row per album,
// uploads the photos under the names the server assigns, re-checks the rows, then opens the review screen.

const MAX_ALBUMS = 10;
const MAX_PHOTOS = 10;
const MAX_PICK_BYTES = 40 * 1024 * 1024;
const EXT = /\.(jpe?g|png|webp)$/i;

type Revalidate = (input: unknown) => Promise<ActionResult<{ changed: number }>>;
type Album = { key: number; url: string; files: File[] };
type CreateResponse = { batchId?: string; albums?: { fileNames: string[]; note: string | null }[]; error?: string };

let nextKey = 1;
const blank = (): Album => ({ key: nextKey++, url: "", files: [] });

export function YupooImportForm({ revalidate }: { revalidate: Revalidate }) {
  const router = useRouter();
  const [albums, setAlbums] = useState<Album[]>(() => [blank()]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const update = (key: number, patch: Partial<Album>) => setAlbums((list) => list.map((a) => (a.key === key ? { ...a, ...patch } : a)));

  function pickFiles(key: number, list: FileList | null) {
    const files = Array.from(list ?? []);
    const bad = files.find((f) => !EXT.test(f.name) || f.size > MAX_PICK_BYTES);
    if (bad) return setError(`"${bad.name}": use JPEG, PNG or WebP photos of 40 MB or less.`);
    if (files.length > MAX_PHOTOS) return setError(`Choose at most ${MAX_PHOTOS} photos per album.`);
    setError(null);
    update(key, { files });
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const filled = albums.filter((a) => a.url.trim());
    if (filled.length === 0) return setError("Paste at least one Yupoo album link.");
    setBusy(true);
    setError(null);
    try {
      setStatus("Reading the album pages…");
      const res = await fetch("/api/imports/yupoo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ albums: filled.map((a) => ({ url: a.url.trim(), photos: a.files.map((f) => EXT.exec(f.name)![1]!.toLowerCase()) })) }),
      });
      const json = (await res.json().catch(() => null)) as CreateResponse | null;
      if (!res.ok || !json?.batchId || !json.albums) return setError(json?.error ?? "Could not read the albums.");

      const uploads = filled.flatMap((a, i) => a.files.map((file, n) => ({ file, name: json.albums![i]!.fileNames[n]! })));
      const failed: string[] = [];
      for (const [n, u] of uploads.entries()) {
        setStatus(`Uploading photos… ${n + 1} of ${uploads.length}`);
        const fitted = await fitForUpload(u.file);
        if (!fitted) {
          failed.push(u.file.name);
          continue;
        }
        const body = new FormData();
        body.set("batchId", json.batchId);
        body.set("file", new File([fitted], u.name, { type: fitted.type || u.file.type }));
        const up = await fetch("/api/imports/images", { method: "POST", body }).catch(() => null);
        if (!up?.ok) failed.push(u.file.name);
      }
      setStatus("Checking the rows…");
      await revalidate({ batchId: json.batchId });
      if (failed.length) {
        setError(`${failed.length} photo(s) did not upload (${failed.slice(0, 3).join(", ")}${failed.length > 3 ? "…" : ""}). You can add them on the review screen.`);
      }
      router.push(`/admin/imports/${json.batchId}`);
    } catch {
      setError("Something went wrong. Check your connection and try again.");
    } finally {
      setBusy(false);
      setStatus(null);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4 rounded-lg border border-dashed p-4">
      <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
        <li>Open the album on Yupoo and save the photos you want (right-click → Save image).</li>
        <li>Paste the album link below and choose those photos (up to {MAX_PHOTOS}; large photos are made smaller automatically).</li>
        <li>On the next screen, set the category, weight and cost (the ¥ price in the title is filled in when there is one), then publish.</li>
      </ol>
      {albums.map((a, i) => (
        <fieldset key={a.key} className="space-y-3 rounded-lg border p-3" disabled={busy}>
          <legend className="px-1 text-xs font-medium">Album {i + 1}</legend>
          <Field label="Yupoo album link" hint="Like https://store.x.yupoo.com/albums/123456789">
            <Input type="url" inputMode="url" placeholder="https://store.x.yupoo.com/albums/…" value={a.url} onChange={(e) => update(a.key, { url: e.target.value })} />
          </Field>
          <Field label={`Photos from this album (${a.files.length} chosen)`}>
            <input type="file" multiple accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" className="text-sm" onChange={(e) => pickFiles(a.key, e.target.files)} />
          </Field>
          {albums.length > 1 ? (
            <Button type="button" variant="ghost" size="sm" onClick={() => setAlbums((list) => list.filter((x) => x.key !== a.key))}>
              Remove album
            </Button>
          ) : null}
        </fieldset>
      ))}
      {error ? (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {status ? (
        <p role="status" className="text-sm text-muted-foreground">
          {status}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {albums.length < MAX_ALBUMS ? (
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setAlbums((list) => [...list, blank()])}>
            Add another album
          </Button>
        ) : null}
        <Button type="submit" size="sm" disabled={busy}>
          {busy ? "Working…" : "Create import and review"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Only lawful goods. Items with a brand name need a legitimate-goods attestation before they can go live.
      </p>
    </form>
  );
}
