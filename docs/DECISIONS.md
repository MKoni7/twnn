# DECISIONS

Decision log. **Only the orchestrator edits this file**, and only to record owner decisions or approved engineering decisions. Status: LOCKED (owner/handoff), APPROVED (approved with the architecture plan on 2026-10-21; owner may revise), PROPOSED, OPEN.

Format: ID — title — status — decision — rationale/consequences.

## Owner decisions (2026-10-21 planning session)

**D-01 — Selling-price rounding — LOCKED.**
Always round **up**: below $20 to the next whole dollar, at/above $20 to the next multiple of $5. Supersedes the "nearest" wording in handoff §25 (whose four examples are all consistent with round-up). Consequence: rounding never undercuts the minimum profit; some reference points land one step higher (e.g. ¥260 + ¥15 domestic → $85, documented in PRICING_ENGINE §5).

**D-02 — Explicit quote acceptance — LOCKED.**
After the admin confirms a quote, the customer accepts it via the tracking page ("Accept quote"); the admin may record acceptance received by other channels. Acceptance is tied to a quote revision.

**D-03 — Local development database — LOCKED.**
Docker Desktop + Supabase CLI local stack for development and integration tests; the same stack runs in GitHub Actions. Owner to install Docker Desktop.

**D-04 — Payment timing — LOCKED.**
Full payment (products + logistics) before any item enters a purchasing batch. Manual payment recording in V1.

## Approved with the architecture plan

**D-05 — Hybrid status model — APPROVED.** Order-level commercial status + item-level fulfillment status; customer sees least-advanced active item stage plus progress line. (ORDER_LIFECYCLE)

**D-06 — Internal freight cost estimate — APPROVED.** Setting `estimatedFreightCostCadPerKg`, default 26.32 (observed hauls 2+3), used for expected shipping profit.

**D-07 — Versioned settings and explicit repricing — APPROVED.** Insert-only settings versions; materialized tier prices; preview-then-apply repricing; order snapshots never change.

**D-08 — Value tier is admin-chosen — APPROVED.** Savings indicator guides; no auto-selection.

**D-09 — Supplier orders and domestic allocation — APPROVED.** New `supplier_orders` entity; proportional-to-cost allocation by default, equal split selectable; largest-remainder rounding.

**D-10 — Actual FX recorded per batch/haul — APPROVED.** Internal 0.245 is for pricing only; actual profit uses recorded actual rates; missing → `incomplete`.

**D-11 — Haul allocation denominator — APPROVED.** Order freight share = order units' warehouse weight / sum of warehouse weights of units in the haul; services and other haul costs use the same share.

**D-12 — Minimum-profit boundaries — APPROVED.** `[0,15)→3, [15,40)→5, [40,80)→8, [80,∞)→12`.

**D-13 — Audience vs categories — APPROVED.** Men/Women is an `audience` filter; categories are 2-level.

**D-14 — "Under $50" basis — APPROVED.** Lowest active tier effective price, excluding logistics; threshold editable.

**D-15 — Reviews via token link — APPROVED.** Per order item, only after `completed`, admin approval, "Verified Purchase".

**D-16 — Track Order lookup emails the link — APPROVED.** Order number + email → email with link; generic response.

**D-17 — Token handling — APPROVED.** 256-bit token, SHA-256 hash stored, one active token per order, revoke/regenerate, no-referrer/no-store/noindex, scrubbed from telemetry.

**D-18 — Rate limiting without new vendors — APPROVED.** Supabase Auth limits + Turnstile + Postgres limiter.

**D-19 — Import image references — APPROVED.** https URLs (SSRF-guarded fetch) or filenames matched to a bulk upload.

**D-20 — Availability enum — APPROVED.** `available | check_availability | unavailable` per variant.

**D-21 — Brand attestation — APPROVED.** Branded products need an admin "legitimate goods" attestation before activation.

**D-22 — Data access — APPROVED.** Drizzle ORM server-side; RLS enabled on all tables with no anon/authenticated policies; supabase-js for auth only.

**D-23 — Uploads — APPROVED.** Server-routed uploads, magic-byte checks, `sharp` re-encode (metadata stripped), generated keys, public/private R2 buckets, pre-generated widths (no Vercel image optimization).

**D-24 — Manual contact links — APPROVED.** Prefilled `mailto:`/`sms:`/`wa.me` links; no messaging automation.

**D-25 — Logistics estimate granularity — APPROVED.** $10 minimum applies once per order request; estimate rounded half-up to whole dollars (matches handoff §33 examples).

