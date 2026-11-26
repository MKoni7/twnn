// Last line of defence against a dead database connection (2026-11-26: after a publish, the review page's refresh
// waited 38 s on one while the pool was in active use, so the idle-gap guard in hold-until-idle.ts could not see it).
// A query on a dead socket never gets an answer and waits for Vercel's 300 s kill. The watchdog gives every query
// drizzle sends a time limit; when one is exceeded, `onStuck` replaces the pool (ending the old one destroys its
// sockets, which fails the stuck query at once), so the page or action can retry on fresh connections.
//
// It wraps `unsafe` (every drizzle query, inside or outside a transaction) and `begin` (to wrap the transaction's own
// client). postgres.js starts a query when it is first awaited; drizzle sets `.values()` synchronously right after
// `unsafe` returns, before the query actually runs, so watching it here does not change what runs.

type Thenable = { then: (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) => unknown };
type Client = { unsafe: (...a: unknown[]) => unknown; begin: (...a: unknown[]) => unknown };

export function watchQueries<T extends object>(client: T, limitMs: number, onStuck: () => void): T {
  return new Proxy(client, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver) as unknown;
      if (prop === "unsafe" && typeof value === "function") {
        return (...args: unknown[]) => {
          const query = (value as Client["unsafe"]).apply(target, args) as Thenable;
          const timer = setTimeout(onStuck, limitMs);
          const clear = () => clearTimeout(timer);
          query.then(clear, clear);
          return query;
        };
      }
      if (prop === "begin" && typeof value === "function") {
        return (...args: unknown[]) => {
          const at = args.findIndex((a) => typeof a === "function");
          if (at >= 0) {
            const fn = args[at] as (tx: object) => unknown;
            args[at] = (tx: object) => fn(watchQueries(tx, limitMs, onStuck));
          }
          return (value as Client["begin"]).apply(target, args);
        };
      }
      return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
}
