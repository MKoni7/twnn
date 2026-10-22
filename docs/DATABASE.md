# DATABASE

Supabase Postgres, schema `public`, accessed only server-side via Drizzle. Status: **APPROVED** design; column lists are the implementation baseline — additive changes allowed through migrations, removals/renames need an orchestrator decision.

Handoff §59 entities are all present. Additions (marked ➕) are required by the approved plan.

## Conventions

- Primary keys: `uuid` (`gen_random_uuid()`), except `orders.number` (public, sequential).
- Timestamps: `created_at`, `updated_at` `timestamptz not null default now()`; `updated_at` maintained by trigger.
- Money: `*_cents bigint` (CAD unless suffixed, e.g. `_usd_cents`), `*_fen bigint` (CNY). `CHECK (x >= 0)` unless a column is explicitly signed (adjustments).
- Rates: `numeric(12,6)`. Fractions (markups, shares): `numeric(8,6)`.
- Weights: `*_g integer` (grams). Dimensions: `*_cm numeric(6,1)`.
- Enums: Postgres `text` + `CHECK (col IN (...))` (easier migrations than native enums). Enum value lists are mirrored in `src/contracts/enums.ts`, the single TS source.
- Soft state: `archived_at` instead of deletes for anything referenced by orders.
- **RLS enabled on every table, no `anon`/`authenticated` policies** (SECURITY.md).
- Column privacy tag in this document: 🔓 public-safe (may appear in public DTOs), 🔒 private (admin only). Tables marked 🔒 are entirely private.

## Entity overview

```text
customers ──< orders ──< order_items >── products / product_quality_tiers / product_variants
                │            │
                │            ├──< purchasing_batch_items >── supplier_orders >── purchasing_batches
                │            │                                       └── suppliers
                │            ├──< warehouse_items ──< haul_items >── hauls ──< haul_services
                │            └──< reviews ──< review_images
                ├──< order_access_tokens
                ├──< order_events
                ├──< payments
                └──< order_adjustments

products ──< product_quality_tiers ──1 product_tier_pricing
   │                 └──< product_sources >── suppliers
   ├──1 product_internal
   ├──< product_variants
   ├──< product_images
   └── categories (2-level)

custom_requests ──< custom_request_images ; custom_requests >── customers ; ── products (converted)
settings_versions, admins, audit_logs, import_batches ──< import_rows, email_log, rate_limit_hits, shipping_routes
```

## Catalogue

### categories 🔓
`id`, `parent_id → categories` (null = top level; max depth 2 enforced by trigger), `name`, `slug unique`, `sort_order`, `default_weight_g` 🔒 (nullable), `default_bulk_class` 🔒, `active`.

### products 🔓
`id`, `slug unique`, `name`, `description`, `category_id → categories`, `audience` (`men|women|unisex`), `brand` (nullable), `is_verified_quality bool`, `status` (`draft|active|inactive|archived`), `best_value_combined bool` and `standalone_logistics_cents` (both computed at pricing time, see SHIPPING_ENGINE §4; D-D14), `published_at`, `search_vector tsvector` (generated; name, brand, category names).
Constraint: `status='active'` requires ≥1 active tier with a price and ≥1 image (trigger) and, if `brand` is not null, `product_internal.brand_attested_at` not null.

### ➕ product_internal 🔒 (1:1 products)
`product_id pk → products`, `estimated_weight_g`, `actual_warehouse_weight_g` (latest observed, nullable), `bulk_class` (`compact|normal|bulky`), `shipping_class` (`standard|priority_only`), `box_removal bool`, `last_price_checked_at`, `brand_attested_at`, `brand_attested_by → admins`, `notes`.

### product_quality_tiers 🔓
`id`, `product_id`, `code` (`default|standard|premium|…`), `display_name`, `description`, `is_customer_facing bool`, `sort_order`, `current_price_cents` (materialized effective price), `priced_settings_version_id → settings_versions`, `priced_at`, `active`.
Every product has ≥1 tier. A product without customer-facing quality levels has exactly one tier with `is_customer_facing=false` (UI hides the selector). Unique `(product_id, code)`.