**D-26 — Customer matching — APPROVED.** Match by normalized email, then E.164 phone, else create; admin merge.

**D-27 — Variants and tiers — APPROVED.** Every product has ≥1 quality tier (a hidden default when no customer-facing tiers); price lives on the tier; variants (size × colour) carry availability and optional weight override; primary/backup sources per tier.

**D-28 — Email failure isolation — APPROVED.** Email sends happen after commit, are logged and retryable, and never roll back business state.

## Proposed (implement behind settings; owner may change)

**D-P1 — Quote expiry** default 7 days (setting `quotes.expiryDays`).
**D-P2 — Public rate-limit thresholds** (SECURITY §7).
**D-P3 — Haul tracking number shown to customers once shipped.**
**D-P4 — Custom request conversion** creates a draft product; admin may create an order on the customer's behalf.
**D-P5 — Customer PII deletion** on request, retaining anonymized financial rows.
**D-P6 — Stale-haul alert** after 21 days without arrival.
**D-P7 — Product "FX rate" field (handoff §43)** is shown read-only from the current settings version; no per-product FX override in V1.
**D-P8 — Engineering limits and targets:** quantity 1–20 per line; ≤ 6 images per request/review; ≤ 4 MB per uploaded image; import ≤ 10 MB / 5,000 rows; Lighthouse mobile ≥ 85 on shop/product pages; WCAG 2.2 AA target. Values live in code constants/settings and can change without a contract change.
**D-P9 — Review display name** = customer first name + last initial.
**D-P10 — Payment method list** `etransfer | cash | other` is a placeholder until D-O11 is answered.
**D-P11 — Priority shipping charge precision** (M1 contracts): route cost CAD × multiplier is rounded half-up to cents (not whole dollars); the admin confirms or edits it in the quote. The handoff does not define this rounding.
**D-P12 — Allocation edge cases** (M1 contracts): largest-remainder ties go to the earlier line/order in input order; proportional domestic allocation with all-zero item costs falls back to equal split and is flagged in the result; allocating over zero units or zero total weight is an error.

## Open business decisions (do not implement beyond neutral placeholders)

| ID | Decision | Blocks | Needed by |
|---|---|---|---|
| D-O1 | Sales tax (GST/HST) and import duty treatment | Tax lines on quotes | Before Stage B / launch |
| D-O2 | Cancellation and refund policy | Policy copy; refund rules | M4 copy, M8 launch |
| D-O3 | Quote expiry duration confirmation (default 7 days) | — | M4 |
| D-O4 | Local pickup/delivery flow | Delivery features | M6–M7 |
| D-O5 | Business name, domain, sending domain | Email, branding, DNS | M8 |
| D-O6 | Privacy policy / terms text; analytics consent approach | Legal pages, PostHog persistence | M7–M8 |
| D-O7 | 2–3 visual reference websites; final visual identity | Final storefront design | Before M8 design pass (ask owner) |
| D-O8 | Priority shipping: customer-selectable at request or admin-only | Request form option | M4 |
| D-O9 | When USD pricing is enabled | Multi-currency display | Deferred |
| D-O10 | Google Workspace timing; payment provider (Stripe) timing; direct-shipping policy; refined freight model; notification cadence (handoff §67) | Later features | Later |
| D-O11 | Accepted manual payment methods and instructions text | Awaiting-payment page copy | M4 |

**D-P13 — Engine edge-case rulings** (M2): a purchasing line with any null actual input is excluded whole from actual acquisition and each null is listed in `missing`; actual acquisition is rounded half-up per purchasing line then summed; the M6 profit service must treat an order with no purchasing lines or no haul allocations as `incomplete` (the engine only flags nulls); negative half-up rounds away from zero; override exactly at cost warns `BELOW_MIN_PROFIT` only; empty logistics input is an error (callers never estimate an empty cart); a recorded 0 g weight is a real value; haul allocation returns one row per order.

## Owner-delegated rulings (2026-10-22)

On 2026-10-22 the owner pre-approved all pending approvals and asked the orchestrator to build the full site, listing every ruling made on their behalf for later review. These rulings resolve the OPEN items above **provisionally**; each is status **DELEGATED** (treat as APPROVED until the owner changes it). All copy written under these rulings is marked as draft in the admin settings so it is easy to replace.

