# CLAUDE.md — China Sourcing Platform

Request-and-quote sourcing commerce platform (catalogue → order request → quote → manual payment → purchasing batch → China warehouse → international haul → tracking). One Next.js + TypeScript app on Vercel with Supabase Postgres. **Lawful goods only.**

## Start every session
1. Read [`docs/PROJECT.md`](docs/PROJECT.md) (purpose, locked stack, non-negotiables, doc map).
2. Read [`docs/PROGRESS.md`](docs/PROGRESS.md) to see where work stopped and what's next.
3. Load only the specialized docs your task needs (map in PROJECT.md).

`china_sourcing_platform_handoff.md` is the original business specification. **Never edit it** (a hook enforces this). Docs interpret it; [`docs/DECISIONS.md`](docs/DECISIONS.md) records every ruling that refines it.

## Non-negotiables (details in PROJECT.md / SECURITY.md)
- No customer accounts; order access only via hashed, revocable token — never by order number.
- Server recomputes all money through `src/domain`; client-sent prices/totals/admin fields are ignored.
- Supplier, cost, margin and customer data never reach public payloads, bundles, analytics or logs.
- Orders snapshot pricing inputs; settings are versioned; history never changes.
- Purchasing batches ≠ hauls; fulfillment tracked per order item.
- Two authorization levels only: `public`, `admin`. `requireAdmin()` in every admin entry point.
- Selling price rounds **up** (D-01). No fake UI, reviews or statistics.

## Decisions and scope
- Statuses: LOCKED / APPROVED / PROPOSED / OPEN / DEFERRED (PROJECT.md). Never turn an assumption into a rule silently — record it in DECISIONS.md and label it.
- Ask the owner before: changing LOCKED rules, resolving OPEN items, paid services, destructive operations, production deploys, final visual direction (ask for 2–3 reference sites first).

## Agents and ownership
Specialist subagents live in `.claude/agents/`; roles, file ownership and change control in [`docs/AGENTS.md`](docs/AGENTS.md). The main session (orchestrator) alone edits `docs/`, `CLAUDE.md`, `src/contracts/`, `src/components/ui/`, `.claude/`, CI, and makes commits. Do not start parallel agents until that milestone's contracts are committed. Agent teams stay disabled.

## Commands (available from M1)
```
pnpm dev | pnpm lint | pnpm typecheck | pnpm test | pnpm test:integration | pnpm test:e2e | pnpm build | pnpm verify
pnpm db:generate | pnpm db:migrate | pnpm db:seed      # local Supabase only (supabase start; needs Docker)
```

## Verification and Git
- A milestone is done only when its acceptance criteria in [`docs/IMPLEMENTATION_PLAN.md`](docs/IMPLEMENTATION_PLAN.md) pass with recorded evidence ([`docs/TESTING.md`](docs/TESTING.md) §6). Report failures with real output; never claim unrun checks.
- Branch per milestone (`m{n}/topic`), checkpoint commit + tag per accepted milestone, no force-push, no history rewrites, no deploys or remote DB changes without authorization ([`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) §3).
- Never commit secrets or `.env*` (except `.env.example`) or real customer data.
- Update `docs/PROGRESS.md` at the end of every working session so another session can resume.

## Code conventions
Next.js **16.4** (App Router, `cacheComponents` on): APIs differ from older versions — read the relevant guide in `node_modules/next/dist/docs/` before using a Next API (e.g. `src/proxy.ts` replaces `middleware.ts`; request-time data such as `cookies()` must sit under `<Suspense>` or the route must opt out of prerendering; see `01-app/01-getting-started/08-caching.md`).
TypeScript strict; money as integer cents/fen with `decimal.js` in `src/domain`; Zod for all inputs (`src/contracts`); `import "server-only"` in server code; respect import boundaries (ARCHITECTURE.md §2); match surrounding style and comment density.
