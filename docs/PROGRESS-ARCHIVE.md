# PROGRESS archive

Older session-log entries moved out of PROGRESS.md (newest first).

### 2026-11-10 — overnight: PROGRESS fix, regression, shared-JS trim (D-D33), analytics beacon test

- PROGRESS Current state/Next step rewritten (site live, D-D31/D-D32 done, owner actions). Git check: the rewritten history **is** on origin (main = origin/main = d15a475, tags equal, 0 co-author lines).
- **Regression on d15a475 (Yupoo code):** lint ok; typecheck ok; unit 44 files / 576 passed; integration 14 files / 196 passed; `pnpm build` ok. First full e2e (8 workers) reached ~240/256 with no failures, then the Docker WSL VM stopped ("WSL update required" recovery loop, likely memory pressure; 16 GB box, another session building) and 9 mobile tests failed with `CONNECT_TIMEOUT 127.0.0.1:54322`; recovered with `docker desktop restart`. Use `--workers=4`. Docker Desktop lives at `%LOCALAPPDATA%\Programs\DockerDesktop\Docker Desktop.exe` (not Program Files).
- **D-D33 shared JS:** Sentry browser SDK loaded on demand only with a DSN (`src/instrumentation-client.ts`); analytics sanitizer uses zod-free `src/contracts/analytics-keys.ts` (+ test vs schemas); `zod-jitless` sets `globalThis.__zod_globalConfig.jitless` without importing zod (+ test). Measured from prerendered HTML script tags (local `pnpm build`): shared first-load JS on store pages **986 → 647 KiB raw, 309 → 204 KiB gzip**; home 323 → 217 KiB gz, product 327 → 222 KiB gz.
- **Analytics across full-page GET navigation:** verified working. posthog-js sends queued events with `sendBeacon` on `pagehide`, which Playwright `page.route` never sees (that is why the journey test prevents the submit). New e2e test records beacon bodies in the page and asserts `filter_used` (audience + search, no search text, no leaks) is sent on the real navigation.
- **Evidence after the changes:** unit 46 files / 579 passed; tsc + lint clean; full e2e (4 workers, build:e2e) 185 passed / 2 failed / 71 skipped, the 2 failures being the first version of the new test (it relied on page.route); the fixed test then passed on desktop + mobile (2 passed). Not pushed: see Next step 2.

### 2026-10-27 — product metadata in head (D-D30)

Branch `fix/product-metadata`: `generateStaticParams` prerenders the 48 newest products so title/description land in `<head>` (Lighthouse SEO 91 → fix); tests loosen the duplicate-noindex check and add raw-HTML head + admin-rename regressions. Evidence: lint/typecheck/unit 563 ok; build:e2e ok (18 product paths prerendered); full e2e 185 passed / 0 failed / 71 skipped. Fast-forwarded into `main`.

Older entries: [PROGRESS-ARCHIVE.md](PROGRESS-ARCHIVE.md).

### 2026-10-27 — M7 and M8 (local) finished

Analytics page merged (bded1fd); M7 tests (dashboard vs SQL, PostHog payloads, CSP, analytics smoke) c2b0c1b; tag `m7`. Security review PASS; Medium fixes (PostHog proxy as filtering Route Handler, flags off, `t` masking) and Lows merged c1401f9 (D-D28). CSP eval violation fixed with client-side Zod jitless; `q` dropped from analytics URLs (D-D29) 973198f. Final regression and Lighthouse as in Current state. Owner report written.

### 2026-10-27 — frontend follow-ups, PostHog fix, CSP

Frontend follow-ups committed (e79bc39; storefront-browse + a11y 52 passed, 156 on 3× repeat). PostHog `before_send` dropped `token`/`distinct_id`, so posthog-js discarded every event; fixed with a system-property allow-list (8732d7c; unit 541 passed). CSP without nonces because PPR rules them out (D-D26, e30b577; build ok, full e2e 140 passed / 0 failed). In flight: admin Analytics page (backend-builder, worktree), M7 PostHog-payload/dashboard/CSP tests (test-engineer). Owner item: posthog-js `cookieless_mode` (needs PostHog project setting; would revise D-O6).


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

### 2026-10-23 — M6 accepted (`m6`)

