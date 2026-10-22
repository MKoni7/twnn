import "server-only";
import { asc, desc, eq, sql } from "drizzle-orm";
import type { AdminSession } from "@/contracts/admin";
import { ApplyRepricingInput, SaveSettingsInput, ShippingRouteInput } from "@/contracts/inputs";
import { DomainError } from "@/contracts/results";
import { SettingsSchema } from "@/contracts/settings";
import { db, schema } from "@/db/client";
import { assertActiveAdmin, InputError, parseInput, writeAudit } from "./common";
import { loadSettingsVersion, previewTierPrice, repriceAll, type SettingsVersion } from "./pricing";
import { diffSettings, type SettingsChange } from "./settings-diff";

const { settingsVersions, admins, shippingRoutes } = schema;

// ── Versions ─────────────────────────────────────────────────────────────────

export type SettingsVersionRow = { id: number; note: string | null; createdAt: Date; createdByEmail: string | null };

export async function listSettingsVersions(limit = 50): Promise<SettingsVersionRow[]> {
  return db
    .select({ id: settingsVersions.id, note: settingsVersions.note, createdAt: settingsVersions.createdAt, createdByEmail: admins.email })
    .from(settingsVersions)
    .leftJoin(admins, eq(admins.id, settingsVersions.createdBy))
    .orderBy(desc(settingsVersions.id))
    .limit(limit);
}

export async function getLatestSettings(): Promise<SettingsVersion> {
  return loadSettingsVersion(db);
}

/** The version with this id and its predecessor's diff (null for the first version). */
export async function getSettingsVersionWithDiff(id: number): Promise<{ version: SettingsVersion; changes: SettingsChange[] | null } | null> {
  const [row] = await db.select().from(settingsVersions).where(eq(settingsVersions.id, id));
  if (!row) return null;
  const [prev] = await db.select().from(settingsVersions).where(sql`${settingsVersions.id} < ${id}`).orderBy(desc(settingsVersions.id)).limit(1);
  return {
    version: { id: row.id, data: SettingsSchema.parse(row.data) },
    changes: prev ? diffSettings(prev.data, row.data) : null,
  };
}

/** Insert-only: a save creates a new version; it is NOT applied to prices until "Apply repricing". */
export async function saveSettings(admin: AdminSession, raw: unknown): Promise<{ id: number; changes: number }> {
  const input = parseInput(SaveSettingsInput, raw);
  return db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    await tx.execute(sql`select pg_advisory_xact_lock(7771002)`);
    const latest = await loadSettingsVersion(tx);
    const changes = diffSettings(latest.data, input.data);
    if (changes.length === 0) throw new InputError("Nothing changed from the current version.", { _: ["Nothing changed from the current version."] });
    const [row] = await tx
      .insert(settingsVersions)
      .values({ data: input.data, note: input.note, createdBy: admin.adminId })
      .returning({ id: settingsVersions.id });
    await writeAudit(tx, admin, {
      action: "settings.save",
      entityType: "settings_version",
      entityId: String(row!.id),
      before: { versionId: latest.id, data: latest.data },
      after: { versionId: row!.id, data: input.data, note: input.note },
    });
    return { id: row!.id, changes: changes.length };
  });
}

// ── Repricing (PRICING_ENGINE §11) ───────────────────────────────────────────

export type RepricingChange = {
  tierId: string;
  productId: string;
  productName: string;
  tierName: string;
  oldRecommendedCents: number | null;
  newRecommendedCents: number;
  currentCents: number | null;
  /** Manual override: the effective price does not move. */
  overridden: boolean;
};

export type RepricingPreview = {
  latestVersionId: number;
  /** Highest settings version any tier is priced with (null when nothing is priced). */
  pricedWithVersions: number[];
  changes: RepricingChange[];
  unpricedTiers: number;
  totalTiers: number;
};

/** Every tier whose recommended price would change under the latest settings version. Writes nothing. */
export async function previewRepricing(): Promise<RepricingPreview> {
  const latest = await loadSettingsVersion(db);
  const rows = await db
    .select({
      tierId: schema.productQualityTiers.id,
      productId: schema.products.id,
      productName: schema.products.name,
      tierName: schema.productQualityTiers.displayName,
      oldRecommended: schema.productTierPricing.recommendedPriceCents,
      current: schema.productQualityTiers.currentPriceCents,
      pricedVersion: schema.productQualityTiers.pricedSettingsVersionId,
    })
    .from(schema.productQualityTiers)
    .innerJoin(schema.productTierPricing, eq(schema.productTierPricing.tierId, schema.productQualityTiers.id))
    .innerJoin(schema.products, eq(schema.products.id, schema.productQualityTiers.productId))
    .orderBy(asc(schema.products.name), asc(schema.productQualityTiers.sortOrder));
  const changes: RepricingChange[] = [];
  let unpriced = 0;
  for (const r of rows) {
    const next = await previewTierPrice(db, r.tierId, latest);
    if (!next) {
      unpriced++;
      continue;
    }
    if (next.recommendedPriceCents !== r.oldRecommended) {
      changes.push({
        tierId: r.tierId,
        productId: r.productId,
        productName: r.productName,
        tierName: r.tierName,
        oldRecommendedCents: r.oldRecommended,
        newRecommendedCents: next.recommendedPriceCents,
        currentCents: r.current,
        overridden: next.overridden,
      });
    }
  }
  return {
    latestVersionId: latest.id,
    pricedWithVersions: [...new Set(rows.map((r) => r.pricedVersion).filter((v): v is number => v !== null))].sort((a, b) => a - b),
    changes,
    unpricedTiers: unpriced,
    totalTiers: rows.length,
  };
}

