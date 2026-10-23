import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Import boundaries (docs/ARCHITECTURE.md §2). Patterns use gitignore syntax and
// match both alias (`@/db/x`) and relative (`../../db/x`) specifiers.
const DB = { group: ["**/db", "**/db/**"], message: "Database access is server-only (src/server/**)." };
const SERVER_ADMIN = {
  group: ["**/server/admin", "**/server/admin/**"],
  message: "Admin queries must never reach storefront or client code.",
};
// Everything in src/lib is server-only except utils.ts and lib/client/**.
const LIB_SERVER = {
  group: ["@/lib/*", "!@/lib/utils", "!@/lib/client", "!@/lib/client/**"],
  message: "Server-only lib module. Client-safe helpers live in src/lib/client/.",
};
const FRAMEWORK = {
  group: ["next", "next/**", "react", "react/**", "react-dom", "react-dom/**", "postgres", "drizzle-orm", "drizzle-orm/**"],
  message: "Domain and contract code is framework-free.",
};
const APP_LAYERS = {
  group: ["**/server", "**/server/**", "**/lib", "**/lib/**", "**/app/**", "**/components/**"],
  message: "Domain code may import only src/contracts and decimal.js.",
};

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["src/app/(store)/**", "src/app/order/**", "src/components/store/**", "src/components/ui/**", "src/lib/client/**"],
    rules: { "no-restricted-imports": ["error", { patterns: [DB, SERVER_ADMIN, LIB_SERVER] }] },
  },
  {
    // Storefront Server Actions run on the server ("use server"): they may use server-only
    // lib helpers (request IP, etc.) but still never touch the database or admin queries.
    files: ["src/app/(store)/**/actions.ts", "src/app/order/**/actions.ts"],
    rules: { "no-restricted-imports": ["error", { patterns: [DB, SERVER_ADMIN] }] },
  },
  {
    files: ["src/components/admin/**"],
    rules: { "no-restricted-imports": ["error", { patterns: [DB] }] },
  },
  {
    files: ["src/domain/**"],
    rules: { "no-restricted-imports": ["error", { patterns: [DB, FRAMEWORK, APP_LAYERS] }] },
  },
  {
    files: ["src/contracts/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            DB,
            FRAMEWORK,
            { group: ["@/*", "!@/contracts", "!@/contracts/**", "../*"], message: "Contracts depend only on zod and each other." },
          ],
        },
      ],
    },
  },
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
  globalIgnores([".next/**", "out/**", "build/**", "coverage/**", "playwright-report/**", "test-results/**", "next-env.d.ts", "supabase/**", ".claude/**"]),
]);

export default eslintConfig;
