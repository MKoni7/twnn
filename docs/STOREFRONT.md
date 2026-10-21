# STOREFRONT

Public routes under `src/app/(store)` and `src/app/order` (owner: frontend-builder). Mobile-first (most traffic will come from shared links and later Instagram/TikTok). Visual identity is **OPEN (D-O7)**: until the owner provides 2–3 reference websites, use a clearly provisional neutral theme built entirely on design tokens (CSS variables) so it can be re-skinned without component rewrites.

Data comes only from public DTOs (`src/contracts/public.ts`) via `src/server/public/*`. Never import admin/server/db modules.

## Navigation (handoff §5, LOCKED as recommendation)

Header: **Shop · Under $50 · Request an Item · How It Works · Track Order · Wishlist · Cart**.
Shop facets: Men / Women (audience filter, D-13), Shoes, Tops (T-shirts, Hoodies, Sweaters), Bottoms (Jeans, Pants, Sweatpants, Shorts), Bags, Accessories, Watches, Tech, Under $50 (price ≤ threshold, D-14). Brand filter shown only when branded (attested) products exist.

## Pages

| Route | Purpose |
|---|---|
| `/` | Intro to the service, featured categories/products, "Request an Item" prominent, How it works summary. Only real content. |
| `/shop`, `/shop/[category]/[sub?]` | Grid with filters (category, audience, price, size, tier available, verified, brand), sort (newest, price), search (Postgres FTS + trigram). Server-rendered, URL-state filters, paginated. |
| `/under-50` | Shop preset. |
| `/product/[slug]` | Product page (below). |
| `/request-item` | Custom request form. |
| `/how-it-works` | Process, batch cadence copy, pricing-confirmation note, verified-quality definition, shipping explanation. |
| `/track` | Order number + email → emails tracking link (generic response). |
| `/order/[number]?t=` | Private tracking page (ORDER_LIFECYCLE §4), quote acceptance, reviews after completion. |
| `/wishlist` | Browser-local wishlist. |
| `/cart` | Request cart + submission form. |
| `/privacy`, `/terms` | Placeholders flagged OPEN until owner supplies text; no invented legal text. |

## Product page (handoff §10)

Shows: name, photos (gallery), **estimated price** (effective price of selected tier), quality tier selector (only if >1 customer-facing tier; each with description of the material difference), size, colour, quantity (1–20), availability per variant, **✓ Quality Verified** badge with tooltip "This exact product or source has previously been ordered and personally inspected." (only when flagged), approved reviews with **Verified Purchase** label (empty state when none — never placeholders), estimated logistics for one unit, "Best value when combined with other items." when flagged, and the note **"Pricing and availability are confirmed before payment."** Primary action: **Add to Request**. Secondary: wishlist toggle.

## Cart / request (handoff §7)

- Stored in `localStorage` as `{ productId, tierId, variantId, quantity }[]` only (versioned key; try/catch; works if storage unavailable).
- Cart page fetches current public prices server-side and shows: **Product subtotal**, **Estimated logistics** (order-level, SHIPPING_ENGINE §3), **Estimated total**, and the pricing-confirmation note. Unavailable/inactive lines are flagged and excluded.
- Submission form: first name, last name, phone, email, preferred contact (SMS / WhatsApp / Email), optional Instagram, notes, "urgent" checkbox (D-O8 placeholder), Turnstile. Phone or email required; the chosen preferred contact's field is required.
- **Submit Order Request** → server re-prices and creates the order → redirect to the tracking page (token in URL) + confirmation email. Cart cleared on success.

## Request an Item (handoff §3, §9)

Fields: item name, images (≤ 6), optional link, category, size, colour, quality preference, budget bucket (Under $50, $50–100, $100–150, $150–250, $250+, No strict budget), notes, contact info (same as cart), Turnstile. Confirmation shows request reference and says the owner will contact them via their preferred method.

## Tracking page

- Status, progress line, item list, quoted totals, timeline, batch-cadence copy, haul tracking number once shipped.
- `quote_confirmed`: quote breakdown + **Accept quote** button (+ "questions? contact us" via the business's support email). Expired quotes show expired state.
- `awaiting_payment`: payment instructions (text configured in settings; method details OPEN until owner provides).
- `completed`: per-item **Leave a review** (stars, quality, value, fit feedback, text, photos).
- Headers: `no-referrer`, `no-store`, `noindex`.

## Wishlist (handoff §6)

Browser-local list of product IDs; page renders current public data; "Add to Request" from wishlist. Fires `wishlist_added`.

## Accessibility and quality bar

WCAG 2.2 AA target: semantic HTML, labelled form controls, focus states, keyboard-operable selectors/gallery, colour contrast via tokens, `prefers-reduced-motion`. Lighthouse mobile performance ≥ 85 on product and shop pages (images pre-sized). No layout shift from images (dimensions stored).

## Analytics events

Fire the handoff §57 events from the appropriate interactions with sanitized properties (ARCHITECTURE §11).
