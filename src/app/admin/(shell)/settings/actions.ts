"use server";

import type { ActionResult } from "@/contracts/results";
import { runAdminAction } from "@/server/admin-action";
import { saveCategory } from "@/server/services/categories";
import { applyRepricing, saveSettings, saveShippingRoute } from "@/server/services/settings-admin";
import { bool, nullNum, optStr, num, str } from "../../_lib/form";
import { settingsFromForm } from "../../_lib/settings-form";

type Prev = ActionResult<unknown> | null;

/** Saves a NEW settings version. It is not applied to prices until the repricing preview is applied. */
export async function saveSettingsAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  return runAdminAction((admin) => saveSettings(admin, { data: settingsFromForm(fd), note: str(fd, "note") }), {
    tags: ["settings"],
    paths: ["/admin/settings", "/admin/settings/repricing"],
  });
}

export async function applyRepricingAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  return runAdminAction((admin) => applyRepricing(admin, { settingsVersionId: num(fd, "settingsVersionId") }), {
    tags: ["catalogue", "settings"],
    paths: ["/admin/settings/repricing", "/admin/products"],
  });
}

export async function saveCategoryAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  return runAdminAction(
    (admin) =>
      saveCategory(admin, {
        id: optStr(fd, "id"),
        parentId: optStr(fd, "parentId") ?? null,
        name: str(fd, "name"),
        slug: str(fd, "slug"),
        sortOrder: num(fd, "sortOrder") ?? 0,
        defaultWeightG: nullNum(fd, "defaultWeightG"),
        defaultBulkClass: optStr(fd, "defaultBulkClass") ?? null,
        active: bool(fd, "active"),
      }),
    { tags: ["catalogue"], paths: ["/admin/settings/categories"] },
  );
}

export async function saveRouteAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  return runAdminAction(
    (admin) =>
      saveShippingRoute(admin, {
        id: optStr(fd, "id"),
        name: str(fd, "name"),
        routeClass: str(fd, "routeClass"),
        active: bool(fd, "active"),
        notes: optStr(fd, "notes"),
      }),
    { paths: ["/admin/settings/routes"] },
  );
}
