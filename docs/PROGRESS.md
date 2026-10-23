# PROGRESS

Resume log. Update at the end of every working session: state, evidence, next step, blockers.

## Current state

- **Milestones:** M0 ✅ `m0`, M1 ✅ `m1`, M2 ✅ `m2`, M3 ✅ `m3`. M4 built and security-gated (PASS with Lows). M5 built except the import merge (branch `m5/import`). M7 review flow built. **M6 in progress — WIP commit; see "Resume point — M6 stopped mid-task" below.**
- **Branch:** `m1/foundation` (all work so far; `main` holds M0). Merge to `main` after M3 or at the next clean gate.
- **Owner directive (2026-10-22):** build the full site without stopping; all approvals pre-granted; delegated rulings recorded as D-D* in DECISIONS.md and listed for the owner at the end.
- **Local stack:** `pnpm db:start` (Docker) → `pnpm env:local` → `pnpm db:reset` → `pnpm dev`. Seed admin credentials are generated into `.env.local` (`SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`).

## Session log

### 2026-10-22 — M1 foundation + M2 engine

Done:
- Scaffold: Next.js 16.4 (App Router, cacheComponents; `src/proxy.ts` replaces middleware), TS strict, Tailwind 4, shadcn/ui, ESLint import boundaries, Vitest unit + integration configs, Playwright, CI, Dependabot, Supabase local config.
- Contracts v1 + M3/M4 inputs, public query signatures, status machine (`src/domain/orders`).
- backend-builder: 35 tables, CHECKs from contracts, triggers, RLS everywhere with no policies + revoked anon/authenticated privileges, idempotent seed (incl. leak canary), admin login/logout, adapters.
- commerce-engine: all 17 engine functions, 100% branch coverage.
- Security review M1: gate PASS (no High/Critical); Medium/Low fixes in progress (D-D14).

Verification evidence (M1): `pnpm lint` clean; `pnpm typecheck` clean; `pnpm test` 272 passed; `pnpm test:integration` 38 passed (RLS on 35/35 tables, 0 policies, anon denied everywhere; auth rejections; settings insert-only; schema triggers); `pnpm build` ok; `pnpm test:e2e` 18 passed (desktop + mobile: health, headers, redirects, generic login error, admin login/logout, non-admin rejected); `pnpm audit --prod` clean after moving shadcn to devDependencies.
Verification evidence (M2): 178 engine tests, every handoff example named; coverage 100% statements/branches/functions/lines of `src/domain/{money,fx,pricing,shipping,profit}`.

### 2026-10-22 (cont.) — M3 accepted, M4 built
Evidence: `pnpm test` 383 passed; `pnpm test:integration` 106 passed (at M4 commit); full `pnpm test:e2e` 138 passed / 0 failed (desktop + mobile; leak canaries over 29 routes incl. RSC payloads, actions and `.next/static`; storefront browse; axe a11y; admin auth + catalogue; order flow). Real 404 for every bad tracking link via proxy gate. Rulings D-D16, D-D17. Agents share the local DB using the `.db-test.lock` protocol.

### Resume point — M6 stopped mid-task (2026-10-23, usage limit)

M6 (purchasing batches, warehouse, hauls, profit) was being built by a backend-builder agent in the main checkout when the usage limit hit. Its work is committed as a **WIP commit** on `m1/foundation` (the commit after `efae6e7`, message starts "M6 WIP"). Base before M6: `efae6e7`.