Done (on top of the M6 WIP commit a6a1e1f):
- Test fixes: `fulfillment.test.ts` `ship()` helper accepts `"draft"`; the unknown-cost allocation case now saves with `allocationMethod: "proportional"` (the service was right: the override had silently reverted to "equal").
- `tests/e2e/fulfillment.spec.ts` (TESTING §5.6): storefront request → admin quote/acceptance/payment → batch (create, add, start purchasing, rate, costs, ordered) → warehouse receive (weight, ready, box removed) → haul (costs, tracking, packing, shipped, in transit, arrived) → tracking page shows the tracking number + `haul_shipped` logged → mark ready → complete (actual figures stored) → customer review → pending not public → admin approve → product page shows it with Verified Purchase.
- Bugs the E2E found: `listBatches`/`listHauls`/unbatched-qty correlated subqueries rendered an unqualified `"id"` (500 on /admin/batches) — now name the outer table; `order-token-panel.tsx` read `window` during SSR — now `useSyncExternalStore`; `MobileMenu` (`usePathname`) outside `<Suspense>` broke `pnpm build` since efae6e7 — wrapped in site-header; admin shell now has a `<main>` landmark.
- Security gate (security-reviewer, M6 diff): PASS, 0 Critical/High/Medium. Lows fixed: closed-haul trigger checks old and new haul (0010 amended — unreleased; `pnpm db:reset` locally), warehouse upload treats a malformed/`null` Origin as cross-origin (403, not 500), carrier URL https-only in emails, closed batch is final, unit photos capped at 12, strict UUID guard on batch/haul detail pages. Rulings: D-D23. Info left as is: upload size pre-check relies on Content-Length (admin-only, rate-limited, platform body limit).
- E2E test maintenance: mobile product page has two "Add to request" buttons by design (sticky bar) → `.first()`; admin-catalogue source-save message wait raised to 15 s (flaked under parallel load).

Verification evidence (2026-10-23): `pnpm verify` exit 0 — lint clean, typecheck clean, unit 35 files / 408 passed, integration 11 files / 172 passed, build ok (48/48 pages); after the security fixes re-ran lint/typecheck/unit (408)/integration (172) green; full `pnpm test:e2e` 140 passed / 0 failed / 68 skipped (project-specific skips), desktop + mobile.


### 2026-10-23 (cont.) — import pipeline merged

`m5/import` (48d6349) merged into `m1/foundation`; its `0005_import_images` migration was dropped and regenerated as `0011_import_images` (identical SQL; default privileges from 0002 already revoke anon/authenticated on new tables); "Imports" added to the admin nav after Products. Evidence: lint/typecheck clean; unit 39 files / 533 passed; integration 12 files / 181 passed; build ok (53/53); full `pnpm test:e2e` 140 passed / 0 failed. The worktree `.claude/worktrees/import-builder` can be removed.

Open items: see "Next step" at the top.

### 2026-10-23 (cont.) — D-D22: custom-request email without item name

`customRequestReceived` no longer takes or echoes the free-text item name; the email shows only the reference (D-D22). Unit test now checks first-name escaping; the integration test asserts the item name is absent from html and text. Evidence: lint/typecheck clean; unit 39 files / 533 passed; integration 12 files / 181 passed. No new rulings.

### 2026-10-23 (cont.) — D-D22: contact links from the submitted snapshot only

Admin order and custom-request detail pages build mailto/SMS/WhatsApp links only from the contact details submitted with that order/request; the customer-record fallback is gone (a missing snapshot field means no link; greeting falls back to "there"). Integration test changes the customer record and nulls the request's phone: links keep the snapshot email and drop SMS/WhatsApp. Evidence: lint/typecheck clean; unit 533 passed; integration 12 files / 181 passed. No new rulings.

### 2026-10-23 (cont.) — D-D22: tracking link revealed on demand

`getAdminOrder` no longer decrypts the live link; tokens carry only a `recoverable` flag. New `tokenAction` action `reveal` (contract `TokenActionInput`) decrypts the current link and writes an `order.token_revealed` audit entry; the panel shows "Show current link" for recoverable active links. The panel's `hasEmail` now uses `order.contactEmail` (D-D18 snapshot). Integration: order detail JSON never contains the token; reveal returns the path and audits once; after revoke, reveal returns null. Evidence: lint/typecheck clean; unit 533 passed; integration 12 files / 181 passed; build ok; e2e order-flow + fulfillment 2 passed (desktop; mobile skipped by design). No new rulings.

