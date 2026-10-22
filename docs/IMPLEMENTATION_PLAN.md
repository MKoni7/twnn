# IMPLEMENTATION PLAN

Milestones are sequential gates; work inside a milestone may run in parallel per [AGENTS.md](AGENTS.md). **Definition of done (all milestones):** acceptance criteria met with evidence; `pnpm verify` + milestone E2E pass; CI green; UI checked in a browser where relevant; security gate passed where listed; [PROGRESS.md](PROGRESS.md) updated; checkpoint commit + tag. Gates detail: [TESTING.md §6](TESTING.md#6-milestone-gates).

---

## M0 — Architecture and documentation ✅ (this setup)

- **Scope:** docs set, CLAUDE.md, decisions, requirements matrix, agent configs, file-protection hook, ignore/editor rules.
- **Owner:** orchestrator.
- **Acceptance:** every handoff section mapped in REQUIREMENTS_MATRIX; handoff unchanged; all five agents load in a fresh Claude Code session with the configured models; hook blocks handoff edits.
- **Checkpoint:** commit on `setup/m0-docs`, tag `m0`.

---

## M1 — Foundation, infrastructure and schema

- **Prerequisites:** Docker Desktop and pnpm installed (owner); M0 merged.
- **Owners:** orchestrator (scaffold, `src/contracts/**`, `src/components/ui/**`, ESLint/TS/CI config) → backend-builder (schema, migrations, RLS, seed, auth, env, lib adapters) ∥ test-engineer (test harness, RLS/auth integration tests).
- **Scope:**
  - Rename `master` → `main`. Scaffold Next.js (App Router, `src/`, TS strict, Tailwind, ESLint), shadcn/ui init with token-based provisional theme, Vitest, Playwright, `pnpm verify`.
  - ESLint import boundaries (ARCHITECTURE §2), `server-only` package.
  - `src/lib/env.ts` (Zod), `.env.example` completed.
  - Supabase CLI config (`supabase/`), local stack scripts.
  - Drizzle schema for **all** DATABASE.md tables, check constraints, sequences, triggers (updated_at, snapshot freeze, insert-only tables, category depth), RLS enable + no policies.
  - Seed: settings version 1 (handoff defaults), categories with default weights, shipping routes (EMS Preferential Line-XN etc.), one admin, synthetic lawful catalogue (~20 products incl. canary supplier).
  - Admin auth: login (Turnstile test keys), logout, `requireAdmin()`, proxy redirect (`src/proxy.ts`), empty admin shell with nav (only links to screens that exist; others hidden until built).
  - Adapters with interfaces: storage (R2 + local FS), email (Resend + console), Turnstile (real + test), rate limiter, logger; Sentry/PostHog wiring disabled without DSN/key.
  - `src/contracts/*` v1: enums, money, settings, engine signatures, public DTOs, inputs, results, analytics.
  - CI workflow, Dependabot, `.github/pull_request_template.md`.
- **Files:** `package.json`, `next.config.ts`, `tsconfig.json`, `eslint.config.mjs`, `vitest.config.ts`, `vitest.integration.config.ts`, `playwright.config.ts`, `supabase/config.toml`, `drizzle.config.ts`, `src/db/**`, `src/lib/**`, `src/contracts/**`, `src/app/admin/(auth)/login/**`, `src/proxy.ts`, `.github/**`.
- **Acceptance criteria:**
  1. `pnpm verify` passes on a clean clone after `supabase start`.
  2. Anon-key client gets 0 rows / denied on every table (integration test enumerates all tables from `information_schema`).
  3. Admin actions/pages reject: no session, non-admin authenticated user, inactive admin.
  4. Settings v1 matches PRICING_ENGINE §10 / SHIPPING_ENGINE §8 exactly; settings rows cannot be updated or deleted.
  5. App boots with missing optional integrations (Sentry/PostHog/R2/Resend) using local adapters; fails fast on missing required env.
  6. Storefront/client code importing `src/server/admin` or `src/db` fails lint.
- **Tests:** RLS, auth, settings immutability, env validation, lint boundary fixture.
- **Security gate:** security-reviewer on auth, RLS, env/secrets, proxy.
- **Checkpoint:** `m1` — "M1: foundation, schema, RLS and admin auth".

---

## M2 — Commerce engine

- **Prerequisites:** `src/contracts/engine.ts`, `money.ts`, `settings.ts` committed (M1 early step — may run in parallel with M1 schema work).
- **Owner:** commerce-engine; test-engineer reviews fixture coverage.
- **Scope:** `src/domain/{money,fx,pricing,shipping,profit}`: decimal helpers, branded conversions, `acquisitionCost`, `minimumProfit`, `recommendedPrice`, `roundSellingPrice`, `evaluateOverride`, `savingsIndicator`, `allocateDomesticFreight`, `usdQuoteToCad`, `resolveUnitWeight`, `standardLogisticsEstimate`, `standaloneEstimate`, `priorityShippingCharge`, `volumetricWeight`, `haulFinalFreight`, `allocateHaulCosts`, `expectedProfit`, `actualProfit`, each with `breakdown`.
- **Acceptance criteria:**
  1. Every handoff numeric example (TESTING §2 list) is a passing named test.
  2. 100% branch coverage of `src/domain` (excluding `orders`).
  3. No imports outside `src/contracts` and `decimal.js`; no floating-point arithmetic on money (lint rule / review).
  4. Allocation functions sum exactly to totals for randomized inputs (property tests).
- **Checkpoint:** `m2` — "M2: pricing, shipping and profit engine".

---

## M3 — Catalogue admin and storefront browsing

- **Prerequisites:** M1, M2. Contracts `public.ts` (product DTOs) frozen for the milestone.
- **Owners:** backend-builder (admin products/suppliers/categories/settings/repricing, image upload, `src/server/public` product queries) ∥ frontend-builder (home, shop, filters, search, product page, wishlist, How It Works) ∥ test-engineer (leak canaries, E2E browse).
- **Scope:** ADMIN Products, Suppliers, Settings (versions + repricing), Categories; STOREFRONT `/`, `/shop`, `/under-50`, `/product/[slug]`, `/wishlist`, `/how-it-works`; product image pipeline (public bucket).
- **Acceptance criteria:**
  1. Admin can create a product with 2 tiers, sources, variants, images; engine panel shows correct numbers; publishing enforces image/price/weight/brand-attestation rules.
  2. Storefront lists, filters (category, audience, price, size, verified), searches, and shows product pages with tier/size/colour/qty, availability, verified badge, standalone logistics, best-value note, confirmation note.
  3. Displayed price equals `current_price_cents` = engine output for the active settings version (or override).
  4. Settings change → preview lists affected tiers → apply updates storefront; no order rows change.
  5. Leak-canary suite passes on all storefront routes and client bundles.
  6. Lighthouse mobile ≥ 85 on shop + product page; axe no serious/critical.
- **Visual note:** provisional neutral theme; before finalizing storefront design (M8) ask owner for 2–3 reference sites.
- **Checkpoint:** `m3`.

---

## M4 — Vertical slice: request → quote → accept → pay → track

- **Prerequisites:** M3. Contracts `inputs.ts` (OrderRequestInput, AcceptQuoteInput, TrackLookupInput), `public.ts` (CartQuote, PublicOrderView), status machine committed.
- **Owners:** orchestrator (status machine tables) → backend-builder (services, admin Orders, tokens, emails, cron expiry) ∥ frontend-builder (cart, submission form, tracking page, accept, `/track`) ∥ test-engineer (E2E 1–4).
- **Scope:** cart (localStorage), `quoteCart`, `submitOrderRequest`, customer upsert, token issue/hash, tracking page, quote editing/revisions/adjustments, confirm quote, accept quote, record acceptance, record payment, cancel, regenerate/revoke token, Track Order lookup, Resend templates (`order_request_received`, `quote_confirmed`, `payment_received`, `tracking_link`) via adapter, quote-expiry cron, contact links.
- **Acceptance criteria:**
  1. E2E: browse → add 3 lines → submit → tracking page "Request Submitted" → admin adjusts & confirms → customer accepts → admin records payment → tracking "Paid".
  2. Forged prices/totals in client storage or action payload have no effect; server totals match engine.
  3. Wrong, missing, revoked, or other-order tokens → identical 404; order number alone never reveals data.
  4. Every status change writes `order_events` + `audit_logs` in-transaction; illegal transitions rejected.
  5. Quote revision accepted ≠ current → rejected; expiry cron moves stale quotes to `quote_expired`.
  6. Emails logged with idempotency; email failure leaves order intact.
  7. Tracking page sends `no-referrer`, `no-store`, `noindex`; telemetry contains no token.
- **Security gate:** tokens, public inputs, rate limiting, pricing integrity.
- **Checkpoint:** `m4` — first end-to-end working slice.

---

## M5 — Catalogue import, custom requests, customers

- **Prerequisites:** M4.
- **Owners:** backend-builder (import pipeline, custom-request admin, customers, upload handlers) ∥ frontend-builder (Request an Item form with image upload) ∥ test-engineer (import fixtures, upload abuse tests).
- **Scope:** IMPORTS.md complete; custom request submission + admin workflow + convert to product; customers list/profile/merge; private image pipeline.
- **Acceptance criteria:**
  1. 500-row CSV and XLSX fixtures parse with correct per-row issues; edit/fix/select/publish works; publish in chunks with progress.
  2. Import image URLs to private/loopback/metadata addresses are refused.
  3. Custom request with ≤6 images succeeds; wrong magic bytes, oversized, too many, and polyglot files are rejected; stored images have no EXIF.
  4. Customer records dedupe per D-26; profile metrics match underlying orders.
- **Security gate:** uploads, import parsing, SSRF.
- **Checkpoint:** `m5`.

---

## M6 — Purchasing batches, warehouse, hauls, profitability

- **Prerequisites:** M4 (paid orders), M2 allocation functions.
- **Owners:** backend-builder (services + admin screens) with commerce-engine support for any engine gaps; test-engineer (haul fixtures, propagation E2E).
- **Scope:** batches, supplier orders, actual costs + allocation, warehouse units/QC/photos, hauls with services/dims/weights/tracking, status propagation to items/orders + customer events + `status_update`/`haul_shipped`/`order_ready` emails, expected vs actual profit, completion freeze.
- **Acceptance criteria:**
  1. Hauls 1–3 entered as fixtures reproduce handoff totals and per-kg figures; allocations sum exactly.
  2. An order split across two batches and two hauls shows correct item statuses and progress line ("2 of 3 items…").
  3. Batch and haul remain independent (an item's batch never determines its haul).
  4. Completion stores actual profit; later batch/haul edits don't change it unless re-opened (audit-logged).
  5. Missing actual inputs → `incomplete` list shown, never silently estimated.
- **Checkpoint:** `m6`.

---

## M7 — Reviews, dashboard, analytics

- **Prerequisites:** M5, M6.
- **Owners:** backend-builder (moderation, dashboard queries, analytics reports) ∥ frontend-builder (review form on tracking page, review display, PostHog events) ∥ test-engineer.
- **Scope:** reviews end-to-end with photo approval copy; admin dashboard "needs attention today"; Analytics page (Postgres reports); PostHog events with sanitization and cookieless mode; `review_request` email.
- **Acceptance criteria:**
  1. Reviews only possible for items of completed orders via valid token; one per item; visible only after approval with "Verified Purchase".
  2. Dashboard counts equal direct SQL counts in tests.
  3. PostHog payloads (captured in E2E) contain only allowed properties; no token/PII/private data; admin routes send nothing.
- **Checkpoint:** `m7`.

---

## M8 — Hardening, design finalization, staging

- **Prerequisites:** M7; owner's 2–3 reference websites; owner authorization for staging accounts (free tiers).
- **Owners:** security-reviewer (full review) → builders fix; frontend-builder (final design system from approved direction); test-engineer (full regression, a11y, performance); orchestrator (staging setup per DEPLOYMENT.md).
- **Scope:** full security review and fixes; final storefront visual design; admin UX polish; full regression; staging (Vercel Preview + Supabase staging + R2 staging + Resend restricted) with manual migration workflow; launch checklist prepared for owner.
- **Acceptance criteria:**
  1. No open high/critical security findings.
  2. Full E2E suite passes against staging.
  3. Owner approves final visual direction.
  4. Launch checklist (DEPLOYMENT §9) complete except owner-provided items; **no production deploy without explicit approval.**
- **Checkpoint:** `m8`.
