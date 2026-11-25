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

## Setup
Runtimes: Node 24 (`.nvmrc`, `engines`), pnpm 12.14 (`packageManager`; `corepack enable` installs it). Docker Desktop only for the local Supabase stack.
After a fresh clone on any machine, set the repo-local author first (Vercel Hobby rejects other authors):
`git config user.email "$(git log -1 --format=%ae)"; git config user.name "$(git log -1 --format=%an)"` (the MKoni7 noreply address).
Windows (PowerShell):
```
corepack enable; pnpm install
pnpm dev                                        # no DB needed for UI-only work
# full local stack: start Docker Desktop, then
pnpm db:start; pnpm env:local; pnpm db:reset; pnpm dev
```
macOS:
```
brew install node@24 && corepack enable && pnpm install
pnpm dev
# full local stack: brew install --cask docker (start it), then
pnpm db:start && pnpm env:local && pnpm db:reset && pnpm dev
```

## Env vars
Names in `.env.example` (copy to `.env.local`; `pnpm env:local` fills the local Supabase values and generates seed admin credentials).
- Supabase (`DATABASE_URL`, `SUPABASE_*`, `NEXT_PUBLIC_SUPABASE_*`): local from `pnpm db:start`; production from the Supabase dashboard.
- Cloudflare R2 (`R2_*`, `NEXT_PUBLIC_ASSET_BASE_URL`): Cloudflare dashboard > R2.
- `ANTHROPIC_API_KEY`: console.anthropic.com. `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_REPLY_TO`: Resend dashboard.
- Turnstile keys: Cloudflare > Turnstile. Sentry / PostHog keys: their dashboards (optional).
- `CRON_SECRET`, `TOKEN_HASH_PEPPER`, `TOKEN_ENCRYPTION_KEY*`, `SEED_ADMIN_*`: generated secrets; production values live in Vercel env settings.
Production values are in Vercel (project `twnn`), never in the repo. Copy `.env.local` to the other machine by hand.

## Current state
_Updated 2026-11-25 on Moh's MacBook (Mac). Full detail: `docs/PROGRESS.md` "Current state" and "Next step"._
- Live at www.twnn.ca since 2026-11-08; M0–M8 done, now M9 post-launch maintenance on `main`.
- Latest live fix (2026-11-19): import hang root cause (769ae55, `src/db/hold-until-idle.ts`).
- In progress: storefront redesign, **mock only, not live**. Read `docs/design/REDESIGN.md` first; mock `docs/design/redesign-mock.html` (published copy https://claude.ai/artifact/QBcK5GbejLTp5J7RmykSH5); brand brief `PRODUCT.md`; clothing-line ideas `docs/BRAND_IDEAS.md` (mockups: https://claude.ai/artifact/BkXsK31YhTPBDBsoDNAM8n).
- Mock slide 3 now has a test 3D sneaker: a sneaker model (CC BY, credited in the mock footer), `docs/design/models/` (.glb + .b64.txt) (artifacts don't serve .glb, so the page decodes base64). 14 free alternatives: https://claude.ai/artifact/YVkjKzGdjvwe8CTDX6M9Ti. Test only.
- Mock catalogue has two layouts (switch above the mock): "Full shop" for the sourcing catalogue (many items; filters, sort, pages) and "Collection", saved for the owner's own clothing line in `docs/design/COLLECTION_TEMPLATE.md` + `docs/design/templates/collection-catalogue.html`. Hero heading "Best sellers" needs real request counts before it goes live (no fake statistics).
- Redesign next: owner reviews mock, picks a logo and a test shoe from the list; then build on `m9/redesign`.
- Model workflow: download a Sketchfab model through Chrome (signed in), compress with `npx -y @gltf-transform/cli@4.0.10 optimize ... --compress meshopt --texture-compress webp` (allowed on the Mac in `.claude/settings.local.json`; add the same rule on Windows), check the material and node orientation before use.
- Brand rule (owner, 2026-11-24): twnn and the clothing line are separate from Car Cave / Auto Cave; no tie-ins in brand work.
- Open: review page doesn't refresh after publish; CI on `main` fails on 4 mobile shop-filter e2e tests; Dependabot preview builds fail; owner actions in PROGRESS "Next step" 1; test draft "Pullover Tracksuit Set" on production to delete.
- Branch `m9/mac-setup` holds the Mac setup docs and the redesign docs (not merged into `main`). All 19 old local branches are merged into `main` (several point at pre-rewrite history): never push them.
- Gotchas: pushing `main` deploys production (ask first). E2E needs `pnpm build:e2e`. Never run two DB test suites at once (`.db-test.lock`).