### ➕ product_tier_pricing 🔒 (1:1 tiers)
`tier_id pk`, `value_tier` (`basic|standard|strong_value|premium_opportunity`), `comparable_retail_cents` (nullable), `recommended_price_cents` (engine output at last pricing), `manual_override_price_cents` (nullable), `override_reason`, `expected_margin_cents`, `pricing_inputs jsonb` (engine input snapshot for audit).

### product_variants 🔓
`id`, `product_id`, `size` (nullable), `colour` (nullable), `availability` (`available|check_availability|unavailable`), `weight_override_g` 🔒 (nullable), `sort_order`, `active`. Unique `(product_id, coalesce(size,''), coalesce(colour,''))`.
Variants apply to all tiers of the product. Price does not vary by variant in V1.

### product_images 🔓
`id`, `product_id`, `storage_key` (public bucket), `alt`, `width`, `height`, `sort_order`, `tier_id` (nullable — image specific to a tier), `colour` (nullable).

### suppliers 🔒
`id`, `name`, `platform` (`yupoo|taobao|weidian|1688|direct|other`), `contact`, `url`, `specialization`, `reliability` (1–5, nullable), `processing_speed_days` (nullable), `domestic_shipping_notes`, `quality_notes`, `notes`, `archived_at`.

### product_sources 🔒
`id`, `tier_id → product_quality_tiers`, `supplier_id → suppliers`, `role` (`primary|backup`), `source_url`, `platform`, `cost_fen`, `estimated_domestic_fen`, `notes`, `last_checked_at`, `active`.
Exactly one active `primary` per tier (partial unique index). Pricing uses the primary source.

## Customers and custom requests

### customers 🔒
`id`, `first_name`, `last_name`, `email` (nullable), `email_normalized` (lowercased/trimmed, unique where not null), `phone` (nullable), `phone_e164` (unique where not null), `preferred_contact` (`sms|whatsapp|email`), `instagram` (nullable), `notes`, `merged_into_id → customers` (nullable).
CHECK: email or phone present. Matching rule (APPROVED): normalized email, then E.164 phone, else create. Admin can merge duplicates (orders re-pointed, audit-logged). Derived profile metrics (total spend, product count, active orders, last order, lifetime profit) are computed by query/view, not stored.

### custom_requests 🔒
`id`, `reference` (public short code), `customer_id`, `item_name`, `link` (nullable), `category_id` (nullable), `size`, `colour`, `quality_preference`, `budget_bucket` (`under_50|50_100|100_150|150_250|250_plus|no_strict`), `notes`, `status` (`new|reviewing|need_more_info|found_option|accepted|cannot_source|converted|closed`), `converted_product_id → products` (nullable), `admin_notes`.

### custom_request_images 🔒
`id`, `custom_request_id`, `storage_key` (private bucket), `mime`, `bytes`, `width`, `height`.

## Orders

### orders 🔒 (public tracking page reads a projected subset through the token)
`id`, `number bigint unique` (sequence `order_number_seq` starting 1001), `customer_id`, `status` (see ORDER_LIFECYCLE §2), `shipping_class` (`standard|priority`), `quote_revision int default 0`, `quote_confirmed_at`, `quote_expires_at`, `quote_accepted_at`, `quote_accepted_revision`, `quote_accepted_via` (`tracking_link|admin_recorded`), `paid_at`, `completed_at`, `cancelled_at`, `cancel_reason`,
Estimate snapshot at submission: `est_subtotal_cents`, `est_logistics_cents`, `est_total_cents`, `est_weight_g`, `settings_version_id`,
Quote snapshot (current revision): `quoted_subtotal_cents`, `quoted_logistics_cents`, `adjustments_total_cents` (signed), `quoted_total_cents`, `est_freight_cost_cents` 🔒, `expected_product_profit_cents` 🔒, `expected_shipping_profit_cents` 🔒, `expected_gross_profit_cents` 🔒,
Actual profit snapshot 🔒 (null until completion): `actual_revenue_cents`, `actual_acquisition_cents`, `actual_freight_cents`, `actual_services_cents`, `actual_other_costs_cents`, `actual_gross_profit_cents`,
`customer_note`, `admin_notes` 🔒, `delivery_method` (`pickup|delivery|undecided`, details OPEN), `updated_at`.

