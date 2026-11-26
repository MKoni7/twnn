import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createIdleHold, createStaleGuard } from "./hold-until-idle";

describe("createIdleHold", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("does nothing outside a request context", () => {
    const touch = createIdleHold(1000, () => undefined);
    expect(() => touch()).not.toThrow();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps the request alive until the hold has passed", async () => {
    const held: Promise<unknown>[] = [];
    const touch = createIdleHold(1000, () => ({ waitUntil: (p) => held.push(p) }));
    touch();
    expect(held).toHaveLength(1);
    let settled = false;
    void held[0]!.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBe(true);
  });

  it("restarts the hold on each use and releases the previous one", async () => {
    const held: Promise<unknown>[] = [];
    const touch = createIdleHold(1000, () => ({ waitUntil: (p) => held.push(p) }));
    touch();
    await vi.advanceTimersByTimeAsync(600);
    touch();
    const state = [false, false];
    void held[0]!.then(() => (state[0] = true));
    void held[1]!.then(() => (state[1] = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(state).toEqual([true, false]);
    await vi.advanceTimersByTimeAsync(999);
    expect(state[1]).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(state[1]).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("createStaleGuard", () => {
  it("is fresh on first use and while uses are close together", () => {
    let t = 0;
    const used = createStaleGuard(10_000, () => t);
    expect(used()).toBe(false);
    t = 9_000;
    expect(used()).toBe(false);
    t = 19_000;
    expect(used()).toBe(false);
  });

  it("reports stale after a gap longer than the idle timeout, then counts from that use", () => {
    let t = 0;
    const used = createStaleGuard(10_000, () => t);
    used();
    t = 20_000; // e.g. a suspended instance: timers froze, the clock did not
    expect(used()).toBe(true);
    t = 21_000;
    expect(used()).toBe(false);
  });
});
