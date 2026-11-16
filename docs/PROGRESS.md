# PROGRESS

Resume log. Update at the end of every working session: state, evidence, next step, blockers.

## Current state

- **Live since 2026-11-08:** https://twnn.ca → 308 → https://www.twnn.ca (200, valid TLS, CSP + HSTS headers), Vercel Hobby team "twnn", project `twnn`, production deploys from `main` on push. Owner keeps Hobby (friends and family only); Vercel Pro is needed before taking real orders (DEPLOYMENT.md §8).
- **Milestones:** M0 ✅ `m0`, M1 ✅ `m1`, M2 ✅ `m2`, M3 ✅ `m3`, M4 and M5 built + security-gated (untagged), M6 ✅ `m6`, M7 ✅ `m7`, M8 local ✅ `m8` (2026-10-27). M8 criteria 2–4 (E2E against staging, visual-direction approval, launch checklist) wait on the owner (OWNER_REPORT.md).
- **Post-launch work (M9, on `main`):** Yupoo album assist on /admin/imports (D-D31, 2026-11-08: `src/server/services/imports/yupoo.ts`, `fetchPageSafely` in `ssrf.ts`, `POST /api/imports/yupoo`, `yupoo-form.tsx`). "Send to twnn" bookmarklet (D-D32, 2026-11-08: `src/lib/yupoo-bookmarklet.ts`, receiver `/admin/imports/yupoo`); owner ran it live 2026-11-08 (23 albums, 218 photos, after fixing the R2 secret in Vercel). Photo copies retry up to 3 times (d15a475, 2026-11-09).
- **Git:** `main` holds everything (github.com/MKoni7/twnn, private); pushed 2026-11-16 (d15a475..d7c0184, plain push) and deployed: live home page shows the new UI; /, /api/health, /shop, /cart, /how-it-works, /track all 200. The 2026-11-08 history rewrite (no Claude co-author trailers, author `124213030+MKoni7@users.noreply.github.com`, old brand name removed) **has been force-pushed**: checked 2026-11-10, `main` = `origin/main` = d15a475, 86 commits, all by the noreply address, 0 `Co-Authored-By` lines; tags m0–m3, m6–m8 identical locally and on origin; old SHA 20e9070 is not in `origin/main`. Old local branches (`m1/foundation`, `m5/import`, `setup/m0-docs`) still point at pre-rewrite history; do not push them. New work goes on a branch per task (`fix/<topic>`, `m9/<topic>`), fast-forwarded into `main`; commits carry no co-author lines (repo-local `user.email` is the noreply address, which Vercel Hobby requires).
- **Production services:** Supabase `tgimjedawspalqpjyeqo` has migrations 0000–0011 (2026-11-08) and was bootstrapped with `pnpm db:bootstrap` (default settings + first admin, no demo catalogue). Cloudflare DNS: `@` and `www` CNAME to Vercel, DNS only. Resend domain twnn.ca verified (2026-11-08); Cloudflare Email Routing forwards support@twnn.ca to the owner. R2 photo uploads work from production.
- **Last verified:** see the newest session-log entry (2026-11-10 regression). E2E needs `pnpm build:e2e` (fake PostHog key), not `pnpm build`.
- **Owner directive (2026-10-22):** build without stopping; approvals pre-granted; delegated rulings are D-D* in DECISIONS.md (latest D-D33). Keep sessions short; resume from this file.
- **Local stack:** start Docker Desktop → `pnpm db:start` → `pnpm env:local` → `pnpm db:reset` → `pnpm dev`. Seed admin credentials are generated into `.env.local`. Integration and e2e global setups reset the shared local DB; never run two DB suites at once (`.db-test.lock` in the repo root is a convention between sessions: create it with your session name before a DB suite, delete it after; nothing in code enforces it).

## Next step

1. **Owner actions still open** (only the owner can do these; details in OWNER_REPORT.md §3–4):
   - **R2 CDN domain:** add `cdn.twnn.ca` as the custom domain of R2 bucket `sourcing-public-prod`. On 2026-11-10 `cdn.twnn.ca` did not resolve (NXDOMAIN) while the live CSP allows images only from it, so public product photos will not load once products are published.
   - **Turnstile:** confirm the production widget and keys are set in Vercel (public forms need them).
   - Sentry and PostHog production projects/keys if wanted; PostHog `cookieless_mode` choice.
   - Payment-recipient email setting in /admin/settings (D-D11).
   - Accountant check on D-D1; approve or replace the draft legal pages; final visual direction (D-D7 or 2–3 reference sites); staging E2E (M8 criterion 2).
   - Vercel Pro before taking real (commercial) orders.
   - Click through the Yupoo album assist form (D-D31) with a real admin login.
