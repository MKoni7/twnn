import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchQueries } from "./query-watchdog";

function fakeClient() {
  const pending: { resolve: (v: unknown) => void }[] = [];
  const unsafe = vi.fn((_q: string) => {
    let resolve!: (v: unknown) => void;
    const p = new Promise((r) => (resolve = r));
    pending.push({ resolve });
    return p;
  });
  const begin = vi.fn(async (fn: (tx: { unsafe: typeof unsafe }) => unknown) => fn({ unsafe }));
  return { client: { unsafe, begin, options: { x: 1 } }, pending };
}

describe("watchQueries", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("does nothing for queries answered in time", async () => {
    const { client, pending } = fakeClient();
    const onStuck = vi.fn();
    const w = watchQueries(client, 1000, onStuck);
    void w.unsafe("select 1");
    pending[0]!.resolve([]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(onStuck).not.toHaveBeenCalled();
  });

  it("calls onStuck when a query gets no answer within the limit", async () => {
    const { client } = fakeClient();
    const onStuck = vi.fn();
    const w = watchQueries(client, 1000, onStuck);
    void w.unsafe("select 1");
    await vi.advanceTimersByTimeAsync(1000);
    expect(onStuck).toHaveBeenCalledTimes(1);
  });

  it("watches queries inside a transaction too, and passes other properties through", async () => {
    const { client } = fakeClient();
    const onStuck = vi.fn();
    const w = watchQueries(client, 1000, onStuck);
    expect(w.options.x).toBe(1);
    void w.begin((tx) => tx.unsafe("update t"));
    await vi.advanceTimersByTimeAsync(1000);
    expect(onStuck).toHaveBeenCalledTimes(1);
  });
});
