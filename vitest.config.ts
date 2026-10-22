import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Unit tests: colocated *.test.ts under src/ (pure code, no database).
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    include: ["src/**/*.test.ts", "tests/unit/**/*.test.ts"],
    environment: "node",
    // `server-only` throws outside a React Server environment; stub it in tests.
    alias: { "server-only": fileURLToPath(new URL("./tests/support/empty.ts", import.meta.url)) },
    coverage: {
      provider: "v8",
      include: ["src/domain/**", "src/contracts/**"],
      exclude: ["**/*.test.ts"],
    },
  },
});
