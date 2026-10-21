# ORDER LIFECYCLE

State machine lives in `src/domain/orders` as pure transition tables + guards (designed by the orchestrator, implemented by backend-builder, tested exhaustively). Services in `src/server/services` are the only code that changes statuses, always in a transaction that writes `order_events` and `audit_logs`.

Handoff refs: §1, §7, §16, §17, §44. Model: **hybrid order/item status (APPROVED D-05)**.

## 1. Two levels of status

- **Order status** — the commercial relationship (request, quote, payment, handover).
- **Item fulfillment status** — where each order item physically is. Needed because items can be bought in different batches, arrive separately, and travel in different hauls ("2 of 3 items have arrived at the China warehouse").

## 2. Order statuses

| Code | Customer label (handoff §7) | Entered by |
|---|---|---|
| `request_submitted` | Request Submitted | Customer submits |
| `quote_confirmed` | Quote Confirmed | Admin confirms quote revision *n* |
| `awaiting_payment` | Awaiting Payment | Customer accepts revision *n* on tracking page, or admin records acceptance (D-02) |
| `paid` | Paid (then derived fulfillment label, §4) | Admin records full payment (D-04) |
| `ready` | Ready for Pickup / Delivery | Admin, when all active items `arrived` |
| `completed` | Completed | Admin |
| `cancelled` | Cancelled | Admin (any time before `completed`), with reason |
| `quote_expired` | Quote Expired | Cron when `quote_expires_at` passes without acceptance; admin can re-issue |

```text
request_submitted ──confirm quote──► quote_confirmed ──accept──► awaiting_payment ──record payment──► paid
        ▲                               │   ▲                            │                               │
        │                               │   └──── revise quote (n+1) ────┘                               │
        │                               └──expiry──► quote_expired ──re-issue──► quote_confirmed          │
paid ── all active items arrived ──► ready ──► completed
any (except completed) ──► cancelled
```

Guards:
- `confirm quote`: every line has a price; logistics set; `quote_revision += 1`; `quote_expires_at = now + quotes.expiryDays` (default 7, PROPOSED D-O3).
- `accept`: token valid, status `quote_confirmed`, revision presented == current revision, not expired. Records `quote_accepted_revision` and `quote_accepted_via`.
- Revising after acceptance (still unpaid) returns status to `quote_confirmed` with revision *n+1*; re-acceptance required.
- `record payment`: Σ payments ≥ `quoted_total_cents` (full payment, D-04). Partial payments are recorded but don't advance status.
- `ready`: no active item is before `arrived`.
- After `paid`, pricing snapshots are frozen; money changes only via `order_adjustments` (e.g. refunds).

## 3. Item fulfillment statuses

| Code | Customer label | Trigger |
|---|---|---|
| `pending` | — (order not yet paid) | Default |
| `queued` | Paid — awaiting purchasing batch | Order `paid` |
| `purchased` | Purchased | Batch item ordered from supplier |
| `seller_processing` | Seller Processing | Supplier order marked ordered/awaiting shipment |
| `at_warehouse` | China Warehouse | All units of the item received at warehouse |
| `awaiting_consolidation` | Waiting for Consolidation | All units QC-ok and ready for a haul |
| `in_transit` | International Transit | Haul containing its units marked `shipped` |
| `arrived` | Arrived | Haul marked `arrived` |
| `cancelled` | Cancelled | Admin (e.g. unavailable), with reason |
| `refunded` | Refunded | Admin, with linked refund adjustment |

Order for "least advanced" comparisons: `pending < queued < purchased < seller_processing < at_warehouse < awaiting_consolidation < in_transit < arrived`. `cancelled`/`refunded` are excluded from active items.

Unit-level detail: an item with quantity > 1 has one `warehouse_items` row per unit; the item reaches `at_warehouse` when all units arrived, `in_transit` when all units are in shipped hauls. Partial states show in the progress line.

## 4. What the customer sees (tracking page)

- Order status label for pre-payment and post-arrival states.
- While `paid`: the **least-advanced active item** label (e.g. "Seller Processing"), plus an automatic progress line per stage, e.g. `2 of 3 items have arrived at the China warehouse.`
- Per-item list: name, tier, size, colour, qty, quoted price, fulfillment label.
- Timeline of `customer_visible` events (status changes, admin notes).
- Batch-cadence copy (handoff §16): "Standard orders are consolidated into regular China purchasing batches, typically every 7–14 days, to help keep shipping costs lower."
- Never: costs, suppliers, batch/haul internals beyond status and haul tracking number (tracking number shown once shipped — PROPOSED).

## 5. Purchasing batches (separate from hauls — LOCKED)

```text
paid order items → added to an open batch → grouped into supplier orders → owner places orders → actual costs recorded
```
- Cadence ≈ every 7–14 days, but admin can buy any time (no automation).
- Batch statuses: `open → purchasing → purchased → closed`.
- Adding an item creates `purchasing_batch_items` (qty ≤ unbatched qty) and moves the item to `purchased` when its supplier order is marked ordered.
- Supplier order holds actual goods cost and actual domestic freight; allocation per PRICING_ENGINE §7.
- Batch actual CNY→CAD rate entered when funds are converted.

## 6. Warehouse

- Receiving creates/updates `warehouse_items` per unit: arrival time, weight, QC notes, private photos, box removed.
- `qc_issue` units block the item from `awaiting_consolidation` until resolved (return/replace = admin notes + status, no automation).

## 7. International hauls

```text
ready warehouse units → haul (draft) → route selected → packing → shipped (tracking no.) → in_transit → arrived → closed
```
- Haul stores route name/class, initial freight, refund, final freight, dimensions, actual and chargeable weight, value-added services, tracking number, shipped/arrived timestamps, status (handoff §17).
- Status propagation: `shipped` → all included units `shipped`, their items → `in_transit` when all units shipped; `arrived` → items → `arrived`. Each linked order gets a customer-visible event.
- Closing a haul locks its cost figures (edits require re-open, audit-logged) and makes actual freight allocation final.

## 8. Completion and profit

`completed` freezes actual profit (PRICING_ENGINE §8) into the order. If any actual input is missing, admin sees the `incomplete` list and can complete anyway (figures stored with `incomplete=true`). Completion triggers the review-request email ([EMAIL.md](EMAIL.md)).

## 9. Cancellation and refunds

- Before payment: cancel freely with reason.
- After payment: cancel item(s) → `cancelled`; money returned → `refunded` with a negative `order_adjustments` row. Policy (timing, restocking, partial refunds) is **OPEN (D-O2)**; the system records facts only.

## 10. Local delivery / pickup

`delivery_method` (`pickup|delivery|undecided`) and free-text instructions. Exact flow is **OPEN (D-O4)**; no scheduling features in V1.

## 11. Custom item request lifecycle (handoff §9)

`new → reviewing → need_more_info ↔ reviewing → found_option → accepted → converted` ; any → `cannot_source` | `closed`.
- `converted`: admin creates a product (draft) prefilled from the request and links it; the customer can then be sent a normal order link or the admin creates an order request on their behalf (PROPOSED).
- Contacting the customer is manual (EMAIL.md, ADMIN.md contact links).
