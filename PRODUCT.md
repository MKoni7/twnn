# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
Young fashion buyers in Canada, mostly 18–30, shopping clothing, shoes and bags on their phones. Today they arrive through friends, family and word of mouth (owner confirmed 2026-11-24). The second audience is the owner, who runs the admin side (imports, quotes, batches, hauls).

## Product Purpose
twnn sources lawful goods from China for customers in Canada through request and quote: browse the catalogue or ask for something not listed, send a request, receive a confirmed quote, pay by Interac e-Transfer or cash only after accepting it, then follow the order with a private tracking link. Success is a visitor who sends a request.

## Positioning
Two things a visitor should remember (owner, 2026-11-24):
1. Low, real prices: cheaper than retail, and nothing is charged until the quote is confirmed.
2. We find anything: if it is not in the catalogue, tell us and we track it down. Shopping the catalogue is the main focus; the request is a supporting feature, always reachable but never the lead (owner, 2026-11-24).

## Operating Context
- Catalogue built from supplier albums (Yupoo) through the admin import; categories today: Tops, Bottoms, Shoes, Accessories, Bags, Sets. Catalogue prices are estimates in CAD; logistics is estimated separately and everything is confirmed in the quote.
- No customer accounts: a cart of requested items, a wishlist on the device, order access only by a private tracking link.
- Public pages: home, shop (filters, search), Under $50, product, request an item, how it works, track order, cart, wishlist, legal pages.

## Capabilities and Constraints
- Next.js App Router + Tailwind v4 + shadcn/ui; tokens in `src/app/globals.css`; motion system D-D34 (CSS only, reduced motion respected).
- Server recomputes all money; suppliers, costs and margins never appear publicly.
- No fake reviews, statistics, testimonials or urgency (project rule).
- Lawful goods only; branded goods need a brand attestation (D-21). The site must not present itself as a replica or brand-name outlet.

## Brand Commitments
- The name "twnn" is the only binding brand element. It plays on "twinning".
- Future direction (owner, 2026-11-24, not yet scheduled): a twnn clothing line of matching pairs (couples, parent and child, best friends): two pieces that complete each other. Logos should carry this pairs idea.
- Logo references the owner likes (2026-11-24): a debossed monogram pressed into a coloured ground, and a quick brush-script signature with a small caps line under it. No logo, colour or typeface is kept from the current look; the owner wants several logo ideas to choose from (2026-11-24).

## Evidence on Hand
- Real product photos come from supplier albums once published; the production catalogue is currently empty or near-empty.
- No testimonials, customer counts, press or reviews exist. Do not invent them.

## Product Principles
1. Price honesty first: show estimates as estimates, never surprise the buyer.
2. Shop first, ask second: browsing and search lead every page; the request path stays one click away as a secondary option.
3. Phone first: the buyer is on a phone, one thumb, in short sessions.
4. No pressure: no countdowns, fake scarcity or invented proof.

## Accessibility & Inclusion
WCAG 2.2 AA (axe runs in e2e); prefers-reduced-motion respected.