2. **UI/UX + motion pass pushed but its CSS is stale in production** (2026-11-16): `m9/ui-ux-pass` fast-forwarded into `main`, pre-push e2e 187 passed / 0 failed / 71 skipped, pushed d15a475..d7c0184. The live stylesheet was built from the OLD `globals.css` (no `--motion-*` tokens, no `@utility`/`@keyframes` motion classes) while components are new: Vercel restores `.next/cache` and Turbopack's build filesystem cache (default on since Next 16.3) did not invalidate through the `@tailwindcss/turbopack` loader. Fix on `main` (branch `fix/stale-css-build-cache`): `experimental.turbopackFileSystemCacheForBuild: false`; fresh `pnpm build` CSS has `.press`, `.animate-enter`, `.reveal`, `--motion-fast:` etc. **Needs a push** (owner approval), then check the live CSS for `--motion-fast:`. Open owner decision: dark mode on (follow the system) or remove the unused `.dark` tokens. Not yet seen in a browser: `/order/[number]` (needs a tracking token) and the no-photo product placeholder.

## Session log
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

### 2026-11-10 — overnight: PROGRESS fix, regression, shared-JS trim (D-D33), analytics beacon test

- PROGRESS Current state/Next step rewritten (site live, D-D31/D-D32 done, owner actions). Git check: the rewritten history **is** on origin (main = origin/main = d15a475, tags equal, 0 co-author lines).
- **Regression on d15a475 (Yupoo code):** lint ok; typecheck ok; unit 44 files / 576 passed; integration 14 files / 196 passed; `pnpm build` ok. First full e2e (8 workers) reached ~240/256 with no failures, then the Docker WSL VM stopped ("WSL update required" recovery loop, likely memory pressure; 16 GB box, another session building) and 9 mobile tests failed with `CONNECT_TIMEOUT 127.0.0.1:54322`; recovered with `docker desktop restart`. Use `--workers=4`. Docker Desktop lives at `%LOCALAPPDATA%\Programs\DockerDesktop\Docker Desktop.exe` (not Program Files).
- **D-D33 shared JS:** Sentry browser SDK loaded on demand only with a DSN (`src/instrumentation-client.ts`); analytics sanitizer uses zod-free `src/contracts/analytics-keys.ts` (+ test vs schemas); `zod-jitless` sets `globalThis.__zod_globalConfig.jitless` without importing zod (+ test). Measured from prerendered HTML script tags (local `pnpm build`): shared first-load JS on store pages **986 → 647 KiB raw, 309 → 204 KiB gzip**; home 323 → 217 KiB gz, product 327 → 222 KiB gz.
- **Analytics across full-page GET navigation:** verified working. posthog-js sends queued events with `sendBeacon` on `pagehide`, which Playwright `page.route` never sees (that is why the journey test prevents the submit). New e2e test records beacon bodies in the page and asserts `filter_used` (audience + search, no search text, no leaks) is sent on the real navigation.
- **Evidence after the changes:** unit 46 files / 579 passed; tsc + lint clean; full e2e (4 workers, build:e2e) 185 passed / 2 failed / 71 skipped, the 2 failures being the first version of the new test (it relied on page.route); the fixed test then passed on desktop + mobile (2 passed). Not pushed: see Next step 2.

### 2026-10-27 — product metadata in head (D-D30)

Branch `fix/product-metadata`: `generateStaticParams` prerenders the 48 newest products so title/description land in `<head>` (Lighthouse SEO 91 → fix); tests loosen the duplicate-noindex check and add raw-HTML head + admin-rename regressions. Evidence: lint/typecheck/unit 563 ok; build:e2e ok (18 product paths prerendered); full e2e 185 passed / 0 failed / 71 skipped. Fast-forwarded into `main`.

Older entries: [PROGRESS-ARCHIVE.md](PROGRESS-ARCHIVE.md).
