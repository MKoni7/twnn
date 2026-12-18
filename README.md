# twnn

**A request-and-quote sourcing platform for buyers in Canada.** Customers browse a catalogue of goods sourced from China, send an order request, get a confirmed quote, accept it and pay, then track every item from purchase through the China warehouse and international shipping to pickup or delivery. One admin team runs the whole pipeline from a single back office.

Live at **[www.twnn.ca](https://www.twnn.ca)** since November 2026.

Built by Mohammed Alkouni.

---

## Screenshots

| Customer: request summary | Customer: private order tracking |
|---|---|
| ![Cart with estimated totals and the request form](docs/screenshots/cart.png) | ![Order tracking page after a request is submitted](docs/screenshots/order-tracking.png) |

| Admin: what needs attention today | Admin: quote editor with internal costs |
|---|---|
| ![Admin dashboard with work queues](docs/screenshots/admin-dashboard.png) | ![Admin order page with source costs, recommended prices and quote lines](docs/screenshots/admin-quote.png) |

| Admin: catalogue | Admin: analytics |
|---|---|
| ![Admin product list with status, tiers and data checks](docs/screenshots/admin-products.png) | ![Admin analytics: orders by status and conversion](docs/screenshots/admin-analytics.png) |

Screenshots are from a local build with the seeded test catalogue, not production data.

## What it does

```text
Browse → pick product, quality tier, size, colour → add to request → submit
→ admin checks and confirms the quote → customer accepts → customer pays (Interac e-Transfer or cash)
→ purchasing batch → China warehouse → international haul → arrived
→ ready for pickup / delivery → completed
```

- **Storefront:** catalogue with filters, quality tiers, size and colour variants, wishlist, "request an item we don't list", reviews.
- **No customer accounts.** Each order is reached through a private link holding a hashed, revocable token, never by order number alone.
- **Quoting:** the server recomputes every price from versioned settings (exchange rate, margins, shipping routes, weights). Prices sent by the browser are ignored.
- **Fulfilment:** items are tracked one by one through purchasing batches, warehouse quality checks and consolidated international hauls. One order can be split across several shipments.
- **Bulk import:** admins import products from a spreadsheet or supplier pages, review them in a grid and publish. An optional Claude step suggests category, sizes and naming from the title and photos (structured output validated with Zod).
- **Back office:** dashboards, CRM, suppliers, analytics with profit per order, audit log of every admin action, transactional emails with retry.

## Engineering highlights

- **Money is integer cents**, calculated with `decimal.js` in a pure domain layer (`src/domain`) with its own unit tests. Selling prices always round up.
- **Orders snapshot their pricing inputs.** Settings are versioned, so changing the exchange rate or margins never rewrites past quotes or reports.
- **Explicit state machines** for order status and per-item fulfilment (`src/domain/orders/status-machine.ts`). Illegal transitions throw instead of silently writing bad data.
- **Transactions with row locks** for every mutation that touches money or status, plus database triggers that freeze priced fields after payment.
- **Supplier, cost and margin data never reach the public side.** Leak-canary tests scan public pages, payloads and client bundles for internal values.
- **Security:** Postgres row-level security, Cloudflare Turnstile on public forms, rate limiting, a strict Content Security Policy, an SSRF guard on server-side fetches, and constant 404s for unknown or unauthorized orders.
- **Architecture rules are enforced, not just written down.** Client components cannot import server or database code. Every admin entry point calls `requireAdmin()`, and every input goes through a Zod schema in `src/contracts`.

## Tech stack

| Area | Choice |
|---|---|
| App | Next.js 16 (App Router, Server Actions), React, TypeScript (strict) |
| Data | Supabase Postgres, Drizzle ORM, 13 SQL migrations, 37 tables |
| Auth | Supabase Auth (admins only) |
| Files | Cloudflare R2 |
| UI | Tailwind CSS, shadcn/ui, Three.js for the 3D front page |
| Email, anti-bot | Resend, Cloudflare Turnstile |
| Monitoring | Sentry, PostHog (sanitized events) |
| AI | Anthropic API (import suggestions, admin-only) |
| Hosting, CI | Vercel, GitHub Actions, Dependabot |

## Testing

| Suite | Count | Runs |
|---|---|---|
| Unit (Vitest) | 646 tests in 54 files | `pnpm test` |
| Integration against a real local Postgres | 206 tests in 16 files | `pnpm test:integration` |
| End-to-end (Playwright, desktop and mobile) | 189 tests | `pnpm test:e2e` |

CI runs lint, typecheck, all three suites, a production build and a dependency audit on every push to `main` and every pull request.

## Project layout

```text
src/
  domain/      pure business logic: money, FX, pricing, shipping, profit, order state machine
  contracts/   Zod input schemas and shared types: the boundary between UI and server
  server/      services (mutations in transactions) and read queries, server-only
  db/          Drizzle schema, SQL migrations, seed data
  app/         routes: storefront, order tracking, admin back office, API handlers
  components/  storefront, admin and shared UI
  lib/         auth, crypto, email, storage, rate limiting, logging
tests/         integration and end-to-end suites
docs/          architecture, database, pricing, security and decision records
```

Start with [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Design decisions are recorded with IDs in [`docs/DECISIONS.md`](docs/DECISIONS.md), and the original business specification is [`docs/HANDOFF_SPEC.md`](docs/HANDOFF_SPEC.md).

## Running locally

Needs Node 24, pnpm (via `corepack enable`) and Docker Desktop for the local database.

```bash
pnpm install
pnpm db:start        # local Supabase in Docker
pnpm env:local       # writes .env.local with local keys and a generated admin login
pnpm db:reset        # migrate and seed the test catalogue
pnpm dev             # http://localhost:3000, admin at /admin
```

`pnpm verify` runs lint, typecheck, unit and integration tests and a production build.

## How it was built

I designed the business rules, data model and architecture, and built the app with Claude Code as a pair programmer. Specifications and decision records come first, and every change has to pass lint, typecheck and the test suites before it lands. Project rules and a pre-edit hook (`.claude/`, `CLAUDE.md`) keep the AI working inside those boundaries.
