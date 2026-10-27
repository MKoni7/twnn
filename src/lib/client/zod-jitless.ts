import { z } from "zod";

// Zod 4 builds each object schema's fast-path parser with `new Function`, probing for support at schema
// construction; under our CSP (no 'unsafe-eval', D-D26) that probe is reported as a violation even though
// the throw is swallowed. `jitless` skips the probe. This module must be the FIRST import of every client
// entry that evaluates a zod schema (ES modules evaluate imports in order), so the config is set before
// any schema is constructed. Client-only: server code keeps the JIT parsers.
z.config({ jitless: true });
