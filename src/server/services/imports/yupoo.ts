import "server-only";
import { z } from "zod";
import type { AdminSession } from "@/contracts/admin";
import { db } from "@/db/client";
import { assertActiveAdmin, InputError, parseInput } from "../common";
import { createImportBatch } from "./index";
import { type FetchOptions, fetchPageSafely, SsrfError } from "./ssrf";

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

const YUAN = String.raw`[￥¥]\s*[~～≈]?\s*`;
const NUM = String.raw`\d{1,6}(?:\.\d{1,2})?`;
const LABEL = String.raw`[A-Za-z][A-Za-z-]{0,15}`;
/** "TOP￥~229 PANTS￥~236": a yuan price after each piece's label. */
const SET_EACH = new RegExp(String.raw`(${LABEL})\s*${YUAN}(${NUM})`, "g");
/** "￥~TOP 99 PANTS 99": one yuan sign, then label/price pairs. */
const SET_AFTER = new RegExp(String.raw`${YUAN}((?:${LABEL}\s*${NUM}\s*){2,})`);
const PAIR = new RegExp(String.raw`(${LABEL})\s*(${NUM})`, "g");

export type SetPart = { label: string; cny: string };

const tidy = (s: string) => s.replace(/\s+/g, " ").replace(/^[\s\-–|:,]+|[\s\-–|:,]+$/g, "").trim();

/** Adds yuan amounts in whole fen so "99.5 + 99.5" is "199", not a float. */
function sumYuan(values: string[]): string {
  const fen = values.reduce((t, v) => t + Math.round(Number(v) * 100), 0);
  return fen % 100 === 0 ? String(fen / 100) : (fen / 100).toFixed(2);
}

/**
 * "￥168 CAR" -> { name: "CAR", cny: "168" }. Only an explicit yuan sign counts as a price. Stores often write an
 * approximate price as "￥~109" or "￥ ~ 135"; the "about" mark is dropped and the number kept as the cost.
 * A set priced per piece ("TOP￥~229 PANTS￥~236 …" or "￥~TOP 99 PANTS 99 …") costs the sum of its pieces; the
 * piece labels stay in the name ("TOP PANTS …") and the prices are returned in `parts`.
 */
export function splitTitlePrice(title: string): { name: string; cny: string | null; parts?: SetPart[] } {
  const each = [...title.matchAll(SET_EACH)];
  if (each.length >= 2) {
    const parts = each.map((m) => ({ label: m[1]!, cny: m[2]! }));
    return { name: tidy(title.replace(SET_EACH, (_all, label: string) => ` ${label} `)), cny: sumYuan(parts.map((p) => p.cny)), parts };
  }
  const after = SET_AFTER.exec(title);
  if (after) {
    const parts = [...after[1]!.matchAll(PAIR)].map((m) => ({ label: m[1]!, cny: m[2]! }));
    const labels = parts.map((p) => p.label).join(" ");
    return { name: tidy(title.replace(after[0], ` ${labels} `)), cny: sumYuan(parts.map((p) => p.cny)), parts };
  }
  const m = new RegExp(YUAN + `(${NUM})`).exec(title);
  return { name: tidy(m ? title.replace(m[0], " ") : title), cny: m ? m[1]! : null };
}

const PHOTO_EXT = /\.(jpe?g|png|webp)$/i;

export const YupooBatchInput = z.strictObject({
  albums: z
    .array(
      z.strictObject({
        url: z.string().trim().min(1).max(500),
        /** Album title read by the bookmarklet in the admin's browser; when absent the server reads the page. */
        title: z.string().trim().max(300).optional(),
        /** File extensions of the photos the admin will upload for this album, in order. */
        photos: z.array(z.string().regex(/^(jpg|jpeg|png|webp)$/i)).max(YUPOO_MAX_PHOTOS),
      }),
    )
    .min(1)
    .max(YUPOO_MAX_ALBUMS),
});

export type YupooAlbumResult = { albumId: string; url: string; name: string; cny: string | null; fileNames: string[]; note: string | null };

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
    const ref = parseYupooAlbumUrl(a.url);
    if (!ref) throw new InputError("Use Yupoo album links like https://store.x.yupoo.com/albums/123456789.", { [`albums.${i}.url`]: ["Not a Yupoo album link."] });
    return ref;
  });
  if (new Set(refs.map((r) => `${r.store}/${r.albumId}`)).size !== refs.length) throw new InputError("The same album is listed twice.");

  const pages = await Promise.all(
    refs.map((r, i) => {
      const given = input.albums[i]!.title ? clean(input.albums[i]!.title!).slice(0, 300) : "";
      return given ? { title: given, note: null } : readAlbum(r, fetchOptions);
    }),
  );
  const albums: YupooAlbumResult[] = refs.map((ref, i) => {
    const { name, cny } = splitTitlePrice(pages[i]!.title ?? "");
    const fileNames = input.albums[i]!.photos.map((ext, n) => `yupoo-${ref.store}-${ref.albumId}-${n + 1}.${ext.toLowerCase()}`);
    if (!fileNames.every((f) => PHOTO_EXT.test(f))) throw new InputError("Photos must be JPEG, PNG or WebP.");
    return { albumId: ref.albumId, url: ref.url, name: name || `Yupoo album ${ref.albumId}`, cny, fileNames, note: pages[i]!.note };
  });

  const header = ["product_name", "category", "cny_cost", "platform", "supplier", "private_source_url", "image_refs"];
  const lines = [header.join(",")];
  for (const a of albums) {
    lines.push([a.name, "", a.cny ?? "", "Yupoo", "", a.url, a.fileNames.join("|")].map(csvCell).join(","));
  }
  const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
  const { batchId } = await createImportBatch(admin, { fileName: `Yupoo albums ${stamp}.csv`, bytes: new TextEncoder().encode(lines.join("\r\n") + "\r\n") });
  return { batchId, albums };
}