### ➕ order_access_tokens 🔒
`id`, `order_id`, `token_hash bytea unique` (SHA-256 of the 32-byte token), `created_at`, `created_by` (`system|admin`), `revoked_at`, `last_used_at`. At most one non-revoked token per order (partial unique index). Raw token is never stored.

### order_items 🔒
`id`, `order_id`, `line_no`, `product_id`, `tier_id`, `variant_id`, `quantity int CHECK (quantity between 1 and 20)` (limit PROPOSED, D-P8),
Snapshot 🔓-on-tracking-page: `product_name`, `tier_display_name`, `size`, `colour`, `image_key`, `unit_price_cents` (quoted), `line_total_cents`,
Snapshot 🔒: `recommended_unit_price_cents`, `est_unit_cost_fen`, `est_unit_domestic_fen`, `pricing_fx_rate`, `est_unit_acquisition_cents`, `value_tier`, `markup_rate`, `min_profit_cents`, `est_unit_weight_g`, `weight_source` (`actual|variant|product|category`), `primary_source_id`, `settings_version_id`,
`fulfillment_status` (see ORDER_LIFECYCLE §3), `fulfillment_updated_at`, `cancelled_reason`.
Snapshots are written at submission and rewritten only on quote revisions **before** payment. After `paid`, snapshot columns are immutable (trigger).

### ➕ order_events 🔒 (customer-visible subset shown on tracking page)
`id`, `order_id`, `order_item_id` (nullable), `type` (`status_change|item_status_change|quote_confirmed|quote_accepted|payment_recorded|note|token_regenerated|email_sent|adjustment`), `from_status`, `to_status`, `message` (human-readable, e.g. "2 of 3 items have arrived at the China warehouse."), `customer_visible bool`, `actor` (`system|admin|customer`), `admin_id`, `data jsonb` (structured payload, e.g. quote totals or profit breakdown), `created_at`.

### ➕ payments 🔒
`id`, `order_id`, `amount_cents`, `method` (`etransfer|cash|other`, list editable later), `reference`, `received_at`, `recorded_by → admins`, `notes`. Full payment required before `paid` (APPROVED D-04).

### ➕ order_adjustments 🔒
`id`, `order_id`, `order_item_id` (nullable), `kind` (`discount|fee|refund|other`), `amount_cents` (signed; negative reduces customer total), `reason`, `customer_visible bool`, `quote_revision`, `created_by`.

## Purchasing, warehouse, hauls

### purchasing_batches 🔒
`id`, `code` (e.g. `PB-2026-11-A`), `status` (`open|purchasing|purchased|closed`), `opened_at`, `purchased_at`, `closed_at`, `actual_cny_to_cad_rate` (nullable until known), `notes`.

### ➕ supplier_orders 🔒
`id`, `batch_id`, `supplier_id`, `platform_order_ref`, `actual_goods_fen` (nullable until paid), `actual_domestic_freight_fen` (nullable), `domestic_allocation_method` (`proportional|equal`, default `proportional`), `status` (`pending|ordered|shipped_domestic|received`), `ordered_at`, `notes`.

### purchasing_batch_items 🔒
`id`, `batch_id`, `supplier_order_id`, `order_item_id`, `quantity`, `actual_unit_cost_fen` (nullable), `allocated_domestic_fen` (computed on supplier-order save), `status` (`queued|ordered|seller_processing|received|cancelled`).
Constraint: an order item's active batch quantity ≤ its quantity.

### warehouse_items 🔒
`id`, `order_item_id`, `unit_index` (1..quantity), `purchasing_batch_item_id`, `status` (`awaiting_arrival|arrived|qc_issue|ready|in_haul|shipped|returned`), `arrived_at`, `weight_g` (actual warehouse weight), `qc_notes`, `photo_keys text[]` (private bucket), `box_removed bool`.
Unique `(order_item_id, unit_index)`.

### ➕ shipping_routes 🔒
`id`, `name` (e.g. `EMS Preferential Line-XN`), `route_class` (`economy|standard_air|priority`), `active`, `notes`.

