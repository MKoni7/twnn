import "server-only";
import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/postgres-js";
import sharp from "sharp";
import { processImage } from "@/lib/images/process";
import { getStorage } from "@/lib/storage";
import * as s from "../schema";
import { SEED_PRODUCTS } from "./catalogue-data";

type Db = ReturnType<typeof drizzle<typeof s>>;

// Flat, text-free placeholder photos (muted colour per top-level category, 4:5), produced by the
// real upload pipeline so seeded files have the same shape as admin uploads. Clearly synthetic.
const TOP_LEVEL: Record<string, string> = {
  "t-shirts": "tops", hoodies: "tops", pants: "bottoms", sweatpants: "bottoms", sneakers: "shoes",
  belts: "accessories", hats: "accessories", backpacks: "bags", "tote-bags": "bags", bags: "bags",
};
const PALETTE: Record<string, [number, number, number]> = {
  tops: [154, 165, 160],
  bottoms: [163, 147, 130],
  shoes: [143, 154, 168],
  accessories: [181, 154, 138],
  bags: [168, 160, 140],
};

function colourFor(category: string, index: number): { r: number; g: number; b: number } {
  const [r, g, b] = PALETTE[TOP_LEVEL[category] ?? "tops"]!;
  const shift = ((index * 7) % 5) * 6 - 12; // small per-product variation
  const c = (v: number) => Math.max(0, Math.min(255, v + shift));
  return { r: c(r), g: c(g), b: c(b) };
}

/** Adds one placeholder image to each seeded product that has none. Returns how many were added. */
export async function seedProductImages(db: Db): Promise<number> {
  const slugs = SEED_PRODUCTS.map((p) => p.slug);
  const rows = await db.select({ id: s.products.id, slug: s.products.slug }).from(s.products).where(inArray(s.products.slug, slugs));
  const withImage = new Set(
    (await db.select({ productId: s.productImages.productId }).from(s.productImages)).map((r) => r.productId),
  );
  const storage = getStorage();
  let added = 0;
  for (const [index, seed] of SEED_PRODUCTS.entries()) {
    const row = rows.find((r) => r.slug === seed.slug);
    if (!row || withImage.has(row.id)) continue;
    const source = await sharp({ create: { width: 1600, height: 2000, channels: 3, background: colourFor(seed.category, index) } })
      .png()
      .toBuffer();
    const processed = await processImage(source);
    const key = `product/${randomUUID()}`;
    for (const v of processed.variants) await storage.put("public", `${key}/${v.width}.webp`, v.buffer, { contentType: "image/webp" });
    await db.insert(s.productImages).values({
      productId: row.id,
      storageKey: key,
      alt: seed.name,
      width: processed.width,
      height: processed.height,
      sortOrder: 0,
    });
    added++;
  }
  return added;
}
