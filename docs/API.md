# API

The app has no public REST/GraphQL API. Interfaces are **Server Actions**, a few **Route Handlers**, and the **shared contracts** in `src/contracts/` that every agent builds against.

## 1. Shared contracts (`src/contracts/`, orchestrator-owned)

| File | Contents |
|---|---|
| `enums.ts` | All status/enum value lists (single TS source mirrored by DB checks) |
| `money.ts` | Branded types `Cents`, `Fen`, `Rate`, `Grams`; helpers' signatures |
| `settings.ts` | `SettingsSchema` (Zod) for `settings_versions.data` |
| `engine.ts` | Input/output types and function signatures for pricing, shipping and profit engines |
| `public.ts` | Public DTOs: `PublicProductCard`, `PublicProduct`, `PublicTier`, `PublicVariant`, `PublicReview`, `PublicOrderView`, `CartQuote` (all `.strict()`) |
| `inputs.ts` | Zod input schemas: `OrderRequestInput`, `CustomRequestInput`, `ReviewInput`, `TrackLookupInput`, `AcceptQuoteInput`, plus admin inputs |
| `admin.ts` | Admin DTOs (server-only usage, may contain private fields) |
| `results.ts` | `ActionResult<T>`, error codes |
| `analytics.ts` | Event names + property schemas |

Rules: contracts change only through the orchestrator ([AGENTS.md](AGENTS.md#change-control)); a contract change is its own commit; dependent agents are re-briefed.

## 2. Result and error shape

```ts
type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: ErrorCode; message: string; fieldErrors?: Record<string, string[]> } };

type ErrorCode =
  | "VALIDATION" | "UNAUTHORIZED" | "NOT_FOUND" | "CONFLICT" | "RATE_LIMITED"
  | "TURNSTILE_FAILED" | "ILLEGAL_TRANSITION" | "UNAVAILABLE" | "INTERNAL";
```
Public endpoints map `UNAUTHORIZED` on order access to `NOT_FOUND`.

## 3. Public Server Actions

| Action | Input | Behaviour |
|---|---|---|
| `quoteCart` | `{ lines: {productId, tierId, variantId, quantity}[] }` | Returns `CartQuote` (current prices, availability flags, subtotal, est. logistics, est. total). Read-only. |
| `submitOrderRequest` | `OrderRequestInput` (lines + contact + note + turnstileToken) | Turnstile + rate limit → re-price → upsert customer → create order/items/token/event in one transaction → enqueue email → returns `{ orderNumber, trackingUrl }`. |
| `submitCustomRequest` | `CustomRequestInput` + uploaded image ids | Turnstile + rate limit → customer upsert → create request → email. |
| `requestTrackingLink` | `{ orderNumber, email, turnstileToken }` | Always returns `ok`; emails link if match. |
| `acceptQuote` | `{ orderNumber, token, revision }` | Validates token/status/revision/expiry → `awaiting_payment`. |
| `submitReview` | `ReviewInput` (`orderNumber, token, orderItemId, ratings, text, imageIds`) | Validates completed order + item ownership → pending review. |

Public reads (Server Components → `src/server/public`): `listProducts(filters)`, `getProductBySlug`, `listCategories`, `getOrderView(number, token)`, `listApprovedReviews(productId)`.

## 4. Admin Server Actions (all call `requireAdmin()` first; all audit-logged)

Grouped by module under `src/app/admin/**/actions.ts`, delegating to `src/server/services/*`:

- **products**: create/update product, tiers, variants (generate from size × colour), sources, images (attach uploaded), set override, publish/unpublish, archive, attest brand.
- **suppliers**: create/update/archive.
- **settings**: save new version, preview repricing, apply repricing; categories CRUD; routes CRUD.
- **orders**: update quote lines/logistics/adjustments, confirm quote, record acceptance, record payment, add update note, mark ready, complete, cancel order, cancel/refund item, regenerate/revoke token, resend email.
- **custom requests**: update status/notes, convert to product.
- **customers**: update, merge, delete PII.
- **batches**: create, add items, group/edit supplier orders, record actual costs, set rate, transitions.
- **warehouse**: receive unit, update weight/QC/photos, mark ready.
- **hauls**: create, add/remove units, update costs/services/dims/weights/tracking, transitions, close.
- **reviews**: approve, reject.
- **imports**: see [IMPORTS.md](IMPORTS.md).

## 5. Route Handlers (`src/app/api`)

| Route | Auth | Purpose |
|---|---|---|
| `POST /api/uploads/public-image` | admin | Product image upload → re-encode → public bucket |
| `POST /api/uploads/request-image` | public + Turnstile + rate limit | Custom-request image → private bucket; returns opaque upload id (expires 1 h if not attached) |
| `POST /api/uploads/review-image` | public + valid order token | Review image → private bucket |
| `POST /api/uploads/warehouse-photo` | admin | QC photo → private bucket |
| `POST /api/imports/file` | admin | Import file upload → parse job |
| `GET /api/files/private/[key]` | admin | Redirect to short-lived presigned URL |
| `GET /api/cron/expire-quotes`, `/api/cron/cleanup` | `CRON_SECRET` | Scheduled jobs |
| `GET /api/health` | none | DB ping, no details |
| `/ingest/*` | none | PostHog reverse-proxy rewrite (config only) |

## 6. Invariants every endpoint honours

1. Validate with Zod before any work.
2. Authorize (admin or token) before reading private data.
3. Ignore client-provided money; compute server-side via `src/domain`.
4. Multi-row changes in one transaction with events/audit.
5. Return `ActionResult`; never leak stack traces or private fields.