### hauls 🔒
`id`, `code`, `route_id`, `route_name` (snapshot), `route_class`, `status` (`draft|packing|shipped|in_transit|arrived|closed`), `cost_currency` (`CNY|USD`), `initial_freight_minor`, `refund_minor`, `final_freight_minor` (generated: initial − refund), `actual_fx_to_cad_rate` (CNY→CAD, or USD→CAD = market × bank multiplier), `final_freight_cad_cents` (computed at close), `length_cm`, `width_cm`, `height_cm`, `actual_weight_g` (final parcel), `chargeable_weight_g`, `volumetric_weight_g` (computed, reference only), `warehouse_weight_g` (sum of items, computed), `tracking_number`, `carrier_tracking_url`, `shipped_at`, `arrived_at`, `other_direct_costs_cents`, `notes`.

### ➕ haul_services 🔒
`id`, `haul_id`, `name` (e.g. corner protection), `amount_minor`, `currency`.

### haul_items 🔒
`id`, `haul_id`, `warehouse_item_id unique` (a unit is in at most one haul; moving it requires removal first), `added_at`.

## Reviews

### reviews 🔒 → approved rows projected publicly
`id`, `order_item_id unique`, `product_id`, `stars 1–5`, `quality_rating 1–5`, `value_rating 1–5`, `fit_feedback` (`runs_small|true_to_size|runs_large|not_applicable`), `text`, `display_name` (first name + last initial, generated at submission), `status` (`pending|approved|rejected`), `moderated_by`, `moderated_at`.
Constraint (trigger): order item's order is `completed` and item not cancelled/refunded.

### review_images 🔒
`id`, `review_id`, `storage_key` (private until approved, copied to public bucket on approval), `public_key` (nullable).

## System

### ➕ settings_versions 🔒
Implements the handoff's `settings` entity as immutable versions (D-07).
`id bigserial`, `data jsonb not null` (validated by `SettingsSchema` in `src/contracts/settings.ts`), `note`, `created_by → admins`, `created_at`. Insert-only (UPDATE/DELETE revoked; trigger rejects). Seeded with handoff defaults (PRICING_ENGINE §10).

### admins 🔒
`id`, `auth_user_id unique` (Supabase `auth.users.id`), `email`, `display_name`, `active`.

### audit_logs 🔒
`id`, `admin_id` (nullable for system), `action` (e.g. `order.quote_confirmed`), `entity_type`, `entity_id`, `before jsonb`, `after jsonb`, `ip_hash`, `created_at`. Insert-only.

### ➕ import_batches / import_rows 🔒
See [IMPORTS.md](IMPORTS.md#data-model).

### ➕ email_log 🔒
`id`, `template`, `order_id` (nullable), `custom_request_id` (nullable), `to_email_hash`, `idempotency_key unique`, `resend_id`, `status` (`queued|sent|failed|skipped`), `error`, `created_at`.

### ➕ rate_limit_hits 🔒
`bucket text`, `key_hash text`, `window_start timestamptz`, `count int`, PK `(bucket, key_hash, window_start)`. Purged by cron.

## Snapshot and immutability rules

1. `order_items` pricing snapshot columns: writable while order status ∈ {`request_submitted`, `quote_confirmed`, `awaiting_payment`}; frozen after `paid` (trigger).
2. `settings_versions`, `audit_logs`: insert-only.
3. Profit at completion: the computed actual-profit breakdown is frozen into the `orders.actual_*` columns and into the `data` payload of the `completed` status event. Later edits to batches/hauls do not change a completed order's figures unless an admin explicitly re-opens it (audit-logged).
4. Product edits never touch existing order rows.

## Indexes (initial)

`products(status, category_id)`, GIN `products(search_vector)`, `pg_trgm` on `products.name`, `product_quality_tiers(product_id)`, `orders(status)`, `orders(customer_id)`, `order_items(order_id)`, `order_items(fulfillment_status)`, `warehouse_items(status)`, `haul_items(haul_id)`, `custom_requests(status)`, `reviews(product_id, status)`.

## Migrations workflow

1. Edit Drizzle schema in `src/db/schema/*.ts`.
2. `pnpm db:generate` → new SQL file in `src/db/migrations/`. Hand-written SQL (RLS, triggers, checks) goes in its own numbered migration.
3. `pnpm db:migrate` against local Supabase; `pnpm test:integration`.
4. Never edit a merged migration. Production migrations run only with owner authorization ([DEPLOYMENT.md](DEPLOYMENT.md)).
