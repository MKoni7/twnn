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

## Deferred beyond V1 (handoff §61)

Customer accounts, loyalty, referrals, direct online checkout, automatic supplier ordering, automatic WhatsApp, complex roles, microservices, AI recommendations, broad automatic scraping, multi-currency checkout, direct China-to-customer automation, Yupoo/supplier-catalogue-assisted import.