/**
 * Applies the latest settings version to every tier in one transaction (recommended + current for
 * non-override tiers, priced_settings_version_id, margins, standalone logistics) and audit-logs the
 * old -> new prices. Rejected with CONFLICT when a newer version exists than the one previewed.
 * Orders are never touched: they carry their own snapshots.
 */
export async function applyRepricing(admin: AdminSession, raw: unknown) {
  const input = parseInput(ApplyRepricingInput, raw);
  return db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    await tx.execute(sql`select pg_advisory_xact_lock(7771003)`);
    const latest = await loadSettingsVersion(tx);
    if (latest.id !== input.settingsVersionId) {
      throw new DomainError("CONFLICT", "A newer settings version exists. Review the updated preview before applying.");
    }
    const before = await tx
      .select({ tierId: schema.productQualityTiers.id, current: schema.productQualityTiers.currentPriceCents, recommended: schema.productTierPricing.recommendedPriceCents })
      .from(schema.productQualityTiers)
      .innerJoin(schema.productTierPricing, eq(schema.productTierPricing.tierId, schema.productQualityTiers.id));
    const result = await repriceAll(latest.id, { executor: tx });
    const after = await tx
      .select({ tierId: schema.productQualityTiers.id, current: schema.productQualityTiers.currentPriceCents, recommended: schema.productTierPricing.recommendedPriceCents })
      .from(schema.productQualityTiers)
      .innerJoin(schema.productTierPricing, eq(schema.productTierPricing.tierId, schema.productQualityTiers.id));
    const afterById = new Map(after.map((a) => [a.tierId, a]));
    const changed = before
      .map((b) => ({ tierId: b.tierId, oldCurrentCents: b.current, newCurrentCents: afterById.get(b.tierId)?.current ?? null, oldRecommendedCents: b.recommended, newRecommendedCents: afterById.get(b.tierId)?.recommended ?? null }))
      .filter((c) => c.oldCurrentCents !== c.newCurrentCents || c.oldRecommendedCents !== c.newRecommendedCents);
    await writeAudit(tx, admin, {
      action: "pricing.apply_repricing",
      entityType: "settings_version",
      entityId: String(latest.id),
      before: { tiers: changed.map((c) => ({ tierId: c.tierId, current: c.oldCurrentCents, recommended: c.oldRecommendedCents })) },
      after: { settingsVersionId: latest.id, priced: result.priced, skipped: result.skipped, tiers: changed.map((c) => ({ tierId: c.tierId, current: c.newCurrentCents, recommended: c.newRecommendedCents })) },
    });
    return { settingsVersionId: latest.id, priced: result.priced, skipped: result.skipped.length, changed: changed.length };
  });
}

// ── Shipping routes ──────────────────────────────────────────────────────────

export async function listShippingRoutes() {
  return db.select().from(shippingRoutes).orderBy(asc(shippingRoutes.routeClass), asc(shippingRoutes.name));
}

export async function saveShippingRoute(admin: AdminSession, raw: unknown): Promise<{ id: string }> {
  const input = parseInput(ShippingRouteInput, raw);
  return db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    const values = { name: input.name, routeClass: input.routeClass, active: input.active, notes: input.notes ?? null };
    if (input.id) {
      const [before] = await tx.select().from(shippingRoutes).where(eq(shippingRoutes.id, input.id));
      if (!before) throw new DomainError("NOT_FOUND", "Route not found.");
      await tx.update(shippingRoutes).set({ ...values, updatedAt: new Date() }).where(eq(shippingRoutes.id, input.id));
      await writeAudit(tx, admin, { action: "shipping_route.update", entityType: "shipping_route", entityId: input.id, before, after: values });
      return { id: input.id };
    }
    const [row] = await tx.insert(shippingRoutes).values(values).returning({ id: shippingRoutes.id });
    await writeAudit(tx, admin, { action: "shipping_route.create", entityType: "shipping_route", entityId: row!.id, after: values });
    return { id: row!.id };
  });
}