**Done (code present, mostly tested):**
- Services: `src/server/services/batches-admin.ts` (batches, supplier-order grouping by primary supplier, actual costs, domestic allocation via engine, batch rate, transitions), `warehouse-admin.ts` (receive units: weight/QC/photos/box removed, latest weight → product), `hauls-admin.ts` (create from ready units, add/remove units, costs/services/FX/dims/volumetric/tracking, transitions with item/order propagation, close/re-open lock, `haul_shipped` email), `fulfillment-sync.ts` (item status propagation), `fulfillment-queries.ts` (admin reads + dashboard counts), `order-profit.ts` (actual profit via engine, completion freeze, `order.reopen_profit` audit), `fulfillment-inputs.ts` (admin-only schemas).
- Admin screens: `/admin/batches` (+ `[id]`), `/admin/warehouse`, `/admin/hauls` (+ `[id]`); nav links added; dashboard cards; order detail/actions extended (`orders/[number]/page.tsx`, `orders/actions.ts`, `orders-admin.ts`).
- `POST /api/uploads/warehouse-photo` (admin, private bucket); private file route extended for warehouse keys; `uploads.ts` gained the `warehouse` kind.
- Emails: `order-email.ts` handles `haul_shipped`, `order_ready`, `review_request`, `status_update` (templates.ts + test changed).
- Migrations: `0009_m6_warehouse_upload_kind.sql`, `0010_m6_closed_haul_lock.sql` (+ snapshots, journal); `src/db/schema/catalogue.ts` changed.
- Tests: `tests/integration/fulfillment.test.ts` (15 tests: hauls 1–3 fixtures, split order across two batches/hauls, independence, completion freeze + re-open, incomplete profit, warehouse QC, dashboard counts), unit tests `batches-admin.test.ts`, `fulfillment-sync.test.ts`.

**Check results at the WIP commit (run 2026-10-23):**
- `pnpm lint` — clean.
- `pnpm test` (unit) — 35 files, **408 passed**.
- `pnpm typecheck` — **1 error**: `tests/integration/fulfillment.test.ts(438,31)` — the test's `ship()` helper type doesn't include `"draft"`, so `ship(h, "draft")` (asserting that going back to draft is illegal) doesn't compile. Test-only; widen the helper's parameter type.
- `pnpm test:integration` — 11 files, **171 passed, 1 failed**: `fulfillment.test.ts > purchasing batches > groups by primary supplier, enforces quantities and rules, allocates domestic freight exactly` — line 567 expects a batch line's allocated domestic freight to be `null` when the item's actual unit cost is unknown, but got `250`. Either the service should leave the allocation empty until costs are known (what the test and D-P13 intend), or the test's expectation is wrong — decide by reading `batches-admin.ts` allocation-on-save logic.
- `pnpm build`, `pnpm test:e2e` — **not run** on this state.

**Half-finished / not started:**
- The agent's last note before stopping: "Real newlines inside the strings; I'll fix with Edit." — i.e. it was fixing broken string literals (likely in `src/lib/email/templates.ts`). Lint/typecheck/unit pass now, so verify the email templates render correctly (subjects/bodies, `\n` joins) before trusting them.
- `tests/e2e/fulfillment.spec.ts` (batch → receive → haul → arrived → ready → complete → review → approve → Verified Purchase on product page; TESTING §5.6) — **not written**.
- M6 acceptance criteria not yet formally verified end to end; no security review of M6 code.

**Next step:** resume the M6 backend-builder (or a fresh one with this note): fix the typecheck error and the failing allocation test, write `tests/e2e/fulfillment.spec.ts`, run `pnpm verify` + full `pnpm test:e2e` (using the `.db-test.lock` protocol), then squash/commit as "M6" and tag `m6` once AC1–AC5 pass.

**Other open items (unchanged by M6):**
- Import pipeline is on branch `m5/import` (worktree `.claude/worktrees/import-builder`, commit 48d6349, based on 0ca3cbb): merge after M6; its migration `0005_import_images` must be renumbered after `0010` (regenerate with `pnpm db:generate`); add nav link `/admin/imports` under Products.
- Security re-review Low follow-ups for backend (D-D22): omit item name from custom-request email, admin contact links use only the snapshot, reveal live link on demand with audit, review photo cache on takedown, fuller PII erasure, token key-version byte, order-level 0008 trigger test, token panel `hasEmail` uses `order.contactEmail`, check `window.location` use in `order-token-panel.tsx` during SSR, IPv6 /64 rate-limit keys.
- Frontend follow-up (agent stopped before starting): collapsible mobile filters (`<details>`), 44px breadcrumb links, remove the inline font workaround in `store-shell.tsx`.
- Remaining milestones: M7 analytics page + remaining dashboard checks; M8 (CSP, full security review, full regression, Lighthouse, merge to `main`).

