# EMAIL

Handoff §48 (LOCKED): **Resend** for transactional email; **Gmail / Google Workspace** for human communication (support, custom sourcing discussion, questions, exceptions). SMS/WhatsApp are manual (prefilled links in admin); no automatic WhatsApp (handoff §61).

## Transactional templates (React Email, `src/lib/email/templates`)

| Template | Trigger | Contains |
|---|---|---|
| `order_request_received` | Order submitted | Order number, items, estimated totals, pricing-confirmation note, tracking link |
| `quote_confirmed` | Admin confirms quote revision | Quoted lines/totals, expiry date, tracking link with Accept button |
| `payment_received` | Order → `paid` | Amount, batch-cadence copy, tracking link |
| `status_update` | Major status changes: items `purchased` (first), all `at_warehouse`, order `cancelled` — and admin "notify customer" toggle on manual updates | Status label, progress line, tracking link |
| `haul_shipped` | Haul containing the order shipped | Tracking number, tracking link |
| `order_ready` | Order → `ready` | Pickup/delivery note (text from settings), tracking link |
| `review_request` | Order → `completed` | Link to tracking page review section |
| `tracking_link` | Track Order lookup or admin regenerate | Tracking link |
| `custom_request_received` | Custom request submitted | Reference, summary, "we'll contact you via {preferred contact}" |

Notification cadence beyond these defaults is **OPEN (handoff §67)**; every customer-facing status change in admin has a "send email" toggle defaulting per this table.

## Rules

- Sent from the server after the business transaction commits; failures never roll back business state.
- `email_log` row per send with `idempotency_key` (`{template}:{entity_id}:{revision|status}`) → duplicates skipped; also passed to Resend's idempotency header.
- Only to the customer's stored email; if no email, admin is shown "contact manually" with prefilled SMS/WhatsApp link.
- Tracking tokens appear only in these emails and the post-submit redirect; email bodies never include costs, supplier data, or internal notes.
- From address: `orders@<domain>`; reply-to: the human support mailbox (`support@`/`hello@` on Google Workspace). **Domain is OPEN (D-O5)** — until verified, local/dev uses Resend's test mode / sandbox recipient only, and production email is blocked.
- Plain-text alternative for every template; no tracking pixels.
- Admin → Settings → email preview and test send to the admin's own address.
