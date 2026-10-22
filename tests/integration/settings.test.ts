import "../support/load-env";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, SettingsSchema } from "@/contracts/settings";
import { testSql, type TestSql } from "../support/db";

let sql: TestSql;
beforeAll(() => {
  sql = testSql();
});
afterAll(async () => {
  await sql?.end();
});

describe("settings_versions (M1 AC4)", () => {
  it("row 1 deep-equals DEFAULT_SETTINGS and parses with SettingsSchema", async () => {
    const [row] = await sql<{ id: string; data: unknown }[]>`select id, data from settings_versions where id = 1`;
    expect(row).toBeDefined();
    expect(row.data).toEqual(DEFAULT_SETTINGS);
    expect(SettingsSchema.safeParse(row.data).success).toBe(true);
  });

  it("UPDATE of a settings version is rejected and leaves data unchanged", async () => {
    await expect(sql`update settings_versions set note = 'tamper' where id = 1`).rejects.toThrow();
    await expect(sql`update settings_versions set data = '{}'::jsonb where id = 1`).rejects.toThrow();
    const [row] = await sql<{ data: unknown }[]>`select data from settings_versions where id = 1`;
    expect(row.data).toEqual(DEFAULT_SETTINGS);
  });

  it("DELETE of a settings version is rejected", async () => {
    await expect(sql`delete from settings_versions where id = 1`).rejects.toThrow();
    const [r] = await sql<{ n: number }[]>`select count(*)::int as n from settings_versions where id = 1`;
    expect(r.n).toBe(1);
  });

  it("TRUNCATE of settings_versions is rejected or leaves rows intact", async () => {
    await sql`truncate settings_versions`.catch(() => undefined);
    const [r] = await sql<{ n: number }[]>`select count(*)::int as n from settings_versions where id = 1`;
    expect(r.n).toBe(1);
  });

  it("INSERT of a new version works and the new row is itself immutable", async () => {
    const next = { ...DEFAULT_SETTINGS, quotes: { expiryDays: 9 } };
    const [row] = await sql<{ id: string }[]>`
      insert into settings_versions (data, note) values (${sql.json(next)}, 'integration test') returning id`;
    expect(Number(row.id)).toBeGreaterThan(1);
    await expect(sql`update settings_versions set note = 'x' where id = ${row.id}`).rejects.toThrow();
    await expect(sql`delete from settings_versions where id = ${row.id}`).rejects.toThrow();
  });
});

describe("audit_logs is insert-only (M1 AC4)", () => {
  it("INSERT works; UPDATE and DELETE are rejected", async () => {
    const [row] = await sql<{ id: string }[]>`
      insert into audit_logs (action, entity_type, entity_id) values ('test.insert_only', 'test', 'x') returning id`;
    await expect(sql`update audit_logs set action = 'tamper' where id = ${row.id}`).rejects.toThrow();
    await expect(sql`delete from audit_logs where id = ${row.id}`).rejects.toThrow();
    const [r] = await sql<{ action: string }[]>`select action from audit_logs where id = ${row.id}`;
    expect(r.action).toBe("test.insert_only");
  });
});