### 2026-10-23 (cont.) — D-D22: review photo cache on takedown

`publicCacheControl(key)` (`src/lib/storage/public-path.ts`): review photos get `public, max-age=300`, other public images stay immutable; used by the R2 adapter's `put` and the local public file route. Takedown already deletes the public copies and revalidates the `reviews`/`catalogue` tags, so cached copies now expire within 5 minutes. Ruling D-D24 (OWNER-DELEGATED; active CDN purge needs an owner-held Cloudflare token). Evidence: lint/typecheck clean; unit 39 files / 534 passed; build ok.

### 2026-10-23 (cont.) — D-D22: fuller PII erasure

`deleteCustomerPii` now also sets `email_log.to_email_hash = 'erased'` for the customer's orders and custom requests, deletes their `custom_request_images` rows (private files removed after commit, best effort), and replaces the exact "Customer link/notes/Quality preference" lines that conversion copied into `product_internal.notes` (admin-added text stays). Integration test extended (converted request with photo + admin note). Evidence: lint/typecheck clean; unit 534 passed; integration 12 files / 181 passed. Note: `custom-requests.test.ts` "rate limited per IP (30 per hour)" failed once when the run crossed the hour (03:00) and passed on re-run — the fixed hourly window resets mid-test; harmless flake, fix if it recurs.

### 2026-10-23 (cont.) — D-D22: key-version byte in token ciphertext

`src/lib/crypto.ts`: ciphertext is now `version | iv | ct | tag` with the version byte in the AAD; `decryptToken` takes a key or a version lookup; `sealOrderToken`/`openOrderToken` use `TOKEN_ENCRYPTION_KEY_VERSION` (default 1) and the decrypt-only `TOKEN_ENCRYPTION_KEY_PREVIOUS` (env schema, `.env.example`, DEPLOYMENT.md). Ruling D-D25 (rotation procedure). Evidence: lint/typecheck clean; unit 39 files / 535 passed (new rotation/relabel test); integration 12 files / 181 passed; build ok; e2e order-flow 1 passed (desktop; mobile skipped by design).

### 2026-10-23 (cont.) — D-D22: 0008 trigger test

`orders.test.ts` order flow: on the paid order, a direct SQL update of each of the 8 frozen estimate/quote columns is rejected by `orders_freeze_paid_figures` ("paid order are immutable"); an unrelated column (`updated_at`) still updates. Evidence: lint/typecheck clean; integration 12 files / 181 passed.

### 2026-10-23 (cont.) — D-D22: IPv6 rate limiting by /64

`rateLimitSubject(ip)` (`src/lib/request.ts`) maps IPv6 (incl. compressed, bracketed, zone-id, embedded-IPv4 forms) to its /64 prefix and IPv4-mapped addresses (`::ffff:a.b.c.d`) to plain IPv4; unparseable values pass through. `ipRateKey()` (`src/lib/rate-limit.ts`) hashes it and is used by `rateLimitByIp`, admin login, import guard and both admin upload routes; audit `ipHash` still uses the full address. Evidence: lint/typecheck clean; unit 39 files / 537 passed; integration 12 files / 181 passed; build ok; e2e admin-auth + custom-request + admin-catalogue 20 passed / 2 skipped. Backend D-D22 follow-ups are now complete.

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

