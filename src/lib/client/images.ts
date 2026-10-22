import { publicEnv } from "./public-env";

// Public image URLs (docs/ARCHITECTURE.md §7). A stored image key is the base path
// `{kind}/{uuid}`; each pre-generated width lives at `{key}/{width}.webp`. With R2 the
// CDN host serves them; locally the filesystem adapter is served by
// GET /api/files/public/[...path]. No Vercel image optimization.
export const IMAGE_WIDTHS = [400, 800, 1600] as const;
export type ImageWidth = (typeof IMAGE_WIDTHS)[number];

export function publicImageUrl(key: string, width: ImageWidth): string {
  const path = `${key.split("/").map(encodeURIComponent).join("/")}/${width}.webp`;
  const base = publicEnv.assetBaseUrl?.replace(/\/$/, "");
  return base ? `${base}/${path}` : `/api/files/public/${path}`;
}

/** `srcSet` for <img>/next/image with an `unoptimized` source. */
export function publicImageSrcSet(key: string): string {
  return IMAGE_WIDTHS.map((w) => `${publicImageUrl(key, w)} ${w}w`).join(", ");
}
