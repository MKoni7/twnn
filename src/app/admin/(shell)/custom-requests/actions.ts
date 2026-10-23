"use server";

import type { ActionResult } from "@/contracts/results";
import { runAdminAction } from "@/server/admin-action";
import { convertCustomRequest, updateCustomRequest } from "@/server/services/custom-requests-admin";
import { optStr, str } from "../../_lib/form";

// Every action: requireAdmin() (inside runAdminAction) -> service (parses with the contract schema) -> audit -> revalidate.

type Prev = ActionResult<unknown> | null;

const paths = (fd: FormData) => {
  const id = str(fd, "id");
  return [...(/^[0-9a-f-]{36}$/i.test(id) ? [`/admin/custom-requests/${id}`] : []), "/admin/custom-requests", "/admin"];
};

export async function updateRequestAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  return runAdminAction((admin) => updateCustomRequest(admin, { id: str(fd, "id"), status: str(fd, "status"), adminNotes: optStr(fd, "adminNotes") }), { paths: paths(fd) });
}

export async function convertRequestAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  return runAdminAction((admin) => convertCustomRequest(admin, { id: str(fd, "id"), categoryId: optStr(fd, "categoryId") }), { paths: [...paths(fd), "/admin/products"], tags: ["catalogue"] });
}
