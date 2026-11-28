import "server-only";
import { z } from "zod";
import type { AdminSession } from "@/contracts/admin";
import { db } from "@/db/client";
import { assertActiveAdmin, InputError, parseInput } from "../common";
import { createImportBatch } from "./index";
import { type FetchOptions, fetchPageSafely, SsrfError } from "./ssrf";
import { splitTitlePrice } from "./title-price";

// Yupoo album assist (D-D31, D-D32). Two ways in:
// - Paste links: the server reads each album's PUBLIC page (SSRF-guarded, honest user agent, one request
//   per album) for its title; the admin attaches the photos they saved.
// - "Send to twnn" bookmarklet: the admin clicks it while viewing Yupoo in their own browser. That page
//   reads the album titles and photos it is already allowed to load and hands them to the admin's twnn tab
//   (postMessage), so the title arrives with the request and the server does not fetch the page.
// The server never downloads photos from Yupoo's image host. The result is a normal import batch (one row
// per album), reviewed and published through the usual import flow.

export const YUPOO_MAX_ALBUMS = 50;
/** An import row uses at most 10 image references (validate.ts). */
export const YUPOO_MAX_PHOTOS = 10;

const STORE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export type YupooAlbumRef = { store: string; albumId: string; url: string };

/** Accepts https://STORE.x.yupoo.com/albums/ID (any query); returns the canonical link Yupoo serves (?uid=1). */
export function parseYupooAlbumUrl(input: string): YupooAlbumRef | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password || (url.port && url.port !== "443" && url.port !== "80")) return null;
  const host = url.hostname.toLowerCase();
  const m = /^([^.]+)\.x\.yupoo\.com$/.exec(host);
  if (!m || !STORE.test(m[1]!)) return null;
  const path = /^\/albums\/(\d{1,15})\/?$/.exec(url.pathname);
  if (!path) return null;
  const store = m[1]!;
  const albumId = path[1]!;
  return { store, albumId, url: `https://${store}.x.yupoo.com/albums/${albumId}?uid=1` };
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, code: string) => {
    if (code[0] === "#") {
      const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
    }
    return ENTITIES[code.toLowerCase()] ?? all;
  });
}

const clean = (s: string) =>
  decodeEntities(s)
    .replace(/<[^>]*>/g, " ")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** The album title from the page header, falling back to og:title (whose first segment is the title). */
export function extractYupooTitle(html: string): string | null {
  const header = /<span[^>]*class="[^"]*showalbumheader__gallerytitle[^"]*"[^>]*>([\s\S]{0,600}?)<\/span>/i.exec(html);
  const fromHeader = header ? clean(header[1]!) : "";
  if (fromHeader) return fromHeader.slice(0, 300);
  const og = /<meta[^>]*property="og:title"[^>]*content="([^"]{1,600})"/i.exec(html);
  const fromOg = og ? clean(og[1]!).split(" | ")[0]!.trim() : "";
  return fromOg ? fromOg.slice(0, 300) : null;
}

export { type SetPart, splitTitlePrice } from "./title-price";

export type SourceItemRef = { platform: "yupoo" | "taobao" | "weidian"; label: string; key: string; url: string; store: string | null };

/**
 * A product link the "Send to twnn" bookmarklet may hand over (D-D39): a Yupoo album, a Taobao or Tmall item, or a
 * Weidian item, canonicalized. `key` names the uploaded photos and detects duplicates.
 */
export function parseSourceItemUrl(input: string): SourceItemRef | null {
  const yupoo = parseYupooAlbumUrl(input);
  if (yupoo) return { platform: "yupoo", label: "Yupoo", key: `yupoo-${yupoo.store}-${yupoo.albumId}`, url: yupoo.url, store: yupoo.store };
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password || (url.port && url.port !== "443" && url.port !== "80")) return null;
  const host = url.hostname.toLowerCase();
  const id = (name: string) => {
    const v = url.searchParams.get(name);
    return v && /^\d{1,20}$/.test(v) ? v : null;
  };
  if ((host === "item.taobao.com" || host === "world.taobao.com") && url.pathname === "/item.htm") {
    const n = id("id");
    return n ? { platform: "taobao", label: "Taobao", key: `taobao-${n}`, url: `https://item.taobao.com/item.htm?id=${n}`, store: null } : null;
  }
  if ((host === "detail.tmall.com" || host === "detail.tmall.hk") && url.pathname === "/item.htm") {
    const n = id("id");
    return n ? { platform: "taobao", label: "Taobao", key: `tmall-${n}`, url: `https://${host}/item.htm?id=${n}`, store: null } : null;
  }
  if (/^(?:www\.|shop\d{0,12}\.)?weidian\.com$/.test(host) && url.pathname === "/item.html") {
    const n = id("itemID") ?? id("itemId") ?? id("itemid");
    return n ? { platform: "weidian", label: "Weidian", key: `weidian-${n}`, url: `https://weidian.com/item.html?itemID=${n}`, store: null } : null;
  }
  return null;
}

const PHOTO_EXT = /\.(jpe?g|png|webp)$/i;