**D-D1 (D-O1) Tax and duties.** V1 quotes carry no tax lines; any duty or tax actually charged is added by the admin as a visible `fee` adjustment with a reason. Storefront copy: "Taxes or import duties, if any apply, are shown in your confirmed quote." Owner should confirm with an accountant before launch.
**D-D2 (D-O2) Cancellation/refund policy (draft copy).** Free cancellation before payment. After payment, items not yet purchased from the supplier are refunded in full; purchased items are handled case by case (supplier returns permitting). The system only records facts (D-04 unchanged).
**D-D3 (D-O3) Quote expiry** 7 days (setting `quotes.expiryDays`, D-P1 confirmed).
**D-D4 (D-O4) Pickup/delivery.** Admin sets `delivery_method` per order; customer sees "We'll contact you to arrange pickup or local delivery." No scheduling in V1.
**D-D5 (D-O5) Name and domain.** Brand name **"twnn"** (always lowercase, a take on "twinning") with domain **twnn.ca**, chosen by the owner on 2026-10-30 (owner decision; no longer just a working name). The domain is now being registered (not live yet). The name is still configured in one place (`src/lib/client/brand.ts` / env `NEXT_PUBLIC_BRAND_NAME`). Email stays on console/sandbox adapters until the domain is live.
**D-D6 (D-O6) Privacy/terms and analytics consent.** Draft privacy, terms and refund pages generated from the facts in this doc set, marked "Draft — pending owner review". PostHog runs cookieless (`persistence: memory`) with no PII, so no consent banner in V1.
**D-D7 (D-O7) Visual direction.** Clean editorial minimalism: warm off-white background, near-black text, one muted terracotta accent, generous whitespace, large product photography, system-friendly sans (Geist) with tight headings; dark mode supported. Reference sensibility: Everlane, Muji, Aesop (structure and restraint only — no copied assets or branding).
**D-D8 (D-O8) Priority shipping** is admin-only; the request form has the "I need this urgently" checkbox (already in contracts).
**D-D9 (D-O9) USD** stays deferred; CAD only.
**D-D10 (D-O10) Later timings** (Workspace, Stripe, direct shipping, refined freight model, notification cadence) stay deferred; EMAIL.md defaults apply.
**D-D11 (D-O11) Payment methods:** Interac e-Transfer and cash (plus "other" for admin use). Draft instructions: "Send an Interac e-Transfer for the quoted total to the email shown in your quote, with your order number in the message. We'll confirm on this page once it's received." The recipient email is a setting the owner fills in.
**D-D13 Audience filter:** Men and Women filters also include Unisex products (Unisex filter shows Unisex only).
**D-D14 Security review M1 rulings:** Supabase URL/anon key are server-only env (`SUPABASE_URL`, `SUPABASE_ANON_KEY`); Supabase Auth CAPTCHA (Turnstile) protects password login directly; session cookies httpOnly + Secure outside local; login limited per IP, per account and globally; `APP_ENV` must be set when deployed; standalone logistics is precomputed on `products.standalone_logistics_cents` at pricing time (products without a resolvable weight stay hidden).
**D-D15 Unknown product/category URLs** render the not-found page with `noindex` but HTTP 200 (Next 16 cacheComponents streams the prerendered shell before `notFound()`); acceptable for V1. Order tracking 404s are unaffected because `/order/*` resolves the token before rendering.
**D-D16 Admin catalogue rulings (M3):** unattached admin image uploads expire after 1 hour (`pending_uploads`); changing the brand of a live product clears its attestation and returns it to draft; admin-only form schemas may live in `src/server/services/catalogue-inputs.ts` (only backend consumes them); bulk status changes run one transaction per product; MFA enrolment is not offered until the step-up UI exists (L-3).
**D-D17 Order flow rulings (M4):** (1) every customer email carries a working private link: the raw token is additionally stored encrypted (AES-256-GCM, key `TOKEN_ENCRYPTION_KEY`, required in staging/production; the SHA-256 hash stays the lookup key) — refines D-17; (2) `src/proxy.ts` gates `/order/*` with a token check and returns one identical real 404 for every failure; (3) quotes may be edited while `quote_expired` before re-issue; (4) quote adjustments are always customer-visible; (5) before the first confirmation the customer sees draft line edits; totals stay the submission estimate; (6) payments only in awaiting_payment/paid; item cancel/refund only in paid/ready; refunds never change the quoted total; (7) admin-recorded acceptance skips the expiry check; (8) cron: expire-quotes daily 06:00 UTC (Hobby-plan friendly; customer-facing checks use `quote_expires_at` directly), cleanup daily 03:30 UTC; (9) leak tests check private VALUES everywhere, and private KEY NAMES only in public responses — admin field names in shared client chunks are not private data.
**D-D18 Security review M4 rulings:** (1) refines D-26 — public submissions link to a matching customer but NEVER change that customer's email, phone, preferred contact or Instagram; each order and custom request stores the contact details exactly as submitted (`orders.contact_*`), and order emails and Track Order lookups use the order's own submitted email; differing details are shown to the admin as a possible update/duplicate to merge manually; (2) Track Order re-sends the current link (decrypted, D-D17) instead of rotating the token, max 3 sends per order per 24 h; (3) customer names allow letters, marks, spaces, apostrophes, dots and hyphens only; (4) `quoteCart` is rate limited per IP (120/hour); Turnstile responses are checked against the expected hostname; (5) tokens stay in the tracking URL query for V1 (app/Sentry/PostHog scrub them; platform request logs may record them) — accepted risk, revisit at launch; (6) a nonce-based CSP is scheduled for M8; (7) PostHog sanitization moves to `before_send`.
**D-D19 Import rulings (M5, refine IMPORTS.md):** new table `import_images` (per-batch filename → stored image, claimed at publish) instead of reusing `pending_uploads`; rows without a supplier use a supplier "Unassigned (import)" with a warning; unknown supplier or category names are errors until mapped (batch-level mapping action), or the supplier is flagged "create new"; existing slugs (slugify(product_key)) are skipped unless "update existing" is on, and updates add images only when the product has none; branded rows always import as draft (attestation is manual, D-21); selecting a row selects all valid/warning rows of the same product_key; a row with no weight and no category default is an error; bulk import image uploads use their own higher rate limit; the 10 MB file cap exceeds Vercel's 4.5 MB request limit — on Vercel, files over 4.5 MB must be split (direct-to-R2 upload is a later option).
**D-D20 CRM and reviews rulings (M5/M7):** custom-request status moves: any → cannot_source/closed, closed/cannot_source can reopen to reviewing, `converted` only via Convert to product; conversion creates a draft product with a hidden default tier, customer notes/link in internal notes (not public), audience unisex, weight unset, category required; PII delete nulls the customer's contact fields and the order/request contact snapshots, resets review display names to "Verified buyer", audit records field names only; "number of products" = units on non-cancelled orders excluding cancelled/refunded items, expected profit over paid non-cancelled orders, actual over completed; merge keeps the source row with `merged_into_id` and appends its notes to the target; admin contact links use the order's submitted contact; review rate limit 20/hour/IP; the `review_request` email on completion is added in M6 with completion.
**D-D21 Import implementation rulings (M5):** an import "public_selling_price" that differs from the recommended price is saved as a manual override with reason "Set by catalogue import" and flagged in review; a bulk image is claimed by one product only (a second reference warns); batch status returns to `review` until no unpublished valid/warning/error rows remain, then `completed`; extras: "Re-check rows" after bulk image upload, "Discard import", and template download at `GET /api/imports/template?format=csv|xlsx`; import route rate limits (file 30/h, images 3000/h, template 120/h) are local constants; image URLs are fetched inside the publish chunk (a chunk with many slow URLs may run long — the UI keeps chunks at 50).
**D-D22 Security re-review rulings (M4/M5):** names may not contain a dot followed by a non-space (blocks domain-like names); review submission is exempt from Turnstile because it already requires the 256-bit order token, a completed order, one review per item and a rate limit (refines SECURITY §7); custom-request confirmation emails include only the reference, never the free-text item name; PII erasure also clears the customer's `email_log.to_email_hash` rows, deletes their custom-request images, and strips customer-provided notes/links copied into converted products' internal notes — approved review text stays (shown as "Verified buyer"); admins reveal a customer's live link on demand (audited), not on every page view; token ciphertext carries a key-version byte so TOKEN_ENCRYPTION_KEY can be rotated.
**D-D23 M6 fulfillment rulings (OWNER-DELEGATED, 2026-10-23):** a `closed` purchasing batch is final — its supplier orders, costs and line costs can no longer be edited (no batch re-open; record corrections as order adjustments); a closed haul's units and services cannot be moved out either (trigger checks the old and the new haul); a warehouse unit keeps at most 12 photos in total (6 per receipt); carrier tracking URLs are https-only in emails as well as on the tracking page.
**D-D24 Review photo cache on takedown (OWNER-DELEGATED, 2026-10-23):** public review photos are served with `Cache-Control: public, max-age=300` (other public images stay `immutable`, their keys are never reused), so after an admin takes a review down its photos are deleted from the bucket, the pages are revalidated, and any CDN/browser copy expires within 5 minutes. An active Cloudflare cache purge would need an API token, which is owner-only (external account); revisit at launch if 5 minutes is too long.
**D-D25 Token key rotation (OWNER-DELEGATED, 2026-10-23):** stored token ciphertext is `version(1) | iv(12) | ciphertext | tag(16)`; the version byte is also in the AES-GCM AAD. `TOKEN_ENCRYPTION_KEY_VERSION` (1-255, default 1) labels the current key; `TOKEN_ENCRYPTION_KEY_PREVIOUS` is the key for version - 1 and only decrypts. To rotate: set the old key as _PREVIOUS, a new key as current, bump the version; new links use the new key, older links keep working until their order is re-issued or until a later rotation drops that key (they then show as "cannot be recovered" and are replaced via Regenerate). Ciphertexts written before this change (no version byte; local/dev data only, never released) can no longer be decrypted.
**D-D26 CSP without nonces (OWNER-DELEGATED, 2026-10-27; refines D-D18 (6)):** Next 16 nonce-based CSP forces every page to render dynamically and is incompatible with Partial Prerendering (`cacheComponents`, LOCKED stack), so V1 sends one header-based policy from `next.config.ts`: `default-src 'self'`; scripts `'self' 'unsafe-inline'` (+ Turnstile; `'unsafe-eval'` in dev only) because Next streams inline RSC scripts; styles `'self' 'unsafe-inline'`; images `'self' data: blob:` + the asset CDN origin; connections `'self'` + the PostHog and Sentry origins when configured; frames Turnstile only; `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`. Inline-script XSS is mitigated by React escaping, no `dangerouslySetInnerHTML`, and Zod-validated inputs. Zod runs jitless in the browser (`src/lib/client/zod-jitless.ts`, imported first by every client module that builds schemas at runtime) so its eval probe never trips the policy; `'unsafe-eval'` stays off. Revisit at launch: nonces on fully dynamic routes, or Next's experimental SRI once it covers inline scripts.
**D-D27 Analytics report definitions (OWNER-DELEGATED, 2026-10-27):** months are UTC calendar months of `paid_at` (no business timezone setting yet). Revenue = frozen `quoted_total_cents` of orders in `paid`/`ready`/`completed` (cancelled excluded even if paid first), with post-payment refunds shown separately and netted. Expected profit = stored `expected_gross_profit_cents` of those orders; actual profit only for completed orders with stored actuals, compared like-for-like over the same orders. Logistics margin = expected `expected_shipping_profit_cents`; actual `quoted_logistics_cents - actual_freight_cents` on completed orders (value-added services excluded). Conversion = orders created in the window (last 90 days, all time) that reached `paid_at`. Top products = units on active lines of paid orders. Figures are never recomputed from current settings.
**D-D28 Security review M8 rulings (OWNER-DELEGATED, 2026-10-27):** gate PASS (no Critical/High). PostHog `/ingest` becomes a Route Handler proxy that forwards only posthog-js paths and only content headers — no cookies, no Authorization, no client IP (so PostHog never sees admin sessions or visitor IPs); posthog-js runs with feature flags disabled and personal-data masking of the `t` param so the tracking token cannot leave via `/flags` person properties. XLSX imports cap actual inflated bytes, not declared sizes. `Origin: null` on admin upload/import routes returns 403; `/order` without a number is a plain 404. Import image downloads run at most 4 at a time.
**D-D29 No search text in analytics (OWNER-DELEGATED, 2026-10-27):** analytics URL properties drop the `q` (free-text search) query param as well as `t`, because shoppers may type names or other personal text into search; filter params (category, audience, size, sort, price, verified) stay. The `filter_used` event already reports only that a search happened.
**D-D30 Product pages prerendered for SEO (OWNER-DELEGATED, 2026-10-27; refines D-D15):** the newest 48 active products are prerendered (`generateStaticParams`) so their title and description sit in `<head>`; other products render on first visit and are then cached. Unknown product slugs now return a real 404 after the first request. Trade-off accepted: admin edits still expire the catalogue cache immediately (`revalidateTag(..., { expire: 0 })`, so prices stay fresh), which means the first request after an edit renders on demand with metadata streamed in the body (the pre-D-D30 behaviour) and can briefly show the previous version; later requests serve the regenerated page with metadata in `<head>`. Every quote is recomputed on the server, so this cannot change what a customer pays.

