// Zod 4 builds each object schema's fast-path parser with `new Function`, probing for support at schema
// construction; under our CSP (no 'unsafe-eval', D-D26) that probe is reported as a violation even though
// the throw is swallowed. `jitless` skips the probe. This module must be the FIRST import of every client
// entry that may evaluate a zod schema (ES modules evaluate imports in order), so the config is set before
// any schema is constructed. Client-only: server code keeps the JIT parsers.
//
// Zod keeps its config on `globalThis.__zod_globalConfig` and reuses an existing object there, so this sets
// the flag without importing zod: client bundles that never build a schema do not ship zod at all (D-D33).
// zod-jitless.test.ts checks that zod picks the flag up.
const g = globalThis as { __zod_globalConfig?: { jitless?: boolean } };
(g.__zod_globalConfig ??= {}).jitless = true;

export {};
