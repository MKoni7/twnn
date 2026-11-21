# CLAUDE.md — China Sourcing Platform (twnn)

Request-and-quote sourcing commerce platform (catalogue → order request → quote → manual payment → purchasing batch → China warehouse → international haul → tracking). One Next.js + TypeScript app on Vercel with Supabase Postgres. **Lawful goods only.**

## The site is live
- Production is https://www.twnn.ca (live since 2026-11-08), with a production Supabase database. The build milestones M0 to M8 are finished; work now is post-launch maintenance (M9).
- **Pushing `main` deploys production.** Never push, deploy, or change the remote database without the owner's approval for that specific push or change.
- The blanket approval from 2026-10-22 ("build without stopping") ended with the build. Ask as the list under "Decisions and scope" says. Unattended runs use the `overnight` skill.
- `docs/OWNER_REPORT.md` predates the launch and is out of date. `docs/PROGRESS.md` is the current state.

## Start every session
1. Read the "Current state" and "Next step" sections of [`docs/PROGRESS.md`](docs/PROGRESS.md). Do not read its session log.
2. Read [`docs/PROJECT.md`](docs/PROJECT.md) only when the task touches the stack, locked rules or the doc map.
3. Load only the specialized docs the task needs.

`china_sourcing_platform_handoff.md` is the original business specification. **Never edit it** (a hook enforces this). Docs interpret it; [`docs/DECISIONS.md`](docs/DECISIONS.md) records every ruling that refines it. Grep DECISIONS.md for the id you need; do not read it whole.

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
- Ask the owner before: changing LOCKED rules, resolving OPEN items, paid services, destructive operations, any push to `main`, production deploys, remote database changes, final visual direction (ask for 2–3 reference sites first).

## Agents and ownership
Specialist subagents live in `.claude/agents/`; roles, file ownership and change control in [`docs/AGENTS.md`](docs/AGENTS.md). The main session (orchestrator) alone edits `docs/`, `CLAUDE.md`, `src/contracts/`, `src/components/ui/`, `.claude/`, CI, and makes commits. Use a subagent only when the task is large enough to need one; small fixes are done in the main session. Do not start parallel agents until the contracts they depend on are committed. Agent teams stay disabled.

## Commands
```
pnpm dev | pnpm lint | pnpm typecheck | pnpm test | pnpm build          # no Docker needed
pnpm test:integration | pnpm test:e2e | pnpm verify | pnpm db:start | pnpm db:reset   # need Docker (local Supabase)
pnpm build:e2e      # required before pnpm test:e2e
pnpm db:generate | pnpm db:migrate | pnpm db:seed      # local Supabase only
```
Docker Desktop is often not running. Run `docker ps` once. If it fails, run only the no-Docker commands, write in PROGRESS.md which checks were skipped, and move on. Do not try to repair Docker.

## Verification and Git
- A change is done only when the checks that cover it pass with recorded evidence ([`docs/TESTING.md`](docs/TESTING.md) §6). Report failures with real output; never claim unrun checks.
- Work on a short branch (`fix/topic` or `m9/topic`) and merge to local `main` when verified. No force-push and no history rewrites. (The one rewrite on 2026-11-08 was a one-time owner request.)
- Commits are authored with the repo-local `user.email` (the MKoni7 GitHub noreply address; Vercel Hobby rejects other authors). Do not change it. No Claude or AI attribution in commits or PRs.
- Never commit secrets or `.env*` (except `.env.example`) or real customer data.
- At the end of every session update the "Current state" and "Next step" sections of `docs/PROGRESS.md`, and add at most 5 lines to the session log. Keep PROGRESS.md under 80 lines: move older log entries to `docs/PROGRESS-ARCHIVE.md`.

## Code conventions
Next.js **16.4** (App Router, `cacheComponents` on): APIs differ from older versions — read the relevant guide in `node_modules/next/dist/docs/` before using a Next API (e.g. `src/proxy.ts` replaces `middleware.ts`; request-time data such as `cookies()` must sit under `<Suspense>` or the route must opt out of prerendering; see `01-app/01-getting-started/08-caching.md`).
TypeScript strict; money as integer cents/fen with `decimal.js` in `src/domain`; Zod for all inputs (`src/contracts`); `import "server-only"` in server code; respect import boundaries (ARCHITECTURE.md §2); match surrounding style and comment density.