**D-D31 Yupoo album assist (OWNER-APPROVED, 2026-11-08; narrows the DEFERRED "Yupoo/supplier-catalogue-assisted import"):** Admin → Imports → "Or start from Yupoo albums". The admin pastes up to 10 album links (`https://STORE.x.yupoo.com/albums/ID`, canonicalized to `?uid=1`) and picks the photos they saved from each album in their own browser (≤ 10 per album, JPEG/PNG/WebP ≤ 4 MB). The server reads each album's public page once through the SSRF guard (`fetchPageSafely`: HTML only, ≤ 2 MB, honest user agent) for the title, an explicit ¥ price in it (→ `cny_cost`) and the link (→ `private_source_url`, platform "Yupoo"), then creates a normal import batch with one row per album; photos are uploaded through the existing bulk-image route under server-assigned names (`yupoo-STORE-ID-n.ext`) that the rows' `image_refs` reference. Category, weight and the rest are filled in on the review screen. **Photos are never downloaded from Yupoo's image host**: it is hotlink-protected, and fetching with a forged Referer would circumvent that protection. Broad scraping (store/category crawling) stays out of scope. Lawful goods only; branded items still need the attestation before going live.

**D-D32 "Send to twnn" Yupoo bookmarklet (OWNER-APPROVED, 2026-11-08; extends D-D31 — the owner asked for photos to be copied automatically):** Admin → Imports offers a bookmarklet (`src/lib/yupoo-bookmarklet.ts`). The admin clicks it while viewing a Yupoo album, or a store/category page (first 50 albums on that page), in their own browser. That Yupoo page reads what it already shows (album title, up to the first 10 `data-origin-src` photos per album) and opens `/admin/imports/yupoo` (admin-only), handing the data over by `postMessage` pinned to the twnn origin; the receiver accepts messages only from its opener on a `*.x.yupoo.com` origin. The receiver creates the batch through `POST /api/imports/yupoo` (now ≤ 50 albums; an optional `title` per album skips the server page read), then asks the Yupoo page for each photo, which it fetches as the page normally would and returns only for links it listed itself; photos are uploaded through the existing bulk-image route and land in the normal review flow. The twnn **server** still never contacts Yupoo's image host and no Referer is forged; the copying happens in the admin's own browsing session, like saving the images by hand.
**D-D33 Leaner shared browser JavaScript (OWNER-DELEGATED, 2026-11-10; refines D-D26):** the Sentry browser SDK is loaded on demand in `src/instrumentation-client.ts` and only when `NEXT_PUBLIC_SENTRY_DSN` is set; the browser analytics sanitizer reads a zod-free key list (`src/contracts/analytics-keys.ts`, kept equal to the `ANALYTICS_EVENTS` schemas by a unit test); `zod-jitless` sets zod's global `jitless` flag without importing zod. Shared first-load JS on every storefront page: 986 → 647 KiB raw, 309 → 204 KiB gzip (local build). Trade-off accepted: when a Sentry DSN is configured, errors thrown before the SDK finishes loading on the first page are not reported, and Sentry's router-transition hook is a no-op until then.
**D-D34 Storefront motion system (OWNER-DELEGATED, 2026-11-15; within D-D7):** the storefront uses one CSS-only motion system defined at the top of `src/app/globals.css` (tokens `--motion-fast/base/slow`, `--ease-out/in/in-out`; classes `animate-enter`, `animate-fade-in`, `animate-pop`, `animate-bump`, `stagger`, `reveal`, `skeleton`, `link-underline`, `press`, `disclosure`, `header-scroll-shadow`). No animation library. Only transform, opacity, colour and shadow animate. Scroll reveals and the header shadow use CSS scroll timelines and are plain static content where unsupported. Under `prefers-reduced-motion: reduce` every animation and transition collapses to its end state. `--ease-out` in `:root` also replaces Tailwind's built-in `ease-out` curve app-wide (admin included). The store header is sticky. Playwright runs with `reducedMotion: "reduce"` so e2e and axe assert the settled UI; animated paths are checked by hand in the browser. The visual direction stays D-D7 (owner's final sign-off on it is still open).
**D-D12 Proposed defaults confirmed:** D-P1…D-P12 are treated as APPROVED.

## Deferred beyond V1 (handoff §61)

Customer accounts, loyalty, referrals, direct online checkout, automatic supplier ordering, automatic WhatsApp, complex roles, microservices, AI recommendations, broad automatic scraping, multi-currency checkout, direct China-to-customer automation, Yupoo/supplier-catalogue-assisted import.
