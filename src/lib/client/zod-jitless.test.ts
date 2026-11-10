import { describe, expect, it, vi } from "vitest";

describe("zod-jitless", () => {
  it("sets jitless before zod loads, and zod honours it (D-D26, D-D33)", async () => {
    vi.resetModules();
    delete (globalThis as { __zod_globalConfig?: unknown }).__zod_globalConfig;
    await import("./zod-jitless");
    const { z } = await import("zod");
    expect(z.config().jitless).toBe(true);
  });

  it("keeps settings zod already holds when zod loaded first", async () => {
    vi.resetModules();
    const { z } = await import("zod");
    z.config({ customError: undefined });
    await import("./zod-jitless");
    expect(z.config().jitless).toBe(true);
  });
});
