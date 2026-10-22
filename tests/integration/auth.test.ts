import "../support/load-env";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DomainError } from "@/contracts/results";
import { authorizeAdminUser } from "@/lib/auth/admin";
import { testSql, type TestSql } from "../support/db";
import { requireEnv } from "../support/load-env";
import { createTestUser, deleteTestUser, serviceClient, type TestUser } from "../support/supabase";

let sql: TestSql;
let plain: TestUser;
let inactive: TestUser;

async function expectUnauthorized(p: Promise<unknown>) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect((err as DomainError).code).toBe("UNAUTHORIZED");
}

beforeAll(async () => {
  sql = testSql();
  plain = await createTestUser("plain");
  inactive = await createTestUser("inactive");
  await sql`insert into admins (auth_user_id, email, display_name, active)
            values (${inactive.id}, ${inactive.email}, 'Inactive Test', false)`;
});

afterAll(async () => {
  if (inactive) await sql`delete from admins where auth_user_id = ${inactive.id}`;
  if (plain) await deleteTestUser(plain.id);
  if (inactive) await deleteTestUser(inactive.id);
  await sql?.end();
});

describe("authorizeAdminUser (M1 AC3)", () => {
  it("rejects a null user id (no session)", async () => {
    await expectUnauthorized(authorizeAdminUser(null));
  });

  it("rejects an authenticated user with no admins row", async () => {
    await expectUnauthorized(authorizeAdminUser(plain.id));
  });

  it("rejects an unknown user id", async () => {
    await expectUnauthorized(authorizeAdminUser("00000000-0000-4000-8000-000000000000"));
  });

  it("rejects an inactive admin", async () => {
    await expectUnauthorized(authorizeAdminUser(inactive.id));
  });

  it("resolves the seeded active admin to an AdminSession", async () => {
    const email = requireEnv("SEED_ADMIN_EMAIL");
    const { data, error } = await serviceClient().auth.admin.listUsers({ perPage: 200 });
    expect(error).toBeNull();
    const authUser = data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    expect(authUser).toBeDefined();
    const session = await authorizeAdminUser(authUser!.id);
    expect(session.authUserId).toBe(authUser!.id);
    expect(session.email.toLowerCase()).toBe(email.toLowerCase());
    expect(typeof session.adminId).toBe("string");
  });

  it("an admin deactivated after the fact is rejected immediately", async () => {
    const u = await createTestUser("deactivate");
    try {
      await sql`insert into admins (auth_user_id, email, active) values (${u.id}, ${u.email}, true)`;
      await expect(authorizeAdminUser(u.id)).resolves.toMatchObject({ email: u.email });
      await sql`update admins set active = false where auth_user_id = ${u.id}`;
      await expectUnauthorized(authorizeAdminUser(u.id));
    } finally {
      await sql`delete from admins where auth_user_id = ${u.id}`;
      await deleteTestUser(u.id);
    }
  });
});
