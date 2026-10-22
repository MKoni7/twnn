import { resolve } from "node:path";
import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

// M1 AC6: import boundaries from docs/ARCHITECTURE.md §2 are enforced by ESLint.
const root = process.cwd();
let eslint: ESLint;

beforeAll(async () => {
  eslint = new ESLint({ cwd: root });
  // Warm up: the first lint loads the Next/TS config and parser (slow).
  await eslint.lintText("export const x = 1;\n", { filePath: resolve(root, "src/app/(store)/warmup.ts") });
}, 120_000);

async function restricted(filePath: string, code: string): Promise<string[]> {
  const [res] = await eslint.lintText(code, { filePath: resolve(root, filePath) });
  return res.messages.filter((m) => m.ruleId === "no-restricted-imports").map((m) => m.message);
}

const STORE_FILES = ["src/app/(store)/page.tsx", "src/components/store/product-card.tsx"];

describe("storefront / client code cannot import server-only modules", () => {
  const forbidden = [
    ["@/db", 'import { db } from "@/db";'],
    ["@/db/client", 'import { db } from "@/db/client";'],
    ["relative ../../db/schema", 'import { products } from "../../db/schema";'],
    ["@/server/admin/orders", 'import { listOrders } from "@/server/admin/orders";'],
    ["@/lib/env", 'import { serverEnv } from "@/lib/env";'],
    ["@/lib/auth/admin", 'import { requireAdmin } from "@/lib/auth/admin";'],
  ] as const;

  for (const file of STORE_FILES) {
    for (const [label, code] of forbidden) {
      it(`${file} importing ${label} fails`, async () => {
        const msgs = await restricted(file, `${code}\nexport const x = 1;\n`);
        expect(msgs.length).toBeGreaterThan(0);
      });
    }
  }

  for (const file of STORE_FILES) {
    it(`${file} importing @/lib/utils and @/server/public/* passes`, async () => {
      const code = 'import { cn } from "@/lib/utils";\nimport { listProducts } from "@/server/public/catalogue";\nexport const x = [cn, listProducts];\n';
      expect(await restricted(file, code)).toEqual([]);
    });
  }

  it("src/components/ui and src/lib/client are also blocked from @/db", async () => {
    expect((await restricted("src/components/ui/button.tsx", 'import { db } from "@/db";\nexport const x = db;\n')).length).toBeGreaterThan(0);
    expect((await restricted("src/lib/client/foo.ts", 'import { db } from "@/db/client";\nexport const x = db;\n')).length).toBeGreaterThan(0);
  });

  it("src/components/admin may not import @/db but may import @/server/admin", async () => {
    expect((await restricted("src/components/admin/orders-table.tsx", 'import { db } from "@/db";\nexport const x = db;\n')).length).toBeGreaterThan(0);
    expect(await restricted("src/components/admin/orders-table.tsx", 'import { listOrders } from "@/server/admin/orders";\nexport const x = listOrders;\n')).toEqual([]);
  });
});

describe("domain code is framework-free", () => {
  const file = "src/domain/pricing.ts";
  for (const [label, code] of [
    ["next/headers", 'import { headers } from "next/headers";'],
    ["react", 'import { useState } from "react";'],
    ["@/lib/env", 'import { serverEnv } from "@/lib/env";'],
    ["@/db", 'import { db } from "@/db";'],
    ["drizzle-orm", 'import { eq } from "drizzle-orm";'],
  ] as const) {
    it(`importing ${label} fails`, async () => {
      expect((await restricted(file, `${code}\nexport const x = 1;\n`)).length).toBeGreaterThan(0);
    });
  }

  it("importing @/contracts/money and decimal.js passes", async () => {
    const code = 'import { toCents } from "@/contracts/money";\nimport Decimal from "decimal.js";\nexport const x = [toCents, Decimal];\n';
    expect(await restricted(file, code)).toEqual([]);
  });
});

describe("contracts depend only on zod and each other", () => {
  const file = "src/contracts/orders.ts";
  it("importing @/lib/env fails", async () => {
    expect((await restricted(file, 'import { serverEnv } from "@/lib/env";\nexport const x = serverEnv;\n')).length).toBeGreaterThan(0);
  });
  it("importing @/db fails", async () => {
    expect((await restricted(file, 'import { db } from "@/db";\nexport const x = db;\n')).length).toBeGreaterThan(0);
  });
  it("importing zod and sibling contracts passes", async () => {
    const code = 'import { z } from "zod";\nimport { ORDER_STATUS } from "@/contracts/enums";\nexport const x = [z, ORDER_STATUS];\n';
    expect(await restricted(file, code)).toEqual([]);
  });
});