export const YupooBatchInput = z.strictObject({
  albums: z
    .array(
      z.strictObject({
        url: z.string().trim().min(1).max(500),
        /** Album title read by the bookmarklet in the admin's browser; when absent the server reads the page. */
        title: z.string().trim().max(300).optional(),
        /** Yuan price the Taobao/Weidian page showed (D-D39); a Yupoo price is read from the title instead. */
        cny: z.string().trim().regex(/^\d{1,7}(?:\.\d{1,2})?$/).optional(),
        /** Store name the page showed; becomes the supplier, created on first publish (D-D39). */
        store: z.string().trim().max(120).optional(),
        /** File extensions of the photos the admin will upload for this album, in order. */
        photos: z.array(z.string().regex(/^(jpg|jpeg|png|webp)$/i)).max(YUPOO_MAX_PHOTOS),
      }),
    )
    .min(1)
    .max(YUPOO_MAX_ALBUMS),
});

export type YupooAlbumResult = {
  albumId: string;
  url: string;
  name: string;
  cny: string | null;
  fileNames: string[];
  note: string | null;
  platform: string;
  store: string | null;
};

function csvCell(v: string): string {
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

async function readAlbum(ref: YupooAlbumRef, fetchOptions?: FetchOptions): Promise<{ title: string | null; note: string | null }> {
  try {
    const { html } = await fetchPageSafely(ref.url, fetchOptions);
    const title = extractYupooTitle(html);
    return { title, note: title ? null : "No album title found on the page; fill in the product name." };
  } catch (e) {
    const why = e instanceof SsrfError ? e.message : "The album page could not be read.";
    return { title: null, note: `${why} Fill in the product name and cost by hand.` };
  }
}

/**
 * Creates an import batch with one row per album. The returned file names are the names the client must
 * give the uploaded photos (POST /api/imports/images) so each row's image_refs match.
 */
export async function createYupooBatch(
  admin: AdminSession,
  raw: unknown,
  fetchOptions?: FetchOptions,
): Promise<{ batchId: string; albums: YupooAlbumResult[] }> {
  await assertActiveAdmin(db, admin);
  const input = parseInput(YupooBatchInput, raw);
  const refs = input.albums.map((a, i) => {
    const ref = parseSourceItemUrl(a.url);
    if (!ref)
      throw new InputError("Use Yupoo album, Taobao, Tmall or Weidian product links (e.g. https://store.x.yupoo.com/albums/123456789).", {
        [`albums.${i}.url`]: ["Not a Yupoo album or Taobao/Tmall/Weidian product link."],
      });
    return ref;
  });
  if (new Set(refs.map((r) => r.key)).size !== refs.length) throw new InputError("The same product is listed twice.");

  const pages = await Promise.all(
    refs.map((r, i) => {
      const given = input.albums[i]!.title ? clean(input.albums[i]!.title!).slice(0, 300) : "";
      if (given) return { title: given, note: null };
      // Only Yupoo album pages are read by the server (D-D31); other platforms need the bookmarklet's title.
      if (r.platform !== "yupoo") return { title: null, note: "No product title was sent; fill in the product name." };
      return readAlbum(parseYupooAlbumUrl(r.url)!, fetchOptions);
    }),
  );
  const albums: YupooAlbumResult[] = refs.map((ref, i) => {
    const given = input.albums[i]!;
    const split = splitTitlePrice(pages[i]!.title ?? "");
    const name = ref.platform === "yupoo" ? split.name : (pages[i]!.title ?? "");
    const cny = given.cny ?? (ref.platform === "yupoo" ? split.cny : null);
    const fileNames = given.photos.map((ext, n) => `${ref.key}-${n + 1}.${ext.toLowerCase()}`);
    if (!fileNames.every((f) => PHOTO_EXT.test(f))) throw new InputError("Photos must be JPEG, PNG or WebP.");
    const id = ref.key.slice(ref.key.lastIndexOf("-") + 1);
    const store = ref.platform === "yupoo" ? null : given.store ? clean(given.store).slice(0, 120) || null : null;
    return { albumId: id, url: ref.url, name: name || `${ref.label} item ${id}`, cny, fileNames, note: pages[i]!.note, platform: ref.label, store };
  });

  const header = ["product_name", "category", "cny_cost", "platform", "supplier", "create_supplier", "private_source_url", "image_refs"];
  const lines = [header.join(",")];
  for (const a of albums) {
    // A Yupoo row leaves supplier empty: the store in the album link becomes the supplier (D-D37).
    lines.push([a.name, "", a.cny ?? "", a.platform, a.store ?? "", a.store ? "yes" : "", a.url, a.fileNames.join("|")].map(csvCell).join(","));
  }
  const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
  const labels = [...new Set(albums.map((a) => a.platform))].join(" + ");
  const { batchId } = await createImportBatch(admin, { fileName: `${labels === "Yupoo" ? "Yupoo albums" : `${labels} items`} ${stamp}.csv`, bytes: new TextEncoder().encode(lines.join("\r\n") + "\r\n") });
  return { batchId, albums };
}
