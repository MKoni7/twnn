# ARCHITECTURE

Status: **APPROVED** (architecture plan, 2026-10-21) unless marked otherwise. Business rules live in the engine/lifecycle docs; this file covers structure.

## 1. Shape of the system

One Next.js App Router application, deployed to Vercel, talking to one Supabase Postgres database. No separate backend, no microservices, no queue.

```text
Browser ──HTTPS──► Vercel (Next.js)
                     ├─ Server Components (reads)
                     ├─ Server Actions (mutations)
                     ├─ Route Handlers (/api: uploads, cron, health)
                     │      │
                     │      ├─► Supabase Postgres (Drizzle, server-only connection)
                     │      ├─► Supabase Auth (admin sessions via @supabase/ssr)
                     │      ├─► Cloudflare R2 (S3 API)
                     │      ├─► Resend (email)
                     │      └─► Turnstile verify API
                     └─ Sentry, PostHog (sanitized)
```

| Layer | Rule |
|---|---|
| Reads | Server Components call `src/server/public/*` or `src/server/admin/*` query functions. |
| Mutations | Server Actions call `src/server/services/*`. Each action: authorize → validate (Zod) → service (transaction) → audit → revalidate. |
| Route Handlers | Only where actions don't fit: multipart uploads, Vercel Cron, health check. |
| Client components | Receive DTOs only. Never import from `src/server/**` or `src/db/**`. |

## 2. Module layout and ownership

```text
src/
  app/
    (store)/          public storefront routes                  frontend-builder
    order/[number]/   tokenized tracking (part of storefront)  frontend-builder
    admin/            admin routes, layouts, server actions     backend-builder
    api/              route handlers                            backend-builder
  components/
    ui/               shadcn/ui primitives                      orchestrator (frozen after M1)
    store/            storefront components                     frontend-builder
    admin/            admin components                          backend-builder
  contracts/          Zod schemas, DTO types, engine signatures  orchestrator ONLY
  domain/             pure TypeScript, no I/O
    money/ fx/ pricing/ shipping/ profit/                       commerce-engine
    orders/           status machine (transition tables)        orchestrator defines, backend-builder implements
  server/
    public/           public read queries → public DTOs         backend-builder
    admin/            admin read queries (server-only)          backend-builder
    services/         transactional business operations         backend-builder
  db/
    schema/ migrations/ seed/                                   backend-builder
  lib/                env, auth, r2, email, turnstile, rate-limit, analytics, logger   backend-builder
tests/
  integration/ e2e/ fixtures/                                   test-engineer
```

Ownership rules and change control: [AGENTS.md](AGENTS.md).

### Dependency direction (enforced by ESLint `no-restricted-imports` / boundaries)

```text
app → server → domain → contracts
app → components → contracts
server → db, lib, domain, contracts
domain → contracts only (no db, no lib, no framework imports)
components/store, app/(store) ✗ server/admin, db, lib/(server-only)
```

Every file under `src/server/**`, `src/db/**`, and server-only parts of `src/lib/**` starts with `import "server-only"`.

## 3. Data access

- **Drizzle ORM** over `postgres` (postgres.js) using the Supabase pooler connection string (server env only). Chosen because quotes, batches and hauls need multi-statement transactions.
- **Migrations**: Drizzle-generated SQL in `src/db/migrations/`, plus hand-written SQL for RLS, check constraints, sequences and triggers. Applied with Drizzle migrate locally, in CI, and per environment. Never edited after merge — add a new migration.
- **RLS**: enabled on every table; **no policies granted to `anon` or `authenticated`**. The browser-visible anon key therefore reads and writes nothing. The server connects as a privileged role. RLS is defense in depth, not the primary authorization check.
- **Supabase JS client** is used only for Auth (session cookies) — never for table data.
- **Transactions**: every service that changes status, money, or more than one row runs in a single transaction and writes `order_events` / `audit_logs` in it.

## 4. Public / private boundary

