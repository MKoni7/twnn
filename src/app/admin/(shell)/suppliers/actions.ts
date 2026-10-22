"use server";

import { redirect } from "next/navigation";
import type { ActionResult } from "@/contracts/results";
import { runAdminAction } from "@/server/admin-action";
import { saveSupplier, setSupplierArchived } from "@/server/services/suppliers";
import { bool, nullNum, optStr, str } from "../../_lib/form";

type Prev = ActionResult<unknown> | null;

export async function saveSupplierAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const id = optStr(fd, "id");
  const result = await runAdminAction(
    (admin) =>
      saveSupplier(admin, {
        id,
        name: str(fd, "name"),
        platform: str(fd, "platform"),
        contact: optStr(fd, "contact"),
        url: optStr(fd, "url"),
        specialization: optStr(fd, "specialization"),
        reliability: nullNum(fd, "reliability"),
        processingSpeedDays: nullNum(fd, "processingSpeedDays"),
        domesticShippingNotes: optStr(fd, "domesticShippingNotes"),
        qualityNotes: optStr(fd, "qualityNotes"),
        notes: optStr(fd, "notes"),
      }),
    { paths: id ? [`/admin/suppliers/${id}`, "/admin/suppliers"] : ["/admin/suppliers"] },
  );
  if (result.ok && !id) redirect(`/admin/suppliers/${result.data.id}`);
  return result;
}

export async function archiveSupplierAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const id = str(fd, "id");
  return runAdminAction((admin) => setSupplierArchived(admin, { id, archived: bool(fd, "archived") }), {
    paths: [`/admin/suppliers/${id}`, "/admin/suppliers"],
  });
}
