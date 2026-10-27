# ADMIN

Route prefix `/admin` (owner: backend-builder). Desktop-first but usable on a phone (the owner will update statuses on the go). Every screen loads through `requireAdmin()`. Every control performs a real, persisted action — no placeholder buttons.

Navigation (handoff §42, LOCKED): **Dashboard · Products · Orders · Custom Requests · Customers · Purchasing Batches · Warehouse · Hauls · Suppliers · Reviews · Analytics · Settings**.

UX direction (provisional, separate from storefront): dense data tables, keyboard-friendly forms, clear status chips, money always labelled with currency, private-data screens visually marked "Internal".

## Dashboard — "What needs attention today?"

Cards with counts linking to filtered lists (all counts are real queries):
- New order requests awaiting quote
- Quotes accepted, awaiting payment
- Quotes expiring within 48 h / expired
- Paid items not yet in a purchasing batch (and days since oldest paid)
- Open batch age vs 7–14-day cadence
- Supplier orders without actual cost / domestic freight entered
- Warehouse units with QC issues; items waiting for consolidation (total weight)
- Hauls shipped without arrival after N days (PROPOSED N=21)
- Orders ready for pickup/delivery
- New / need-more-info custom requests
- Reviews pending approval
- Failed emails

## Products

- List: search, filters (status, category, tier presence, verified, availability, missing weight/image/price), bulk activate/deactivate.
- Editor sections: **Public** (name, description, photos, category/subcategory, audience, brand + attestation, sizes/colours → variants, availability, quality tiers, verified status, active) and **Internal** (handoff §43 private fields: supplier sources per tier with primary/backup, URL, platform, CNY cost, domestic estimate, FX in use (read-only from settings), estimated weight, actual warehouse weight (read-only, latest observed), bulk class, shipping class, box removal, comparable retail, value tier, recommended price, manual override + reason, expected margin, savings indicator, last price checked, notes).
- Live engine panel: acquisition, min profit, markup, raw, recommended, effective price, margin, standalone logistics, savings %, warnings.
- Import entry point → [IMPORTS.md](IMPORTS.md).

## Orders

- List: status tabs (order status + "in fulfillment" derived), search by number/customer, filters.
- Detail (handoff §44): customer + contact links; items with variants, tier, qty; estimate at submission; source cost; recommended quote; per-line editable quoted price; logistics (standard estimate or priority calc); adjustments; estimated product / shipping / total profit; quote revision history; payments; fulfillment per item (batch, warehouse units, haul); timeline; tracking link tools.
- Actions: **Confirm quote**, **Adjust quote** (new revision), **Record acceptance** (customer agreed by phone/WhatsApp), **Contact customer** (prefilled `mailto:` / `sms:` / `wa.me` with templated text — manual send, no automation), **Record payment**, **Add to purchasing batch**, **Add customer-visible update**, **Mark ready**, **Complete**, **Cancel** (reason), **Cancel/refund item**, **Copy / regenerate / revoke tracking link**, **Resend email**.

## Custom Requests

List by status; detail with private images (signed URLs), customer contact links, status changes (handoff §9 statuses), admin notes, **Convert to product** (creates draft product prefilled, links request).

## Customers

Profile (handoff §15): name, phone, email, preferred contact, Instagram, order history, total spend, number of products, active orders, last order, notes, reviews, lifetime profit estimate. Actions: edit, merge duplicates, delete PII (PROPOSED).

## Purchasing Batches

Create/open batch; add paid unbatched items (grouped by primary supplier automatically, editable); per supplier order: platform order ref, actual goods cost, actual domestic freight, allocation method, status; batch actual CNY→CAD rate; status transitions; expected vs actual acquisition comparison.

## Warehouse

Units awaiting arrival (by batch/supplier), receive unit (weight g, photos, QC notes, box removed), QC issue handling, "ready for consolidation" list with running weight total and per-order grouping.

## Hauls

Create haul from ready units; route + class; initial freight, refund, final freight (computed), currency + actual FX; value-added services lines; dimensions, actual and chargeable weight, volumetric (computed, reference); tracking number/URL; shipped/arrived timestamps; status transitions that propagate to items/orders; allocation preview per order; close haul.

## Suppliers

Private supplier database (handoff §45): name, platform, contact, URL, specialization, notes, reliability, domestic shipping patterns, processing speed, linked products (via sources), quality notes. Archive instead of delete.

## Reviews

Pending queue with photos (private), approve/reject, approved list; approval copies photos to public bucket.

## Analytics

V1: internal business reports from Postgres (orders by status, revenue, expected vs actual profit by month, average logistics margin, top products, conversion request→paid) plus a link to PostHog for funnel/traffic. No vanity or fabricated metrics. Metric definitions: D-D27.

## Settings

- Pricing/FX/shipping settings form (PRICING_ENGINE §10, SHIPPING_ENGINE §8) with version history and diff; save creates a new version.
- Repricing preview + apply (PRICING_ENGINE §11).
- Categories (2-level) with default weights and bulk classes.
- Shipping routes.
- Admin profile: password change, optional MFA enrolment.
- Email template preview / test send.
