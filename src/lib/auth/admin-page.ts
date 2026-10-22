import "server-only";
import { redirect } from "next/navigation";
import type { AdminSession } from "@/contracts/admin";
import { getAdminSession } from "./admin";

/** For admin pages and layouts: requireAdmin() semantics, redirecting to the login page instead of throwing. */
export async function requireAdminPage(): Promise<AdminSession> {
  const session = await getAdminSession();
  if (!session) redirect("/admin/login");
  return session;
}
