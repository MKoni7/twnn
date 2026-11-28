"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { ActionResult } from "@/contracts/results";
import { fitForUpload } from "./fit-for-upload";

// Receiving end of the "Send to twnn" bookmarklet (D-D32, D-D39). Opened by the bookmarklet from a Yupoo, Taobao,
// Tmall or Weidian page; only messages from that opener on one of those sites' origins are accepted. Creates one
// import row per album or product (title, price and store read by the bookmarklet), then asks the source page for
// each photo and uploads it under the server-assigned name, re-checks the rows and opens the review screen. Nothing
// is published from here.

const STORE_ORIGIN = /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.x\.yupoo\.com|(?:[a-z0-9-]{1,63}\.){0,3}(?:taobao\.com|tmall\.com|tmall\.hk|weidian\.com))$/;
const PHOTO = /^https:\/\/(?:photo\.yupoo\.com|[a-z0-9-]{1,63}\.alicdn\.com|si\.geilicdn\.com)\/[^\s]{1,400}$/;
const CNY = /^\d{1,7}(?:\.\d{1,2})?$/;
const MAX_ALBUMS = 50;
const MAX_PHOTOS = 10;
const PARALLEL = 3;

type Revalidate = (input: unknown) => Promise<ActionResult<{ changed: number }>>;
type Group = (input: unknown) => Promise<ActionResult<{ rows: number }>>;
type Album = { url: string; title: string; photos: string[]; cny?: string; store?: string };
type Photo = { ok: boolean; mime?: string; buf?: ArrayBuffer };

function parseAlbums(raw: unknown): Album[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const out: Album[] = [];
  for (const a of raw.slice(0, MAX_ALBUMS)) {
    if (!a || typeof a.url !== "string" || a.url.length > 500) continue;
    const title = typeof a.title === "string" ? a.title.slice(0, 300) : "";
    const photos = Array.isArray(a.photos) ? a.photos.filter((p: unknown): p is string => typeof p === "string" && PHOTO.test(p)).slice(0, MAX_PHOTOS) : [];
    const cny = typeof a.cny === "string" && CNY.test(a.cny) ? a.cny : undefined;
    const store = typeof a.store === "string" && a.store.trim() ? a.store.trim().slice(0, 120) : undefined;
    out.push({ url: a.url, title, photos, cny, store });
  }
  return out.length ? out : null;
}

const extOf = (url: string) => (/\.(jpe?g|png|webp)(?:$|[?#])/i.exec(url)?.[1] ?? "jpg").toLowerCase();

export function YupooReceiver({ revalidate, group }: { revalidate: Revalidate; group: Group }) {
  const [status, setStatus] = useState("Waiting for the source page…");
  // Albums received, waiting for the admin to choose "one product in several colours" (D-D38) and start.
  const [ready, setReady] = useState<{ count: number; start: (groupName: string | null) => void } | null>(null);
  const [asOne, setAsOne] = useState(false);
  const [groupName, setGroupName] = useState("");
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

    async function run(albums: Album[], groupName: string | null) {
      setStatus(`Creating the import for ${albums.length} product(s)…`);
      const res = await fetch("/api/imports/yupoo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          albums: albums.map((a) => ({ url: a.url, title: a.title || undefined, cny: a.cny, store: a.store, photos: a.photos.map(extOf) })),
        }),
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
      if (groupName && albums.length > 1) {
        setStatus("Making one product with a colour per album…");
        const grouped = await group({ batchId, name: groupName, rowNumbers: [] });
        if (!grouped.ok) {
          setError(`${grouped.error.message} Opening the review screen, where you can group them under "One product, several colours"…`);
          await new Promise((r) => setTimeout(r, 2500));
        }
      }
      if (failed) {
        setError(`${failed} of ${total} photo(s) could not be copied. Opening the review screen, where you can add them…`);
        await new Promise((r) => setTimeout(r, 2500));
      }
      // A full page load, not a client navigation: a dropped RSC stream after the long copy left a blank error screen.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- deliberate full load (see above)
      window.location.assign(`/admin/imports/${batchId}`);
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
          setError("No products were found on that page. Open a product, album, category or store page and click Send to twnn again.");
          return;
        }
        // One album: nothing to group, start at once as before.
        if (albums.length === 1) {
          run(albums, null).catch(() => setError("Something went wrong. Check your connection and try again."));
          return;
        }
        setStatus(`${albums.length} products found.`);
        setReady({
          count: albums.length,
          start: (name) => {
            setReady(null);
            run(albums, name).catch(() => setError("Something went wrong. Check your connection and try again."));
          },
        });
      }
    }

    window.addEventListener("message", onMessage);
    // The ready ping carries no data, so any origin may receive it; the bookmarklet checks it came from twnn.
    opener.postMessage({ type: "twnn-yupoo-ready" }, "*");
    return () => window.removeEventListener("message", onMessage);
  }, [revalidate, group]);

  if (noOpener) {
    return (
      <p className="text-sm text-muted-foreground">
        This page is opened by the <strong>Send to twnn</strong> bookmark from a Yupoo, Taobao or Weidian page. Set it up on{" "}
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
      {ready ? (
        <form
          className="space-y-3 rounded-xl border p-4"
          onSubmit={(e) => {
            e.preventDefault();
            ready.start(asOne && groupName.trim().length >= 2 ? groupName.trim() : null);
          }}
        >
          {ready.count > 1 ? (
            <>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={asOne} onChange={(e) => setAsOne(e.target.checked)} />
                <span>
                  These are <strong>one product in different colours</strong>
                  <span className="block text-xs text-muted-foreground">One product page; each album or listing becomes a colour with its own photos and price.</span>
                </span>
              </label>
              {asOne ? (
                <label className="flex flex-col gap-1 text-sm">
                  <span className="text-xs font-medium">Product name customers see</span>
                  <input
                    className="rounded-lg border border-input bg-background px-2 py-1.5 text-sm"
                    value={groupName}
                    maxLength={120}
                    placeholder="e.g. Low-Top Sneaker"
                    onChange={(e) => setGroupName(e.target.value)}
                    autoFocus
                  />
                </label>
              ) : null}
            </>
          ) : null}
          <button
            type="submit"
            disabled={asOne && groupName.trim().length < 2}
            className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-50"
          >
            Import {ready.count} product{ready.count === 1 ? "" : "s"}
          </button>
        </form>
      ) : null}
      <p className="text-xs text-muted-foreground">Keep this tab and the source tab open until the review screen appears.</p>
      {error ? (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