See [SECURITY.md § 2](SECURITY.md#2-publicprivate-data-boundary). Structural guarantees:

1. Private data lives in private tables (`product_internal`, `product_tier_pricing`, `product_sources`, `suppliers`, supplier orders, haul costs, customer PII).
2. `src/server/public/*` selects explicit columns from public tables only and returns objects parsed through a public DTO Zod schema (`.strict()`), so unknown fields fail loudly.
3. Leak-canary tests (TESTING.md) assert private values never appear in public responses or rendered HTML.

## 5. Money and numbers

- CAD stored as integer **cents**; CNY as integer **fen**; USD as integer cents. Rates and multipliers as `numeric(12,6)`; percentages as `numeric(6,4)` fractions.
- Domain code uses `decimal.js`; floats never touch money. Rounding happens only at points defined in [PRICING_ENGINE.md](PRICING_ENGINE.md#9-precision-and-rounding-points).
- Branded TypeScript types: `Cents`, `Fen`, `Rate`, `Grams`.
- V1 customer currency: **CAD only** (USD enablement is OPEN).

## 6. Settings

Editable business constants are stored as immutable rows in `settings_versions` (JSONB validated by a Zod schema in `src/contracts/settings.ts`). The current version is the latest row. Orders and materialized prices reference the version used. Details: [DATABASE.md § System](DATABASE.md#system), [PRICING_ENGINE.md](PRICING_ENGINE.md#10-settings).

## 7. Files and images

- R2 **public bucket** (`*-public`): product images, approved review images; served from a custom CDN hostname.
- R2 **private bucket** (`*-private`): custom-request images, pending review images, warehouse/QC photos, raw import files; admins get short-lived presigned GET URLs.
- Upload path goes through the server (no direct browser-to-R2): client-side downscale → Route Handler validates size, MIME and magic bytes → `sharp` re-encodes (strips EXIF/metadata) → stores under generated key `{kind}/{uuid}/{width}.webp` → pre-generates widths (e.g. 400/800/1600). `next/image` uses a custom loader with these widths; Vercel image optimization is not used.
- Details: [SECURITY.md § Uploads](SECURITY.md#6-uploads).

## 8. Authentication and authorization

- Admin: Supabase Auth email/password, signups disabled, admins provisioned via seed script/Supabase dashboard and listed in `admins`. Optional TOTP MFA (not enforced).
- `requireAdmin()` runs inside every admin Server Action, Route Handler and admin page loader; `src/proxy.ts` (Next.js 16 renamed `middleware` to `proxy`) only refreshes the session and redirects unauthenticated users to `/admin/login` for convenience.
- Public: no authentication. Order access via token ([SECURITY.md § 4](SECURITY.md#4-accountless-order-access)).

## 9. Error handling

| Kind | Handling |
|---|---|
| Validation errors | Zod issues returned as field errors in a typed `ActionResult<T>` (`{ ok: true, data } \| { ok: false, error: { code, message, fieldErrors? } }`). Never throw to the client for expected failures. |
| Domain rule violations (illegal status transition, stale quote revision) | Typed `DomainError` with stable `code`; mapped to `ActionResult` errors; logged at `warn`. |
| Concurrency | Optimistic checks (`quote_revision`, `updated_at`) inside transactions; conflict → `CONFLICT` code, UI asks to reload. |
| Unexpected | Thrown, captured by Sentry, user sees generic message with an error reference id. |
| Not found / unauthorized order access | Always a plain 404 (never reveal whether an order number exists). |
| External services (Resend, R2, Turnstile) | Failures are logged and surfaced; email send failures never roll back the business transaction — they are recorded in `email_log` with status `failed` and can be retried from admin. |

Route-level `error.tsx` / `not-found.tsx` exist for store and admin separately.

## 10. Observability

- **Sentry**: server + client, `sendDefaultPii: false`, `beforeSend` strips query strings (tracking tokens), cookies, request bodies, and email/phone patterns. Source maps uploaded in CI, not served publicly.
- **Structured logs**: small `logger` in `src/lib` (JSON in production) with the same redaction list.
- **Health**: `/api/health` checks DB connectivity (no secrets in response).

## 11. Analytics (PostHog)

- Loaded only on the storefront; **never** on admin routes.
- Reverse-proxied by the Route Handler `src/app/ingest/[...path]/route.ts` (D-D28) to `POSTHOG_PROXY_TARGET` (https posthog.com origin, default US cloud) unless `NEXT_PUBLIC_POSTHOG_HOST` is set. It forwards only POST `e/`, `i/v0/e/`, `batch/` and GET `static/<file>.js`, only content headers (no cookies, Authorization or client IP), bodies ≤ 1 MB, and is off (404) without `NEXT_PUBLIC_POSTHOG_KEY`. Feature flags and remote config are disabled in posthog-js; the `t` param is masked as personal data.
- Persistence `memory` (cookieless) until the visitor consents; consent approach and policy text are **OPEN** (see DECISIONS.md D-O6).
- `before_send` (`sanitizeEvent`) keeps only the event's schema keys plus the PostHog system keys ingestion needs (`token`, `distinct_id`, `$lib`, `$lib_version`, `$insert_id`, `$time`), strips the `t` query param from URLs and removes `$set`/`$set_once`; events carry IDs/slugs/categories only, never prices from private fields, supplier data, names, emails or phones.
- V1 events (handoff §57): `product_viewed`, `wishlist_added`, `request_started`, `request_submitted`, `custom_request_submitted`, `quality_tier_selected`, `filter_used`, `order_tracking_viewed`, `review_submitted`. Property schemas are defined in `src/contracts/analytics.ts`.

## 12. Email

Resend from the server only; templates with React Email; every send recorded in `email_log`. See [EMAIL.md](EMAIL.md).

## 13. Scheduled work

Vercel Cron → `/api/cron/*` (authorized by `CRON_SECRET`): quote expiry sweep, rate-limit table cleanup. No other background infrastructure.

## 14. Explicitly not used

Separate backend service, message queue, Redis, GraphQL, client-side Supabase data access, Vercel Image Optimization, scraping infrastructure, multi-tenant/RBAC frameworks.
