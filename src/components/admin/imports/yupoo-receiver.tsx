"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { ActionResult } from "@/contracts/results";
import { fitForUpload } from "./fit-for-upload";

// Receiving end of the "Send to twnn" bookmarklet (D-D32). Opened by the bookmarklet from a Yupoo page; only
// messages from that opener on a *.x.yupoo.com origin are accepted. Creates one import row per album (title
// read by the bookmarklet), then asks the Yupoo page for each photo and uploads it under the server-assigned
// name, re-checks the rows and opens the review screen. Nothing is published from here.

const STORE_ORIGIN = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.x\.yupoo\.com$/;
const PHOTO = /^https:\/\/photo\.yupoo\.com\/[^\s]{1,400}$/;
const MAX_ALBUMS = 50;
const MAX_PHOTOS = 10;
const PARALLEL = 3;

type Revalidate = (input: unknown) => Promise<ActionResult<{ changed: number }>>;
type Album = { url: string; title: string; photos: string[] };
type Photo = { ok: boolean; mime?: string; buf?: ArrayBuffer };

function parseAlbums(raw: unknown): Album[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const out: Album[] = [];
  for (const a of raw.slice(0, MAX_ALBUMS)) {
    if (!a || typeof a.url !== "string" || a.url.length > 500) continue;
    const title = typeof a.title === "string" ? a.title.slice(0, 300) : "";
    const photos = Array.isArray(a.photos) ? a.photos.filter((p: unknown): p is string => typeof p === "string" && PHOTO.test(p)).slice(0, MAX_PHOTOS) : [];
    out.push({ url: a.url, title, photos });
  }
  return out.length ? out : null;
}

const extOf = (url: string) => (/\.(jpe?g|png|webp)(?:$|[?#])/i.exec(url)?.[1] ?? "jpg").toLowerCase();

export function YupooReceiver({ revalidate }: { revalidate: Revalidate }) {
  const router = useRouter();
  const [status, setStatus] = useState("Waiting for the Yupoo page…");
  const [error, setError] = useState<string | null>(null);
  const [noOpener, setNoOpener] = useState(false);
  const pending = useRef(new Map<number, (p: Photo) => void>());
  const started = useRef(false);

  useEffect(() => {
    const opener = window.opener as Window | null;
    if (!opener) {
      const t = setTimeout(() => setNoOpener(true));
      return () => clearTimeout(t);
    }
    let source = "";
    let nextId = 1;

    const askPhoto = (url: string) =>
      new Promise<Photo>((resolve) => {
        const id = nextId++;
        const timer = setTimeout(() => {
          pending.current.delete(id);
          resolve({ ok: false });
        }, 60_000);
        pending.current.set(id, (p) => {
          clearTimeout(timer);
          resolve(p);
        });
        opener.postMessage({ type: "twnn-yupoo-get", id, url }, source);
      });

    async function run(albums: Album[]) {
      setStatus(`Creating the import for ${albums.length} album(s)…`);
      const res = await fetch("/api/imports/yupoo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ albums: albums.map((a) => ({ url: a.url, title: a.title || undefined, photos: a.photos.map(extOf) })) }),
      });
      const json = (await res.json().catch(() => null)) as { batchId?: string; albums?: { fileNames: string[] }[]; error?: string } | null;
      if (!res.ok || !json?.batchId || !json.albums) {
        setError(json?.error ?? "Could not create the import.");
        return;
      }
      const batchId = json.batchId;
      const jobs = albums.flatMap((a, i) => a.photos.map((url, n) => ({ url, name: json.albums![i]!.fileNames[n]! })));
      const total = jobs.length;
      let done = 0;
      let failed = 0;
      const worker = async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          let ok = false;
          // Up to 3 tries per photo, backing off; a rejected image (4xx other than 429) is not retried.
          for (let attempt = 0; attempt < 3 && !ok; attempt++) {
            if (attempt) await new Promise((r) => setTimeout(r, 1500 * attempt));
            const photo = await askPhoto(job.url);
            if (!photo.ok || !photo.buf) continue;
            // Full-size originals and size charts are often over 4 MB: shrink them here (a bad file is not retried).
            const fitted = await fitForUpload(new Blob([photo.buf], { type: photo.mime || "application/octet-stream" }));
            if (!fitted) break;
            const body = new FormData();
            body.set("batchId", batchId);
            body.set("file", new File([fitted], job.name, { type: fitted.type || "application/octet-stream" }));
            const res = await fetch("/api/imports/images", { method: "POST", body }).catch(() => null);
            ok = Boolean(res?.ok);
            if (res && !ok && res.status >= 400 && res.status < 500 && res.status !== 429) break;
          }
          done++;
          if (!ok) failed++;
          setStatus(`Copying photos… ${done} of ${total}`);
        }
      };
      setStatus(`Copying photos… 0 of ${total}`);
      await Promise.all(Array.from({ length: Math.min(PARALLEL, total) }, worker));
      setStatus("Checking the rows…");
      await revalidate({ batchId });
      if (failed) {
        setError(`${failed} of ${total} photo(s) could not be copied. Opening the review screen, where you can add them…`);
        await new Promise((r) => setTimeout(r, 2500));
      }
      router.push(`/admin/imports/${batchId}`);
    }

    function onMessage(e: MessageEvent) {
      if (e.source !== opener || !STORE_ORIGIN.test(e.origin) || !e.data || typeof e.data !== "object") return;
      const d = e.data as { type?: string; id?: number; ok?: boolean; mime?: string; buf?: ArrayBuffer; text?: string; albums?: unknown };
      if (d.type === "twnn-yupoo-status" && typeof d.text === "string") setStatus(d.text.slice(0, 120));
      if (d.type === "twnn-yupoo-photo" && typeof d.id === "number") {
        const resolve = pending.current.get(d.id);
        pending.current.delete(d.id);
        resolve?.({ ok: d.ok === true && d.buf instanceof ArrayBuffer, mime: typeof d.mime === "string" ? d.mime : undefined, buf: d.buf instanceof ArrayBuffer ? d.buf : undefined });
      }
      if (d.type === "twnn-yupoo-albums" && !started.current) {
        started.current = true;
        source = e.origin;
        const albums = parseAlbums(d.albums);
        if (!albums) {
          setError("No Yupoo albums were found on that page. Open an album or a category page and click Send to twnn again.");
          return;
        }
        run(albums).catch(() => setError("Something went wrong. Check your connection and try again."));
      }
    }

    window.addEventListener("message", onMessage);
    // The ready ping carries no data, so any origin may receive it; the bookmarklet checks it came from twnn.
    opener.postMessage({ type: "twnn-yupoo-ready" }, "*");
    return () => window.removeEventListener("message", onMessage);
  }, [revalidate, router]);

  if (noOpener) {
    return (
      <p className="text-sm text-muted-foreground">
        This page is opened by the <strong>Send to twnn</strong> bookmark from a Yupoo page. Set it up on{" "}
        <Link href="/admin/imports" className="underline underline-offset-4">
          Imports
        </Link>
        .
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <p role="status" className="text-sm">
        {status}
      </p>
      <p className="text-xs text-muted-foreground">Keep this tab and the Yupoo tab open until the review screen appears.</p>
      {error ? (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
