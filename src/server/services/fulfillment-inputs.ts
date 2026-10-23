import "server-only";
import { z } from "zod";

// Admin-only input schemas for the M6 screens that the frozen contracts do not cover
// (D-D16: admin-only schemas may live in src/server/services).

const reason = z.string().trim().min(1).max(500);

/** Move a batch item to the supplier order of another supplier (regrouping), creating it when needed. */
export const MoveBatchItemInput = z.strictObject({ batchItemId: z.uuid(), supplierId: z.uuid() });

/** Take a not-yet-ordered line out of its batch; the order item returns to the unbatched list. */
export const RemoveBatchItemInput = z.strictObject({ batchItemId: z.uuid() });

/** Re-open a completed order's frozen actual profit (audit-logged, DATABASE.md rule 3). */
export const ReopenOrderProfitInput = z.strictObject({ orderId: z.uuid(), reason });

/** Resolve a returned/QC-issue unit back into stock or mark it returned (no automation, admin notes + status). */
export const SetUnitStatusInput = z.strictObject({
  warehouseItemId: z.uuid(),
  status: z.enum(["ready", "qc_issue", "returned"]),
  note: reason,
});

export const WAREHOUSE_PAGE_SIZE = 100;
