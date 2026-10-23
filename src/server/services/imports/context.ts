import "server-only";
import { eq, inArray, isNull } from "drizzle-orm";
import { schema } from "@/db/client";
import { loadSettingsVersion, type Executor, type SettingsVersion } from "../pricing";
import { slugify } from "./normalize";
import type { NormalizedRow } from "./normalize";
import type { ValidationContext } from "./validate";

const { categories, suppliers, products, importImages } = schema;

export type LoadedContext = { ctx: ValidationContext; settings: SettingsVersion };

/** Everything validation needs from the database; one round of small queries (no per-row lookups). */
export async function loadContext(ex: Executor, batchId: string, rows: NormalizedRow[]): Promise<LoadedContext> {
  const [cats, sups, settings, imgs] = await Promise.all([
    ex
      .select({
        id: categories.id,
        parentId: categories.parentId,
        name: categories.name,
        slug: categories.slug,
        defaultWeightG: categories.defaultWeightG,
        defaultBulkClass: categories.defaultBulkClass,
        active: categories.active,
      })
      .from(categories),
    ex.select({ id: suppliers.id, name: suppliers.name, platform: suppliers.platform }).from(suppliers).where(isNull(suppliers.archivedAt)),
    loadSettingsVersion(ex),
    ex.select({ fileKey: importImages.fileKey }).from(importImages).where(eq(importImages.batchId, batchId)),
  ]);

  const candidates = [...new Set(rows.map((r) => slugify(r.product_key || r.product_name || "")).filter(Boolean))];
  const existing = new Set<string>();
  for (let i = 0; i < candidates.length; i += 1000) {
    const found = await ex.select({ slug: products.slug }).from(products).where(inArray(products.slug, candidates.slice(i, i + 1000)));
    for (const f of found) existing.add(f.slug);
  }
  return {
    settings,
    ctx: {
      categories: cats,
      suppliers: sups,
      existingSlugs: existing,
      settings: settings.data,
      imageFiles: new Set(imgs.map((i) => i.fileKey)),
    },
  };
}
