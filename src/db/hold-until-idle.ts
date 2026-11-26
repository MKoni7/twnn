// Vercel Fluid compute suspends a function instance once its requests have finished. Timers do not run while it
// is suspended, so postgres.js's idle_timeout never closes the pooled connections; the network path to the
// pooler goes stale meanwhile, and the next request that reuses such a connection waits for an answer that never
// comes until the function is killed (300 s). Seen on production 2026-11-19: page loads and publishes hung while
// the database was idle and the pooler showed the client connection as idle.
//
// The fix is the one @vercel/functions `attachDatabasePool` applies to pg pools (it does not support postgres.js):
// on every database use, register a promise with the request's waitUntil that settles only after the pool's idle
// timeout has passed, so the instance stays up until idle connections are closed and is suspended without any.

type RequestContext = { waitUntil?: (promise: Promise<unknown>) => void };

const REQUEST_CONTEXT = Symbol.for("@vercel/request-context");

/** The Vercel request context (what @vercel/functions getContext() reads); undefined outside Vercel. */
export function vercelRequestContext(): RequestContext | undefined {
  const holder = (globalThis as unknown as Record<symbol, { get?: () => RequestContext | undefined } | undefined>)[REQUEST_CONTEXT];
  return holder?.get?.();
}

/**
 * Returns a function to call on every database use. Each call (re)starts a hold of `holdMs` and hands it to the
 * current request's waitUntil; the previous hold is released, as the new one covers it. No-op without a context.
 */
export function createIdleHold(holdMs: number, getContext: () => RequestContext | undefined = vercelRequestContext): () => void {
  let current: { timer: ReturnType<typeof setTimeout>; release: () => void } | null = null;
  return function touch() {
    const ctx = getContext();
    if (!ctx?.waitUntil) return;
    if (current) {
      clearTimeout(current.timer);
      current.release();
      current = null;
    }
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const timer = setTimeout(() => {
      current = null;
      release();
    }, holdMs);
    current = { timer, release };
    ctx.waitUntil(held);
  };
}

/**
 * Second line of defence (seen again on production 2026-11-26: an action and a page load 20 s after the previous
 * request both hung to 300 s). The hold above is restarted when a query starts, not when its connection goes idle,
 * so a slower query can still leave an idle connection open across a suspension. The wall clock keeps running while
 * the instance is suspended (timers do not), so a gap longer than the idle timeout since the last database use means
 * the pooled connections may be stale: the caller then replaces the pool instead of reusing them.
 * Returns a function to call on every database use; it answers true when the pool should be replaced first.
 */
export function createStaleGuard(maxIdleMs: number, now: () => number = Date.now): () => boolean {
  let last: number | null = null;
  return function used() {
    const t = now();
    const stale = last !== null && t - last > maxIdleMs;
    last = t;
    return stale;
  };
}
