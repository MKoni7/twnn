# TESTING

Owner: test-engineer (integration, E2E, fixtures); commerce-engine owns engine unit tests; builders add unit tests for code they write. Handoff §56 gates: lint, typecheck, unit tests, integration tests, build.

## 1. Tooling

| Layer | Tool | Location | Runs against |
|---|---|---|---|
| Unit | Vitest | colocated `*.test.ts` in `src/` | Pure code |
| Integration | Vitest (separate config) | `tests/integration/` | Supabase local stack (Docker), migrated + seeded per run |
| E2E | Playwright (Chromium; mobile + desktop viewports) | `tests/e2e/` | `next build && next start` against Supabase local; Turnstile test keys; Resend mocked |
| Visual / exploratory | Claude in Chrome (orchestrator) | — | Local dev server, at UI milestones |

Scripts (defined in M1): `pnpm lint`, `pnpm typecheck`, `pnpm test` (unit), `pnpm test:integration`, `pnpm test:e2e`, `pnpm build`, `pnpm verify` (all of the above in order).

## 2. Unit test requirements

- **Engine (`src/domain`)**: 100% branch coverage. Must include every handoff example as a named fixture: FX (§18–19), acquisition (§20), rounding table (§25 + boundary rows in PRICING_ENGINE §5), reference prices (§26, PRICING_ENGINE table), savings bands (§28), standard logistics (§33), priority (§34), weights (§35, §37), volumetric (§38), hauls 1–3 (§29–32), freight allocation (§39), expected/actual profit (§40–41).
- Boundaries: acquisition exactly 15/40/80; raw 19.99/20.00/20.01; zero domestic; quantity > 1; largest-remainder sums; missing actuals → `incomplete`; USD formula never equals `USD × 1.0388`.
- **Status machine**: every legal transition succeeds, every other (from, to) pair fails with `ILLEGAL_TRANSITION`; derived customer label for mixed item states.
- **Contracts**: public DTO schemas reject private keys; input schemas reject price/total fields.

## 3. Integration test requirements

- RLS: with the anon key, `select` on every table returns 0 rows / permission error; inserts fail.
- Authorization: every admin action called without session / with non-admin user → `UNAUTHORIZED`, no DB change.
- Transactions: submit order request writes order, items, token hash, event atomically; injected failure leaves nothing.
- Snapshot immutability: change settings + reprice → existing orders' snapshots and totals unchanged; editing paid order snapshots is rejected by trigger.
- Token: correct token → view; wrong/revoked/other-order token → not found; regenerate revokes old.
- Batch → warehouse → haul propagation with split orders (one order across two hauls).
- Import: CSV + XLSX fixtures (valid, warnings, malformed, 500 rows) → expected rows/issues; publish creates expected products.
- Rate limiter thresholds.

## 4. Leak-canary tests (security-critical)

Seed a supplier named `CANARY_SUPPLIER_7f3a`, source URL `https://canary.invalid/7f3a`, CNY cost `¥7777.77`, comparable retail `$8888.88`, internal note `CANARY_NOTE_7f3a`. Then fetch every public route's HTML (including RSC payload/flight data), every public action response, and the built client JS chunks; assert none contains any canary string or value. Runs in integration (responses) and E2E (rendered pages + network log).

## 5. E2E scenarios (grow per milestone)

1. Browse → filter → product page → select tier/size/colour → add to request → cart totals → submit → tracking page shows Request Submitted (+ email captured by mock).
2. Admin login → order → adjust quote → confirm → customer accepts via link → admin records payment → tracking shows Paid.
3. Tampering: modify cart localStorage prices / post forged action body with prices → server totals unchanged.
4. Wrong token / no token → 404; revoked token → 404.
5. Custom request with images; bad MIME and oversize rejected.
6. Batch → receive at warehouse → haul shipped → arrived → ready → completed → review submitted → admin approves → review visible.
7. Import 500-row fixture → review → publish → products visible on storefront.
8. Accessibility smoke: `@axe-core/playwright` on key pages, no serious/critical violations.

**Analytics in E2E.** PostHog is a no-op unless `NEXT_PUBLIC_POSTHOG_KEY` is set at build time, so E2E runs against `pnpm build:e2e` (fake key `phc_e2e_fake`, `NEXT_PUBLIC_POSTHOG_HOST=/ingest`), not `pnpm build`. `playwright.config.ts` starts `next start` with the key and `POSTHOG_PROXY_TARGET` blanked, so the `/ingest` proxy answers 404 and nothing reaches PostHog. Analytics specs intercept `/ingest` in the browser (`tests/support/posthog-capture.ts`, which also blocks `*.posthog.com` and undoes posthog-js's headless-browser detection). `analytics.spec.ts` fails with instructions if the running build lacks the fake key.

## 6. Milestone gates

A milestone is accepted only when, with output recorded in [PROGRESS.md](PROGRESS.md):
1. `pnpm verify` passes locally (lint, typecheck, unit, integration, build) and E2E for the milestone passes.
2. CI passes on the branch.
3. Acceptance criteria in [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) checked one by one.
4. UI milestones: visual inspection in a real browser (mobile + desktop widths).
5. Security-reviewer pass at **M1** (auth, RLS, env), **M4** (tokens, public inputs, pricing integrity), **M5** (uploads, import, SSRF), **M8** (full) — no open high/critical findings.

Failures are reported with the actual output; nothing is marked done on assumption.

## 7. Fixtures and data

`tests/fixtures/`: handoff numeric fixtures (`handoff-examples.ts`), import files, seed catalogue (synthetic, lawful, unbranded), images (small valid + malicious samples: wrong magic bytes, oversized, polyglot). Never use real customer data.
