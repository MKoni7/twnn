"use server";

import type { ActionResult } from "@/contracts/results";
import { runAdminAction } from "@/server/admin-action";
import { deleteCustomerPii, mergeCustomers, updateCustomer } from "@/server/services/customers-admin";
import { bool, optStr, str } from "../../_lib/form";

type Prev = ActionResult<unknown> | null;

const paths = (fd: FormData) => {
  const id = str(fd, "id") || str(fd, "sourceId");
  return [...(/^[0-9a-f-]{36}$/i.test(id) ? [`/admin/customers/${id}`] : []), "/admin/customers"];
};

export async function updateCustomerAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  return runAdminAction(
    (admin) =>
      updateCustomer(admin, {
        id: str(fd, "id"),
        firstName: str(fd, "firstName"),
        lastName: str(fd, "lastName"),
        email: str(fd, "email"),
        phone: str(fd, "phone"),
        preferredContact: str(fd, "preferredContact"),
        instagram: optStr(fd, "instagram"),
        notes: optStr(fd, "notes"),
      }),
    { paths: paths(fd) },
  );
}

/** Merges the customer on this page (source) INTO the chosen target: a typed id wins over the radio choice. */
export async function mergeCustomersAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const target = str(fd, "targetIdManual") || str(fd, "targetId");
  return runAdminAction((admin) => mergeCustomers(admin, { sourceId: str(fd, "sourceId"), targetId: target }), {
    paths: [...paths(fd), ...(/^[0-9a-f-]{36}$/i.test(target) ? [`/admin/customers/${target}`] : []), "/admin/orders", "/admin/custom-requests"],
  });
}

export async function deletePiiAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  return runAdminAction((admin) => deleteCustomerPii(admin, { id: str(fd, "id"), confirm: bool(fd, "confirm") }), { paths: [...paths(fd), "/admin/orders", "/admin/custom-requests"], tags: ["reviews"] });
}