### 2026-11-18 — admin header
Header rebuilt with UI/UX skill guidance (active state, grouped nav). Evidence: typecheck, lint ok; unit tests pass; checked in the browser pane at 375, 900, 1280 and 1440 px on /admin/products, /orders, /hauls. The e2e that clicks Admin → Analytics still matches (icons are aria-hidden); full e2e not run. Dev server needed a restart: it kept serving the old server render after the edit (hydration mismatch), not a code fault.
Yupoo imports: photo copies fall back to big/medium (CDN CORS gaps), set prices summed, AI rows get typical weight + category (D-D36), AI panel no longer freezes. Evidence: unit 611/611, import integration 14/14, typecheck, lint; CORS cause reproduced in Chrome.
### 2026-11-17 — import publish hang; review thumbnails
Owner's publish stuck on "Publishing…", review page stuck on "Loading…". Vercel logs 19:04–19:12: requests to /admin/imports/26bd1f44… hit the 300 s limit; one plain `admins` lookup was cancelled by statement timeout. It recovered once those requests were killed. Likely cause: postgres.js kept idle pooled connections forever (`idle_timeout` null) on a warm Fluid instance that sat idle about 20 min. Fix: `idle_timeout: 20`, `max_lifetime: 300`, `connect_timeout: 10` in `src/db/client.ts`. The publish loop now shows an error when a request fails. Not proven: Hobby keeps logs for 1 h and the Supabase dashboard needs the owner's login.
Review table has a photo column (first uploaded image_ref → `publicImageUrl(key, 400)`, else "No photo"). Live check before the fix: publishing row 2 of batch 26bd1f44 as draft worked (1 created, "SAINT MICHAEL & CHOOOSELF VEST", draft on production). Evidence: typecheck, lint ok; unit 586/586; integration imports 10/10; `pnpm build:e2e` ok; e2e `admin-import-select` 2/2 (new test: thumbnail loads, no-photo row, draft publish); full e2e (4 workers) 186 passed / 3 failed / 73 skipped, the 3 being mobile storefront/analytics timeouts that passed on re-run (storefront-browse + analytics, mobile: 25/25).
Push 1 live; follow-ups: thumbnail width fix (`max-w-none`), up to 3 photos, first photos that exist. e2e `admin-import-select` 2/2 after each; integration imports 10/10. Test batches left on production: cf4d4c5b (1 row, error: no category); draft product from 26bd1f44 row 2.
### 2026-11-17 — Next.js 16.4.6 security upgrade
Next 16.4.2 builds stopped once with a vulnerability notice; `pnpm audit` named two moderate `use cache` advisories (patched ≥16.4.5). `next` and `eslint-config-next` → 16.4.6 on `fix/next-16-4-6`, fast-forwarded into local `main`. Evidence on 16.4.6: lint ok, typecheck ok, unit 586/586, `pnpm build` ok (no notice), integration 197/197, e2e 187 passed / 1 failed / 72 skipped.
The 1 e2e failure is `admin-import-select.spec.ts` ("row selection is instant while the server is slow"), new on the other session's unmerged branch `fix/import-select-instant` (f636521); it fails the same way on 16.4.2, so it is not caused by the upgrade.
### 2026-11-17 — instant import-row selection
Import review: row ticks, Select all / Clear and the publish count are optimistic (`selection-context.tsx`, `useOptimistic`); other checkboxes no longer disable while a save runs. The e2e failure above was the test reloading before Next's serially queued server actions were sent; the test now waits for all 4 (b91c2f5), and passes on 16.4.6 (`--project=desktop`, 1 passed); unit 586/586, lint, typecheck ok. Pushed d362bc3..b91c2f5 with owner approval; live: untick → count 4→3 within 60 ms, other boxes enabled, server kept it (row re-ticked after).
### 2026-11-17 — R2 CDN domain live; Yupoo bookmarklet check
Added `cdn.twnn.ca` as custom domain of R2 bucket `sourcing-public-prod` (Cloudflare dashboard, owner-requested; auto CNAME `cdn`). `https://cdn.twnn.ca/product/006f788e-…/1600.webp` → 200 image/webp; loads inside a www.twnn.ca page under the live CSP (1200×800). Shop has 0 published products, so no storefront image seen yet.
Bookmarklet selectors still match Yupoo (category page album links, album title, `data-origin-src` on photo.yupoo.com, 17 per album → capped at 10). Owner ran the bookmarklet on a test category (rows not to be published): all 30 rows error. Fix on `fix/yupoo-import-review`: `splitTitlePrice` reads `￥~109` / `￥ ~ 135`; bookmarklet takes only `a.album__main` links on list pages (skips menu links; 29 = Yupoo's count); "Fix unknown names" now offers "No category given" so one mapping fills every blank-category row. Some photos never copy: photo.yupoo.com answers CORS requests for them with 503 while plain `<img>` loads work, so they stay as image_refs warnings (no workaround inside D-D32). Evidence: unit 12 ok, `tests/integration/imports.test.ts` 10 ok (new blank-category test), typecheck + lint ok. Pushed with owner approval (c34ae81..9b8b868), live. Live re-run (batch 26bd1f44): 29 rows, CNY 109 read, CAD 35.00 computed, 263/281 photos copied; rows errored only on category because production had 0 categories. Owner approved a starter set: added the seed tree in /admin/settings/categories (Tops: T-shirts 365 g, Hoodies 830 g; Bottoms: Pants, Sweatpants; Shoes: Sneakers 1320 g; Accessories: Belts, Hats; Bags: Backpacks, Tote bags; all active). Mapped "No category given" → Tops / T-shirts: batch now 28 warning, 1 error (album with no price in its title), nothing published. Owner still has the old bookmark in the bar (an extension cannot drag there); re-drag from /admin/imports.
### 2026-11-16 — merge, pre-push e2e, push
Fast-forwarded `m9/ui-ux-pass` into `main`; `pnpm build:e2e` ok, full e2e 187 passed / 0 failed / 71 skipped; owner approved push, `git push origin main` d15a475..d7c0184; live home page shows "How a request moves", /, /api/health, /shop, /cart, /how-it-works, /track 200.
### 2026-11-15 — storefront motion + polish pass (orchestrated; 4 Opus `frontend-builder` runs)

- D-D34: CSS-only motion system in `globals.css` (enter, stagger, scroll reveal, skeleton shimmer, press, disclosure, link underline; reduced-motion guard). Sticky blurred header with scroll shadow, animated mobile menu, page-enter `template.tsx` for `(store)` and `order`, cart-badge bump, wishlist pop. New shared `EmptyState`, `Skeleton`, `ProductGridSkeleton`.
- Pages: home (hero sequence, request-flow card at lg, category tiles, closing CTA band), how-it-works timeline + animated FAQ, legal typography, shared 404/error layout; shop (active-filter chips via `shop-chips.ts`, windowed pagination, empty state), product (sticky gallery, option/price transitions, add-to-request confirmation, sliding mobile bar, skeleton); cart (−/+ stepper, per-figure skeletons, sticky summary column), request/track forms (sections, spinners, `FormSuccess`), order page (summary card, section cards, timeline dots), star rating.
- Orchestrator review fix: `animate-enter` fill is `backwards` (a forwards fill kept an identity transform that re-anchored the fixed mobile add-to-request bar). Button press feedback (owner approved, applied in the main session because `src/components/ui/` is hook-protected): `button.tsx` uses an explicit transition property list + `duration-(--motion-fast)` instead of `transition-all`, and adds `active:not-aria-[haspopup]:scale-[0.98]`. Affects every `<Button>`, admin included. Evidence: lint, typecheck, unit 585 ok; computed style on /cart shows the 120ms transition and the `:active` scale rule. Build and e2e not re-run for this class-only change.
- Evidence: `pnpm lint` ok; `pnpm typecheck` ok; unit 48 files / 585 passed; `pnpm build` ok; `pnpm build:e2e` + `pnpm test:e2e --workers=4` 187 passed / 0 failed / 71 skipped (by-design project skips; runs with `reducedMotion: "reduce"`). Browser (localhost:3000, motion on): /, /shop (+ filtered, no results), /product, /cart, /how-it-works, /request-item at ~800px and 375px, no horizontal overflow, mobile menu open/Escape, fixed bar pinned to viewport bottom.
- Local seed oddity seen, not touched: "Heavyweight cotton tee" Standard tier shows $2,385 next to Premium $20.

### 2026-11-13 — storefront UI/UX pass (ui-ux-pro-max skill)

- Installed the `ui-ux-pro-max` skill v2.15.0 at user scope (`~/.claude/skills`, logged in `C:\Users\mkoun\tools\INSTALLED.md`). Live audit of www.twnn.ca at 375 px (/, /shop, /request-item, /track): no contrast failures, no unlabeled controls, no horizontal scroll, skip link and reduced-motion CSS present.
- Branch `m9/ui-ux-pass`: header + mobile menu mark the current section (`aria-current="page"`, terracotta underline; `nav-links.tsx`, `nav-current.ts` + test); product-card names clamp to 2 lines (long Yupoo titles); file-picker buttons 36 → 44 px; `✓` / `›` text glyphs replaced by lucide icons.
- Evidence: lint ok; typecheck ok; unit 47 files / 582 passed; dev server: nav marker checked on /how-it-works (desktop) and /track (mobile menu). **Not run:** `pnpm build`, e2e, product/shop pages with data: Docker was off and the build needs local Supabase (`ECONNREFUSED 127.0.0.1:54322`).
- Not done (owner's call, D-O7): the skill's generated palette (green/orange, Rubik) conflicts with D-D7 and was not applied; `.dark` tokens exist but nothing ever enables dark mode.
