import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { AdminSession } from "@/contracts/admin";
import { db, schema } from "@/db/client";
import type { Executor } from "../pricing";
import { assertActiveAdmin, InputError, parseInput, writeAudit } from "../common";
import { type GroupRow, groupAsColourways, settleColourGroups } from "./colourways";
import { cleanRow, type NormalizedRow } from "./normalize";
import { isFinal, requireOpenBatch, revalidate } from "./review-core";

// Database half of colourway products (D-D38); the rules live in colourways.ts.

const { importRows } = schema;

/** Re-applies the shared-field and unique-colour-name rules to every colourway group of a batch (rows not yet final). */
export async function settleBatchColourways(tx: Executor, batchId: string): Promise<number> {
  const rows = await tx
    .select({ id: importRows.id, rowNumber: importRows.rowNumber, normalized: importRows.normalized, status: importRows.status })
    .from(importRows)
    .where(eq(importRows.batchId, batchId));
  const open: GroupRow[] = rows.filter((r) => !isFinal(r.status)).map((r) => ({ id: r.id, rowNumber: r.rowNumber, normalized: (r.normalized ?? {}) as NormalizedRow }));
  const changed = settleColourGroups(open);
  for (const [id, n] of changed) await tx.update(importRows).set({ normalized: cleanRow(n) }).where(eq(importRows.id, id));
  return changed.size;
}

export const GroupColourwaysInput = z.strictObject({
  batchId: z.uuid(),
  /** Rows to group; empty = every row of the batch not yet published or skipped. */
  rowNumbers: z.array(z.number().int().min(1).max(100_000)).max(500).default([]),
  name: z.string().trim().min(2, "Enter the product name customers will see.").max(120),
});

/** Makes the chosen rows colourways of one product called `name` (one tier per row, its own price and photos). */
export async function groupColourways(admin: AdminSession, raw: unknown): Promise<{ rows: number }> {
  const input = parseInput(GroupColourwaysInput, raw);
  return db.transaction(async (tx) => {
    await assertActiveAdmin(tx, admin);
    await requireOpenBatch(tx, input.batchId);
    const where = input.rowNumbers.length
      ? and(eq(importRows.batchId, input.batchId), inArray(importRows.rowNumber, input.rowNumbers))
      : eq(importRows.batchId, input.batchId);
    const rows = (await tx.select().from(importRows).where(where).for("update")).filter((r) => !isFinal(r.status));
    if (rows.length < 2) throw new InputError("Pick at least two rows that are not published yet (one per colourway).");
    const grouped = groupAsColourways(
      rows.map((r) => ({ id: r.id, rowNumber: r.rowNumber, normalized: (r.normalized ?? {}) as NormalizedRow })),
      input.name,
    );
    for (const [id, n] of grouped) await tx.update(importRows).set({ normalized: cleanRow(n) }).where(eq(importRows.id, id));
    await revalidate(tx, input.batchId);
    await writeAudit(tx, admin, {
      action: "import.group_colourways",
      entityType: "import_batch",
      entityId: input.batchId,
      after: { name: input.name, rows: rows.map((r) => r.rowNumber) },
    });
    return { rows: grouped.size };
  });
}
