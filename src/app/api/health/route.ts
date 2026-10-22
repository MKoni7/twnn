import "server-only";
import { connection } from "next/server";
import { sql } from "@/db/client";

const headers = { "Cache-Control": "no-store" };

/** Liveness + DB connectivity. Intentionally returns no details. */
export async function GET() {
  await connection(); // always request-time
  try {
    await sql`select 1`;
    return Response.json({ ok: true }, { headers });
  } catch {
    return Response.json({ ok: false }, { status: 503, headers });
  }
}
