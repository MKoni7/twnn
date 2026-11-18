# SECURITY

Handoff refs: §8, §47, §50–53, §1 (lawful goods). Reviewed by the `security-reviewer` agent at the gates in [TESTING.md § Gates](TESTING.md#6-milestone-gates).

## 1. Assets and threats

| Asset | Threat | Primary controls |
|---|---|---|
| Supplier identities, URLs, CNY costs, margins | Competitor/customer scraping; accidental leakage in payloads, bundles, analytics | Private tables, public DTOs, `server-only`, leak-canary tests, analytics sanitization |
| Customer PII (names, phone, email, Instagram) | Enumeration of orders; leakage via logs/analytics | Token-only order access, no PII in telemetry, admin-only queries |
| Order tracking tokens | Guessing; leakage via Referer, logs, shared screenshots | 256-bit random, hashed, revocable, `no-referrer`, scrubbing |
| Admin session | Credential stuffing, session theft, CSRF | Supabase Auth limits + Turnstile, strong password, httpOnly secure cookies, Server Action origin checks, optional MFA |
| Pricing integrity | Client tampering with prices/totals | Server recomputes everything; client sends IDs + quantities only |
| Upload pipeline | Malware/polyglots, oversized files, path tricks, EXIF location leaks | Size/MIME/magic checks, re-encode, generated keys, private bucket |
| Import pipeline | Malicious spreadsheets, SSRF via image URLs | Server-side parsing with limits, no formula evaluation, SSRF guard |
| Secrets | Commit leaks, wrong-environment use | Env-only secrets, `.env*` ignored, per-environment values, secret scanning |

## 2. Public/private data boundary

Public users (no session) may access **only**:
- Active products: name, slug, description, category, audience, brand, images, tier display names/descriptions, effective price, variant size/colour/availability, verified-quality flag, standalone logistics estimate, best-value flag, approved reviews (display name, ratings, text, approved photos).
- Their own order via valid token: order number, statuses, item snapshot names/options/qty/quoted prices, quoted totals, customer-visible events, haul tracking number once shipped.
- Submission endpoints: order request, custom request, review (token-gated), tracking-link email lookup.

Public users must **never** receive (handoff §47, §51): supplier names/URLs/platforms/contacts, source costs (CNY or CAD), domestic shipping, FX rates, acquisition costs, recommended vs override prices, markups/value tiers, margins/profits, comparable retail, weights other than as baked into a logistics estimate, customers or other orders, batch/supplier-order/haul cost data, admin notes, settings, audit logs, admin endpoints.

Enforcement layers:
1. **Storage**: private fields live in private tables (DATABASE.md 🔒).
2. **Query**: `src/server/public/*` selects explicit public columns; output parsed by `.strict()` public DTO schemas in `src/contracts/public.ts`.
3. **Module**: `import "server-only"` in server/db code; ESLint forbids storefront imports from `src/server/admin`, `src/db`.
4. **Database**: RLS on, no anon/authenticated policies — the anon key is useless for data.
5. **Tests**: leak canaries (TESTING.md §4).
6. **Telemetry**: Sentry/PostHog sanitizers; no private data in event properties.

## 3. Authentication and authorization (handoff §47, §50)

- Two levels only: `public`, `admin`. No RBAC.
- Admin: Supabase Auth email/password; public signups disabled; minimum password length 12 with Supabase leaked-password protection where available; MFA (TOTP) optional, never mandatory.
- Login protected by Turnstile + Supabase rate limits; generic error messages.
- Sessions: `@supabase/ssr` httpOnly, `Secure`, `SameSite=Lax` cookies; session refreshed in `src/proxy.ts` (Next.js 16 proxy, formerly middleware).
- `requireAdmin()` (in `src/lib/auth`) verifies the Supabase user via `getUser()` (server-validated, not just cookie decode) **and** an active `admins` row. Called at the top of every admin Server Action, Route Handler and admin page/layout loader. Middleware redirect is convenience only.
- Server Actions rely on Next.js's default same-origin check (Origin must match Host); `serverActions.allowedOrigins` stays unset because no cross-origin caller exists. Set it only if a proxy or second domain fronts the app.
- Every admin mutation writes `audit_logs` (who, what, before/after for financial fields).

## 4. Accountless order access

- On submission, server generates a 32-byte token (`crypto.randomBytes(32)`, base64url) and stores `SHA-256(token)` in `order_access_tokens`. The raw token appears only in the email/redirect URL: `/order/{number}?t={token}`.
- Lookup: hash the presented token, find the active row, and verify it belongs to `{number}`. Mismatch, revoked, or missing → **404** (identical response for all failure modes, constant work).
- Order number alone never authorizes anything.
- Admin can **regenerate** (old token revoked, new link emailed or copied) and **revoke**.
- Leak mitigations: `Referrer-Policy: no-referrer` and `Cache-Control: private, no-store` on `/order/*`; `X-Robots-Tag: noindex`; PostHog/Sentry strip `t`; server logs never print query strings for `/order/*`.
- "Track Order" page: order number + email → if they match, email the current link (rate-limited, Turnstile, always the same generic confirmation message).
- Customer actions on the tracking page (accept quote, submit review) require the token in the same request and re-validate state server-side.

## 5. Input validation

- Every Server Action and Route Handler parses input with a Zod schema from `src/contracts` before doing anything else. Unknown keys are stripped (`.strict()` for public inputs).
- Public order-request input = `[{ productId, tierId, variantId, quantity }]` + contact fields + note. Any price/total fields are rejected by schema.
- String length limits on every field; phone normalized to E.164; email normalized; URLs must be `https:`.
- Output encoding: React escaping only; no `dangerouslySetInnerHTML` except sanitized admin-authored product descriptions (rendered from Markdown with a strict allowlist sanitizer).

## 6. Uploads

Applies to custom-request images, review images, admin product images, warehouse photos, import files.
- Through a server Route Handler; body ≤ 4 MB per image after client-side downscale (Vercel limit 4.5 MB); max 6 images per request/review.
- Allowed: JPEG, PNG, WebP (HEIC accepted only if `sharp` build supports it — verify in M5). Verify magic bytes, not just `Content-Type`.
- Re-encode with `sharp` to WebP (strips EXIF/GPS and other metadata; rejects decode failures; pixel limit to prevent decompression bombs).
- Storage keys generated server-side (`uuid`); original filenames never used in keys.
- Customer-submitted images go to the **private** bucket; review images are copied to public only on admin approval.
- R2 buckets: no public listing; public bucket served via custom domain with `Content-Type` set and `X-Content-Type-Options: nosniff`; nothing executes.
- Import files (CSV/XLSX): ≤ 10 MB, parsed server-side, formulas not evaluated (read cached values only), row cap 5,000.

## 7. Abuse protection

- Turnstile on: order request, custom request, review, track-order lookup, admin login. Verified server-side with the secret key; token single-use.
- Postgres rate limiter (`rate_limit_hits`) keyed by hashed IP + bucket, e.g. order requests 5/hour/IP, custom requests 5/hour/IP, track lookups 10/hour/IP, uploads 30/hour/IP (PROPOSED values, in code constants).
- Cloudflare DNS in front of Vercel is DNS-only (per Vercel guidance); edge protection relies on Vercel's platform + Turnstile.

## 8. HTTP security headers

Set in `next.config` / `src/proxy.ts`: `Content-Security-Policy` (self + R2 CDN host + Turnstile + PostHog + Sentry; header-based with `'unsafe-inline'` scripts because nonces are incompatible with PPR — D-D26), `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` (overridden to `no-referrer` on `/order/*`), `Permissions-Policy` minimal, `frame-ancestors 'none'`.

## 9. Import SSRF guard

Image URLs in imports are fetched only by admin-triggered jobs: `https` only, DNS resolved and rejected if private/loopback/link-local/metadata ranges, no redirects to such ranges, 10 s timeout, ≤ 10 MB, image MIME required, then the same re-encode pipeline.

## 10. Secrets and environments (handoff §53, §55)

- Never committed: Supabase service-role key and DB URL, Resend key, R2 credentials, Turnstile secret, Sentry auth token, PostHog personal keys, Stripe secrets (future), `CRON_SECRET`, `ANTHROPIC_API_KEY`.
- Anthropic (D-D35) receives only import-row product photos, the album title and category labels, on an admin's click; never supplier names, costs, prices or customer data. Errors from the call are not logged.
- `.env.local` for local only (gitignored); `.env.example` lists names with no values.
- Vercel holds Preview and Production values separately; Supabase has separate projects for staging and production; R2 has separate buckets per environment.
- `src/lib/env.ts` validates env at boot with Zod; server-only variables are never prefixed `NEXT_PUBLIC_`.
- GitHub secret scanning + push protection enabled on the repo when created.
- Production data never copied to local/staging. Seed data is synthetic.

## 11. Dependencies

Dependabot weekly; `pnpm audit --prod` in CI (fails on high/critical); lockfile committed; minimal dependency policy — new runtime dependencies need a reason in the PR.

## 12. Privacy

PII limited to handoff §6 fields. Privacy policy page and consent approach are **OPEN (D-O6)**; until decided PostHog runs cookieless with no PII. Admin can delete a customer's PII on request (orders retain anonymized financial rows) — PROPOSED.

## Compliance: lawful goods

- Platform supports unbranded goods and legitimate branded goods only (handoff §1, §5).
- Brand filtering only for legitimate branded goods; publishing a product with a `brand` requires an admin attestation that the goods are genuine/authorized (stored with admin + timestamp, audit-logged). APPROVED D-21.
- No features for replica tiers, brand-logo swapping, disguised listings, "hidden link" catalogues, or misleading customs declarations. Agents must refuse to implement such workflows.
