// Must be the FIRST import of every CLI entry (migrate, seed, reset, drizzle.config).
// 1. Loads .env.local when present (scripts run without the Next.js env loader).
// 2. Neutralizes the `server-only` guard, which throws outside a React Server
//    environment. This module is only ever imported by CLI scripts, never by the app.
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// A real file (not a data: URL) so drizzle-kit's CommonJS config loader can resolve it too.
const STUB = pathToFileURL(resolve(process.cwd(), "src/db/server-only-stub.cjs")).href;

const envFile = resolve(process.cwd(), ".env.local");
if (existsSync(envFile)) process.loadEnvFile(envFile);

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") {
      return { url: STUB, format: "commonjs", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
