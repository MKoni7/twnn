import "server-only";
import { eq } from "drizzle-orm";
import { DomainError } from "@/contracts/results";
import { schema } from "@/db/client";
import type { Executor } from "../pricing";
import { loadContext } from "./context";
import type { NormalizedRow } from "./normalize";
import { validateBatch } from "./validate";

// Shared by the review actions (index.ts) and AI suggestions (ai-suggest.ts).

const { importBatches, importRows } = schema;

const FINAL = ["published", "skipped"] as const;
export const isFinal = (s: string) => (FINAL as readonly string[]).includes(s);

export async function requireOpenBatch(ex: Executor, batchId: string) {
  const [batch] = await ex.select().from(importBatches).where(eq(importBatches.id, batchId)).for("update");
  if (!batch) throw new DomainError("NOT_FOUND", "Import batch not found.");
  if (batch.status !== "review" && batch.status !== "publishing") throw new DomainError("CONFLICT", "This import is closed.");
  return batch;
}

/** Re-runs validation for the whole batch (cross-row rules need all rows) and writes only rows whose result changed. */
export async function revalidate(tx: Executor, batchId: string): Promise<number> {
  const rows = await tx
    .select({ id: importRows.id, rowNumber: importRows.rowNumber, normalized: importRows.normalized, issues: importRows.issues, status: importRows.status, selected: importRows.selected })
    .from(importRows)
    .where(eq(importRows.batchId, batchId));
  const loaded = await loadContext(tx, batchId, rows.map((r) => (r.normalized ?? {}) as NormalizedRow));
  const results = validateBatch(rows.map((r) => ({ id: r.id, rowNumber: r.rowNumber, normalized: (r.normalized ?? {}) as NormalizedRow })), loaded.ctx);
  const byId = new Map(rows.map((r) => [r.id, r]));
  let changed = 0;
  for (const res of results) {
    const row = byId.get(res.id)!;
    if (isFinal(row.status)) continue;
    if (row.status === res.status && JSON.stringify(row.issues) === JSON.stringify(res.issues)) continue;
    await tx
      .update(importRows)
      .set({ status: res.status, issues: res.issues, ...(res.status === "error" ? { selected: false } : {}) })
      .where(eq(importRows.id, res.id));
    changed++;
  }
  return changed;
}
