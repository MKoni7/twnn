import "server-only";
import { and, eq } from "drizzle-orm";
import type { ZodType } from "zod";
import type { AdminSession } from "@/contracts/admin";
import { DomainError } from "@/contracts/results";
import { schema } from "@/db/client";
import { dec, toMinorHalfUp } from "@/domain/money";
import type { Executor } from "./pricing";

/** Thrown for invalid input; the action wrapper maps it to a VALIDATION result with field errors. */
export class InputError extends Error {
  constructor(
    message: string,
    readonly fieldErrors: Record<string, string[]> = {},
  ) {
    super(message);
    this.name = "InputError";
  }
}

/** Parses with a contract schema; every service parses its own input (never trusts the caller). */
export function parseInput<T>(schema: ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of result.error.issues) {
    const key = issue.path.join(".") || "_";
    (fieldErrors[key] ??= []).push(issue.message);
  }
  throw new InputError("Please correct the highlighted fields.", fieldErrors);
}

/**
 * Service-layer authorization (defence in depth behind requireAdmin() in the action): the session
 * must still map to an active admins row. Every mutating service calls this inside its transaction.
 */
export async function assertActiveAdmin(ex: Executor, admin: AdminSession): Promise<void> {
  const [row] = await ex
    .select({ id: schema.admins.id })
    .from(schema.admins)
    .where(and(eq(schema.admins.id, admin.adminId), eq(schema.admins.authUserId, admin.authUserId), eq(schema.admins.active, true)))
    .limit(1);
  if (!row) throw new DomainError("UNAUTHORIZED", "Authentication required.");
}

export async function writeAudit(
  ex: Executor,
  admin: AdminSession,
  entry: { action: string; entityType: string; entityId: string | null; before?: unknown; after?: unknown },
): Promise<void> {
  await ex.insert(schema.auditLogs).values({
    adminId: admin.adminId,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    before: entry.before ?? null,
    after: entry.after ?? null,
  });
}

/** Postgres error code through Drizzle's wrapper (DrizzleQueryError.cause). */
export function pgErrorCode(e: unknown): string | undefined {
  const err = e as { code?: unknown; cause?: { code?: unknown } } | null;
  const code = err?.code ?? err?.cause?.code;
  return typeof code === "string" ? code : undefined;
}

export function isUniqueViolation(e: unknown): boolean {
  return pgErrorCode(e) === "23505";
}

/** "12.50" CAD dollars (admin text) -> integer cents, half-up. */
export function cadTextToCents(text: string): number {
  return toMinorHalfUp(dec(text));
}

/** "130.00" CNY (admin text) -> integer fen, half-up. */
export function cnyTextToFen(text: string): number {
  return toMinorHalfUp(dec(text));
}

/** Integer minor units -> "12.50" for form fields. Display-only formatting. */
export function minorToText(minor: number | null | undefined): string {
  return minor == null ? "" : (minor / 100).toFixed(2);
}
