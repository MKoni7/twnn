"use server";

import type { ActionResult } from "@/contracts/results";
import { runAdminAction } from "@/server/admin-action";
import { receiveUnit, setUnitStatus } from "@/server/services/warehouse-admin";
import { bool, optStr, str } from "../../_lib/form";

type Prev = ActionResult<unknown> | null;

const PATHS = ["/admin/warehouse", "/admin/hauls", "/admin/batches", "/admin/orders", "/admin"];

/** Photos are uploaded first through POST /api/uploads/warehouse-photo; `photoUploadIds` carries their ids (comma separated). */
export async function receiveUnitAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const photoUploadIds = str(fd, "photoUploadIds")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return runAdminAction(
    (admin) =>
      receiveUnit(admin, {
        warehouseItemId: str(fd, "warehouseItemId"),
        weightG: str(fd, "weightG"),
        qcStatus: str(fd, "qcStatus"),
        qcNotes: optStr(fd, "qcNotes"),
        boxRemoved: bool(fd, "boxRemoved"),
        photoUploadIds,
      }),
    { paths: PATHS },
  );
}

export async function setUnitStatusAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  return runAdminAction((admin) => setUnitStatus(admin, { warehouseItemId: str(fd, "warehouseItemId"), status: str(fd, "status"), note: str(fd, "note") }), { paths: PATHS });
}
