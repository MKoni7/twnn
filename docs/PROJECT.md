# PROJECT — China Sourcing Commerce Platform

> Authoritative summary. Read this first, every session. Details live in the linked documents; this file does not repeat them.
> Original business specification: [`../china_sourcing_platform_handoff.md`](../china_sourcing_platform_handoff.md) (never edited).

## Purpose

A single web application that replaces a manual sourcing service. Customers browse a curated catalogue of lawful goods sourced from China (or request an item that isn't listed), submit an **order request**, receive a **confirmed quote**, pay manually, and follow their order through **purchasing batches**, the **China warehouse** and **international hauls** using a private tracking link. The owner runs all of it from one admin dashboard.

It is a request-and-quote sourcing service, **not** a checkout-first store.

```text
Browse → choose product / tier / size / colour → add to request → submit order request
→ admin verifies and confirms quote → customer accepts → customer pays (manual)
→ purchasing batch → China warehouse → international haul → arrived
→ ready for pickup / delivery → completed
```

## Legal scope

Lawful merchandise only: unbranded goods and legitimate branded goods. No design, feature, copy, import path or workflow may facilitate counterfeit-branded sales. See [SECURITY.md § Compliance](SECURITY.md#compliance-lawful-goods).

## Locked technical direction

| Concern | Choice |
|---|---|
| App | Next.js (App Router), React, TypeScript (strict) — one application |
| Styling | Tailwind CSS, shadcn/ui where useful |
| Hosting | Vercel (preview + production) |
| Database | Supabase Postgres, accessed server-side through Drizzle ORM |
| Admin auth | Supabase Auth, email/password, optional (not mandatory) MFA |
| Authorization | Two levels only: `public`, `admin` |
| Files | Cloudflare R2 |
| DNS / edge / anti-bot | Cloudflare DNS, Cloudflare Turnstile |
| Transactional email | Resend |
| Human email | Gmail / Google Workspace |
| Errors / analytics | Sentry / PostHog |
| Repo / CI | GitHub, GitHub Actions, Dependabot |
| Payments | Manual in V1; Stripe later |

Rationale and alternatives: [DECISIONS.md](DECISIONS.md).

## Non-negotiables

1. **No customer accounts in V1.** Customers are records created from activity; tracking uses a tokenized private link.
2. **Server-authoritative money.** The server recalculates every price, logistics charge and total. Client-submitted prices, freight, totals and admin fields are ignored.
3. **Supplier and cost data never reach the public** — not in APIs, browser payloads, page source, client bundles, analytics or logs.
4. **Order access requires the token.** Never authorize by order number alone. Tokens are stored hashed and are revocable.
5. **Financial history is immutable.** Orders snapshot every price input; settings are versioned; config changes never rewrite past orders.
6. **Purchasing batches and international hauls are separate entities.** Fulfillment is tracked per order item.
7. **Pricing, FX and shipping constants are editable admin settings**, with manual overrides preserved for prices, shipping, suppliers and quotes.
8. **Keep V1 simple:** no microservices, no complex RBAC, no scraping dependency, no speculative infrastructure.
9. **No fake UI:** no fabricated reviews, statistics, or controls that do nothing.

## V1 scope boundary

In V1: catalogue + storefront, request cart, order requests and quotes, accountless tracking, custom item requests, customer records, CSV/Excel import, purchasing batches, warehouse, hauls, pricing/shipping/profit engines, reviews with approval, admin dashboard, transactional email, analytics.

Explicitly **out of V1** (handoff §61): customer accounts, loyalty, referrals, online checkout, automatic supplier ordering, automatic WhatsApp, complex roles, microservices, AI recommendations, broad scraping, multi-currency checkout, direct China-to-customer automation.

## Requirement status labels (used across all docs)

| Label | Meaning |
|---|---|
| **LOCKED** | Stated as a decision in the handoff or approved by the owner. Change only via [DECISIONS.md](DECISIONS.md). |
| **APPROVED** | Proposed during planning and approved with the architecture plan (2026-10-21). Revisable by the owner. |
| **PROPOSED** | Sensible default chosen by engineering, awaiting owner confirmation. Safe to implement behind a setting. |
| **OPEN** | Unresolved business decision. Do not implement beyond a neutral placeholder. |
| **DEFERRED** | Explicitly beyond V1. |

## Document map

| Document | Read when working on |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | Module layout, data access, boundaries, integrations, error handling, analytics |
| [DATABASE.md](DATABASE.md) | Tables, relationships, constraints, snapshots, migrations |
| [SECURITY.md](SECURITY.md) | Authn/authz, public/private boundary, tokens, uploads, secrets, compliance |
| [PRICING_ENGINE.md](PRICING_ENGINE.md) | FX, acquisition cost, markup, minimum profit, rounding, savings, profit |
| [SHIPPING_ENGINE.md](SHIPPING_ENGINE.md) | Weights, logistics estimates, hauls, freight allocation |
| [ORDER_LIFECYCLE.md](ORDER_LIFECYCLE.md) | Order/item statuses, quotes, payments, batches, warehouse, hauls |
| [ADMIN.md](ADMIN.md) | Admin dashboard screens and actions |
| [STOREFRONT.md](STOREFRONT.md) | Public pages, cart, request flows, tracking, reviews |
| [API.md](API.md) | Server actions, route handlers, DTO contracts |
| [IMPORTS.md](IMPORTS.md) | CSV/Excel catalogue import |
| [EMAIL.md](EMAIL.md) | Transactional notifications |
| [TESTING.md](TESTING.md) | Test strategy, fixtures, gates |
| [DEPLOYMENT.md](DEPLOYMENT.md) | Environments, CI/CD, secrets, domain/DNS, Git workflow |
| [AGENTS.md](AGENTS.md) | Specialist subagents, ownership, orchestration |
| [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) | Milestones and acceptance criteria |
| [REQUIREMENTS_MATRIX.md](REQUIREMENTS_MATRIX.md) | Every handoff section → status → milestone → verification |
| [DECISIONS.md](DECISIONS.md) | Decision log (ADRs) and open decisions |
| [PROGRESS.md](PROGRESS.md) | Current state; where to resume |
| [OWNER_REPORT.md](OWNER_REPORT.md) | Decisions made on the owner's behalf, open choices, owner-only launch actions |