### Resume point (2026-10-22, usage limit)
- Committed: M3 backend data layer, M3 storefront, M4 storefront flows (frontend only), contracts for M3/M4.
- In flight when paused: backend-builder doing M1 security fixes (cookies httpOnly/Secure, server-only SUPABASE_URL/ANON_KEY, Auth CAPTCHA, login limits, APP_ENV fail-closed, IP source, pepper, log scrubbing, db:generate fix) then M3 admin catalogue — its edits in src/lib, src/proxy.ts, src/app/admin, tests/support are uncommitted; verify (`pnpm verify`, `pnpm test:e2e`) before committing.
- Next: backend M4 services `@/server/services/public-orders` (PublicOrderActions) + admin Orders; check real 404 status on `/order/[n]` with a wrong token; then M5–M8 per IMPLEMENTATION_PLAN.

## Earlier log

### 2026-10-21 — M0: architecture, documentation, agents

Done:
- Full handoff review; architecture plan approved by owner with decisions D-01…D-04.
- Created `/docs` (PROJECT, ARCHITECTURE, DATABASE, SECURITY, PRICING_ENGINE, SHIPPING_ENGINE, ORDER_LIFECYCLE, ADMIN, STOREFRONT, API, IMPORTS, EMAIL, TESTING, DEPLOYMENT, AGENTS, IMPLEMENTATION_PLAN, REQUIREMENTS_MATRIX, DECISIONS, PROGRESS) and root `CLAUDE.md`.
- Configured agents in `.claude/agents/`: frontend-builder, backend-builder, commerce-engine, test-engineer (`sonnet`), security-reviewer (`opus`, read-only tools).
- `.claude/settings.json`: PreToolUse protection hook (`.claude/hooks/protect-files.mjs`) + deny rules for env-file reads, force-push, prod deploys and remote DB pushes. Agent teams not enabled.
- Repo tooling: `.gitignore`, `.gitattributes` (LF), `.editorconfig`, `.nvmrc` (24), `.env.example`.

Verification evidence:
- Handoff unchanged: `git hash-object` = HEAD blob `ab760ea9b31f7136a86065ce5f786e1c64943aa0`.
- Hook: 14/14 scripted cases pass (handoff writes blocked via Write/Edit/Bash/PowerShell, subagent writes to orchestrator paths blocked, reads and normal writes allowed, malformed input ignored). The hook also blocked a live shell command in this session that combined the handoff filename with a `>` redirect.
- Agents: a fresh headless Claude Code session (v2.1.306) loaded all five project agents with the intended tool lists; spawned `commerce-engine` reported `claude-sonnet-5-5` and `security-reviewer` reported `claude-opus-5-5`.
- Docs: automated check of all internal links and heading anchors, required-file presence, and that every referenced decision ID exists in DECISIONS.md — passing.
- Manual cross-check of every handoff section against the docs → [REQUIREMENTS_MATRIX.md](REQUIREMENTS_MATRIX.md). Engineering inventions not in the handoff are labelled APPROVED or PROPOSED in DECISIONS.md (D-05…D-28, D-P1…D-P10).

Open owner decisions: see [DECISIONS.md § Open](DECISIONS.md#open-business-decisions-do-not-implement-beyond-neutral-placeholders) (D-O1…D-O11). Visual references (D-O7) to be requested before the M8 design pass.

Next step: once Docker + pnpm are installed, start M1 on branch `m1/foundation` (orchestrator scaffolds and writes `src/contracts`, then backend-builder ∥ test-engineer; commerce-engine may start M2 once `src/contracts/engine.ts` is committed).
