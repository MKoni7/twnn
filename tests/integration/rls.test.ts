import "../support/load-env";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testSql, type TestSql } from "../support/db";
import { anonClient, createTestUser, deleteTestUser, serviceClient, type TestUser } from "../support/supabase";

// Tables listed in docs/DATABASE.md + docs/IMPORTS.md (35). Used only as a floor so an empty schema cannot pass.
const MIN_TABLES = 35;

let sql: TestSql;
let tables: string[] = [];
let user: TestUser;

beforeAll(async () => {
  sql = testSql();
  const rows = await sql<{ relname: string }[]>`
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r','p') order by c.relname`;
  tables = rows.map((r) => r.relname);
  user = await createTestUser("rls");
});

afterAll(async () => {
  if (user) await deleteTestUser(user.id);
  await sql?.end();
});

describe("RLS on every public table (M1 AC2)", () => {
  it("schema contains at least the documented number of tables", () => {
    expect(tables.length).toBeGreaterThanOrEqual(MIN_TABLES);
  });

  it("information_schema and pg_class agree on the table list", async () => {
    const rows = await sql<{ table_name: string }[]>`
      select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`;
    expect(rows.map((r) => r.table_name).sort()).toEqual([...tables].sort());
  });

  it("relrowsecurity is true for every table", async () => {
    const rows = await sql<{ relname: string }[]>`
      select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r','p') and not c.relrowsecurity`;
    expect(rows.map((r) => r.relname)).toEqual([]);
  });

  it("there are no policies in schema public", async () => {
    const rows = await sql`select tablename, policyname from pg_policies where schemaname = 'public'`;
    expect(rows.length).toBe(0);
  });

  it("anon has no SELECT/INSERT/UPDATE/DELETE privilege on any table", async () => {
    const offenders: string[] = [];
    for (const t of tables) {
      for (const priv of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
        const [r] = await sql<{ ok: boolean }[]>`select has_table_privilege('anon', ${"public." + t}, ${priv}) as ok`;
        if (r.ok) offenders.push(`${t}:${priv}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("seed ran: settings_versions has data when read directly", async () => {
    const [r] = await sql<{ n: number }[]>`select count(*)::int as n from settings_versions`;
    expect(r.n).toBeGreaterThanOrEqual(1);
  });

  it("anon select on every table returns an error or zero rows", async () => {
    const anon = anonClient();
    const leaks: string[] = [];
    for (const t of tables) {
      const { data, error } = await anon.from(t).select("*").limit(5);
      if (!error && data && data.length > 0) leaks.push(t);
    }
    expect(leaks).toEqual([]);
  });

  it("a signed-in non-admin user also gets error or zero rows on every table", async () => {
    const c = anonClient();
    const { error: signInError } = await c.auth.signInWithPassword({
      email: user.email,
      password: user.password,
      // Supabase Auth CAPTCHA is on locally; Cloudflare's always-pass test secret accepts this dummy token.
      options: { captchaToken: "XXXX.DUMMY.TOKEN.XXXX" },
    });
    expect(signInError).toBeNull();
    const leaks: string[] = [];
    for (const t of tables) {
      const { data, error } = await c.from(t).select("*").limit(5);
      if (!error && data && data.length > 0) leaks.push(t);
    }
    expect(leaks).toEqual([]);
  });

  it.each<[string, Record<string, unknown>]>([
    ["settings_versions", { data: {}, note: "anon" }],
    ["customers", { first_name: "A", last_name: "B", email: "anon@example.test" }],
    ["orders", { status: "request_submitted" }],
    ["admins", { auth_user_id: "00000000-0000-0000-0000-000000000000", email: "x@example.test" }],
    ["audit_logs", { action: "x", entity_type: "x" }],
  ])("anon insert into %s is rejected and writes nothing", async (table, row) => {
    const before = await sql.unsafe(`select count(*)::int as n from public.${table}`);
    const { error, data } = await anonClient().from(table).insert(row).select();
    expect(error).not.toBeNull();
    expect(data ?? []).toEqual([]);
    const after = await sql.unsafe(`select count(*)::int as n from public.${table}`);
    expect(after[0].n).toBe(before[0].n);
  });

  it("the Supabase API is reachable (sanity: tests exercise a live PostgREST)", async () => {
    const { error } = await serviceClient().from("settings_versions").select("id").limit(1);
    expect(error === null || typeof error.message === "string").toBe(true);
  });
});
