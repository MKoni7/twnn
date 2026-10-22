import "server-only";
import { desc, sql } from "drizzle-orm";
import { PublicStorefrontSettings } from "@/contracts/public-queries";
import { db, schema } from "@/db/client";
import { dec, toCentsHalfUp } from "@/domain/money";

/**
 * Latest settings version, reduced to the public-safe fields. Only the four needed JSON paths
 * are selected, so FX rates, markups and shipping constants are never loaded into memory here.
 */
export async function getStorefrontSettings(): Promise<PublicStorefrontSettings> {
  const s = schema.settingsVersions;
  const [row] = await db
    .select({
      threshold: sql<string>`${s.data} #>> '{storefront,underPriceThresholdCad}'`,
      expiryDays: sql<string>`${s.data} #>> '{quotes,expiryDays}'`,
      taxNote: sql<string>`${s.data} #>> '{customerCopy,taxNote}'`,
      pickupDeliveryNote: sql<string>`${s.data} #>> '{customerCopy,pickupDeliveryNote}'`,
    })
    .from(s)
    .orderBy(desc(s.id))
    .limit(1);
  if (!row) throw new Error("No settings version exists.");
  return PublicStorefrontSettings.parse({
    underPriceThresholdCents: toCentsHalfUp(dec(row.threshold)),
    quoteExpiryDays: Number(row.expiryDays),
    taxNote: row.taxNote,
    pickupDeliveryNote: row.pickupDeliveryNote,
  });
}
