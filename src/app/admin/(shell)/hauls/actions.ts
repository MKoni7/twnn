"use server";

import { redirect } from "next/navigation";
import type { ActionResult } from "@/contracts/results";
import { runAdminAction } from "@/server/admin-action";
import { createHaul, transitionHaul, updateHaul, updateHaulUnits } from "@/server/services/hauls-admin";
import { bool, nullNum, nullStr, optStr, str } from "../../_lib/form";

type Prev = ActionResult<unknown> | null;

const haulPaths = (id: string) => [`/admin/hauls/${id}`, "/admin/hauls", "/admin/warehouse", "/admin/orders", "/admin"];

/** Checked boxes named `unit` carry warehouse unit ids. */
const unitIds = (fd: FormData): string[] => fd.getAll("unit").filter((v): v is string => typeof v === "string" && v.length > 0);

export async function createHaulAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const result = await runAdminAction((admin) => createHaul(admin, { routeId: str(fd, "routeId"), code: optStr(fd, "code"), warehouseItemIds: unitIds(fd) }), {
    paths: ["/admin/hauls", "/admin/warehouse", "/admin"],
  });
  if (result.ok) redirect(`/admin/hauls/${result.data.id}`);
  return result;
}

export async function haulUnitsAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const haulId = str(fd, "haulId");
  return runAdminAction((admin) => updateHaulUnits(admin, { haulId, action: str(fd, "action"), warehouseItemIds: unitIds(fd) }), { paths: haulPaths(haulId) });
}

/** Service lines: `service.{i}.name` / `service.{i}.amount`; their currency is always the haul's. */
export async function updateHaulAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const currency = str(fd, "costCurrency");
  const services: unknown[] = [];
  for (let i = 0; i < 20; i++) {
    const name = str(fd, `service.${i}.name`);
    const amount = str(fd, `service.${i}.amount`);
    if (!name && !amount) continue;
    services.push({ name, amount, currency });
  }
  const id = str(fd, "id");
  return runAdminAction(
    (admin) =>
      updateHaul(admin, {
        id,
        costCurrency: currency,
        initialFreight: nullStr(fd, "initialFreight"),
        refund: nullStr(fd, "refund"),
        actualFxToCadRate: nullStr(fd, "actualFxToCadRate"),
        lengthCm: nullStr(fd, "lengthCm"),
        widthCm: nullStr(fd, "widthCm"),
        heightCm: nullStr(fd, "heightCm"),
        actualWeightG: nullNum(fd, "actualWeightG"),
        chargeableWeightG: nullNum(fd, "chargeableWeightG"),
        trackingNumber: optStr(fd, "trackingNumber"),
        carrierTrackingUrl: optStr(fd, "carrierTrackingUrl"),
        otherDirectCosts: nullStr(fd, "otherDirectCosts"),
        notes: optStr(fd, "notes"),
        services,
      }),
    { paths: haulPaths(id) },
  );
}

export async function transitionHaulAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const id = str(fd, "id");
  return runAdminAction((admin) => transitionHaul(admin, { id, to: str(fd, "to"), sendEmail: bool(fd, "sendEmail") }), { paths: haulPaths(id) });
}
