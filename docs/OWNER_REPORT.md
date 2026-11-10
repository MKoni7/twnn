# OWNER REPORT — what was decided for you, and what only you can do

Prepared 2026-10-27 at the end of the build (M0–M8 locally). On 2026-10-22 you pre-approved every decision and asked for this list at the end. Flag anything you dislike. Each item points to its full entry in [DECISIONS.md](DECISIONS.md), and any of them can be reversed.

## 1. Where the build stands

- **Built and tested locally:** catalogue and storefront, request cart, order request → quote → accept → manual payment → tracking by private link, custom item requests, customers, CSV/Excel import, purchasing batches, warehouse, hauls, profit, reviews with approval, admin dashboard, Analytics page, transactional email (console/sandbox adapters), PostHog and Sentry wiring (off until keys are set).
- **Milestone tags:** `m0`, `m1`, `m2`, `m3`, `m6` and `m7` exist. M4 and M5 were built and security-gated without tags. `m8` marks the local hardening work. M8's staging, final-design-approval and launch-checklist criteria need you (section 4).
- **Security:** the M8 full review passed with no Critical or High findings. Both Medium findings (PostHog proxy forwarded admin cookies; tracking token could leak through PostHog `/flags`) were fixed and are covered by tests.
- **Final regression (2026-10-27, 973198f):** lint and typecheck clean; unit 563 passed; integration 196 passed; build ok; e2e 183 passed, 0 failed (69 skips are desktop-only guards by design).
- **Lighthouse (localhost, Lighthouse 12.8):** accessibility and best practices 100 on every page. Desktop performance 99–100. Mobile performance: home 97, request form 94, shop 86–87, product 84–88, admin login 83–89 (simulated slow 4G; real load times are about 0.2 s locally). SEO 100 except the product page (91, see below) and admin login (60, intentionally hidden from search engines).
- **Known minor items, not blocking:**
  - ~~Product pages stream their title and description after the page head (SEO 91).~~ Fixed by D-D30: metadata is now in the page head.
  - ~~About 120 KiB of shared framework JavaScript is unused on first load.~~ D-D33 (2026-11-10) cut shared first-load JS by about 105 KiB gzip (Sentry SDK and zod no longer on every page).
  - An analytics event fired in the instant before a full page navigation may be lost. Not verified in a real browser.
- **Nothing is deployed.** No external account was created, and no real credential or payment was used.

## 2. Decisions made on your behalf (OWNER-DELEGATED)

| ID | Decision (short) |
|---|---|
| D-D1 | No tax lines on V1 quotes; any duty/tax is a visible admin "fee" adjustment. **Check with an accountant before launch.** |
| D-D2 | Draft cancellation/refund policy: free before payment; unpurchased items refunded in full after payment; purchased items case by case. |
| D-D3 | Quotes expire after 7 days (setting). |
| D-D4 | Pickup/local delivery arranged by contact; no scheduling in V1. |
| D-D5 | Brand name "twnn" (lowercase), domain twnn.ca, chosen by the owner 2026-10-30; domain being registered, not live yet. Still one setting. |
| D-D6 | Draft privacy/terms/refund pages marked "Draft — pending owner review"; PostHog in-memory, no PII, so no consent banner. |
| D-D7 | Visual direction: warm off-white, near-black text, muted terracotta accent, Geist, large photos, dark mode (Everlane/Muji/Aesop sensibility). |
| D-D8 | Priority shipping is admin-only; customers can tick "I need this urgently". |
| D-D9 | CAD only; USD deferred. |
| D-D10 | Workspace, Stripe, direct shipping, refined freight model, notification cadence: deferred. |
| D-D11 | Payment by Interac e-Transfer or cash; draft instructions; you fill in the recipient email setting. |
| D-D12 | Proposed defaults D-P1…D-P12 approved. |
| D-D13 | "Men" and "Women" filters also show Unisex products. |
| D-D14 | M1 security rulings (server-only Supabase keys, Turnstile on admin login, secure cookies, login rate limits, fail-closed env). |
| D-D15 | Unknown product URLs show a not-found page with HTTP 200 + noindex (framework limitation); order tracking still returns a real 404. |
| D-D16 | Admin catalogue rulings (unattached uploads expire after 1 h; changing a live product's brand returns it to draft; MFA deferred until step-up UI). |
| D-D17 | Order flow rulings (emails always carry a working private link, stored encrypted; identical 404 for every bad link; quote editing rules). |
| D-D18 | M4 security rulings (submissions never overwrite a customer's stored contact details; Track Order re-sends rather than rotates; token in URL accepted for V1). |
| D-D19 | Import rulings (image staging table, "Unassigned (import)" supplier, unknown names must be mapped). |
| D-D20 | CRM and review rulings (custom-request status moves, conversion to draft product, PII delete behaviour). |
| D-D21 | Import implementation rulings (import price becomes an audited manual override, image claim rules, batch status). |
| D-D22 | Security re-review rulings (no domain-like names, reviews exempt from Turnstile, minimal confirmation emails, fuller PII erasure). |
| D-D23 | Closed batches and hauls are final; at most 12 photos per warehouse unit; https-only carrier links. |
| D-D24 | Review photos cache for 5 minutes, so a takedown clears everywhere within 5 minutes. |
| D-D25 | Tracking-link encryption keys can be rotated (version byte; previous key decrypts only). |
| D-D26 | Content Security Policy without nonces (nonces would disable the fast prerendered pages). |
| D-D27 | Analytics report definitions (UTC months, which statuses count as revenue, like-for-like profit, conversion cohort). |
| D-D28 | M8 security fixes: PostHog proxy forwards no cookies or IPs; PostHog feature flags off; zip-bomb cap on imports; small hardening. |
| D-D29 | Search text is never sent to analytics. |
| D-D30 | The newest 48 product pages are prerendered so search engines see their title and description. Right after an admin edit, one request renders the page the old way (metadata later in the page) before the fresh prerender takes over; prices are always recomputed at quote. |
| D-D33 | Pages ship about a third less shared JavaScript: error reporting (Sentry) loads only when it is configured, and analytics no longer pulls in the validation library. With Sentry on, an error in the first moments of the first page may go unreported. |

## 3. Choices still open for you

- **PostHog `cookieless_mode`.** posthog-js now has a server-side cookieless mode. It needs a setting in your PostHog project and would change D-D6. The current in-memory setup works without it.
- **Accountant check** on D-D1 (tax/duties) before taking real orders.
- **Draft legal pages** (privacy, terms, refunds): replace or approve the text.
- **Final visual direction** (M8 criterion 3): approve D-D7 or send 2–3 reference sites.

## 4. Only you can do these (external accounts, real credentials, paid services, deploys)

From the launch checklist ([DEPLOYMENT.md](DEPLOYMENT.md) §9):

1. Register the domain; verify it in Resend (sending domain).
2. Create production accounts/projects: Supabase (prod project, backups, signups disabled), Cloudflare R2 (buckets + CDN domain) and Turnstile (production keys), Sentry, PostHog (consider "Discard client IP data"), Vercel.
3. Set the environment variables per environment (see `.env.example`), including `TOKEN_ENCRYPTION_KEY`, `TOKEN_HASH_PEPPER` and `CRON_SECRET`.
4. Create the first admin user, and enable MFA if wanted.
5. Apply migrations through the manual workflow, then run the smoke test on staging (M8 criterion 2: full E2E against staging).
6. Authorize the production deploy. **No deploy has been made.**
7. Fill in the payment-recipient email setting (D-D11).
