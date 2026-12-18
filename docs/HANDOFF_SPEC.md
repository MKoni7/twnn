# HANDOFF — Custom China Sourcing Commerce Platform

## Purpose

Use this file as the source of truth for generating the project Markdown documentation set before implementation begins.

This project is a custom catalogue, sourcing, order-request, consolidation, tracking, and admin platform for products sourced from China.

The platform should support lawful merchandise only, including unbranded goods and legitimate branded goods. Do not design, optimize, source, or operationalize counterfeit-branded sales.

---

# 1. Business Concept

Current process is too manual. Customers often:
- do not know exactly what they want
- want to browse options
- ask for photos/prices repeatedly
- ask the owner to source specific items
- order several items over time
- rely on the owner to purchase, consolidate, ship, and update them

The target flow is:

```text
Browse catalogue
→ choose product / size / colour / quality tier
→ add to request
→ submit order request
→ admin verifies availability and pricing
→ admin confirms final quote
→ customer pays
→ admin purchases products
→ products arrive at China warehouse
→ products are consolidated into international haul
→ customer tracks order
→ order is completed
```

This is not initially a normal checkout-first store.

It is a:
- curated sourcing marketplace
- private/public catalogue
- quote/request workflow
- purchasing batch manager
- China warehouse manager
- international haul tracker
- customer order tracker

---

# 2. Business Growth Plan

## Stage A
- friends
- friends of friends
- direct-link traffic
- no customer accounts
- manual payment
- manual quote confirmation
- mostly local customers

## Stage B
- Instagram/TikTok advertising
- public traffic
- more strangers ordering
- reviews
- stronger analytics
- more automation

## Stage C
- larger public business
- direct online payment
- broader fulfillment
- more automation
- possible direct-to-customer fulfillment where operationally sensible

---

# 3. Product Categories

Typical categories:
- shoes
- hoodies
- shirts
- pants
- sweatpants
- bags
- accessories
- belts
- watches
- socks
- selected small tech items

Not usually:
- winter jackets
- broad electronics catalogue

Prominent feature:
```text
Request an Item
```

Customers should be able to submit:
- image(s)
- item name
- optional link
- colour
- size
- budget
- notes

Admin should be able to:
- review
- source
- contact customer
- convert request into catalogue product

---

# 4. Catalogue Scale

Target:
```text
500+ products
```

Supplier/source channels may include:
- Yupoo
- Taobao
- Weidian
- 1688
- direct supplier contacts

Manual one-by-one entry cannot be the only ingestion method.

V1 needs CSV/Excel import.

---

# 5. Public Navigation

Recommended:
```text
Shop
Under $50
Request an Item
How It Works
Track Order
Wishlist
Cart
```

Possible category structure:
```text
Men
Women
Shoes
Tops
Bottoms
Bags
Accessories
Watches
Tech
Under $50
```

Subcategories may include:
```text
Tops
- T-shirts
- Hoodies
- Sweaters

Bottoms
- Jeans
- Pants
- Sweatpants
- Shorts
```

Brand filtering is allowed only for legitimate branded goods.

---

# 6. Customer Accounts

No customer accounts in V1.

Collect:
- first name
- last name
- phone
- email
- preferred contact method
- optional Instagram username
- notes

Preferred contact:
- SMS
- WhatsApp
- Email

Wishlist:
- browser-local initially

Order tracking:
- tokenized private link
- no login

---

# 7. Order Request Flow

Customer chooses:
- product
- quality tier if applicable
- size
- colour
- quantity

Then:
```text
Add to Request
```

Cart shows:
```text
Product subtotal
Estimated logistics
Estimated total
```

Final action:
```text
Submit Order Request
```

Customer-facing note:
```text
Pricing and availability are confirmed before payment.
```

Statuses:
```text
Request Submitted
→ Quote Confirmed
→ Awaiting Payment
→ Paid
→ Purchased
→ Seller Processing
→ China Warehouse
→ Waiting for Consolidation
→ International Transit
→ Arrived
→ Ready for Pickup / Delivery
→ Completed
```

Admin may add human-readable updates like:
```text
2 of 3 items have arrived at the China warehouse.
```

---

# 8. Accountless Tracking

Each order should have:
- public order number
- high-entropy access token

Example:
```text
/order/1048?t=<secure-random-token>
```

Do not authorize access based on order number alone.

Prefer storing a token hash.

Support token revocation/regeneration.

---

# 9. Request an Item

Fields:
- item name
- images
- optional link
- category
- size
- colour
- quality preference
- budget
- notes
- contact info

Suggested budget buckets:
```text
Under $50
$50–100
$100–150
$150–250
$250+
No strict budget
```

Statuses:
```text
New
Reviewing
Need More Information
Found Option
Accepted
Cannot Source
Converted to Product
Closed
```

---

# 10. Product Page

Show:
- product name
- photos
- estimated price
- variants
- quality tier if relevant
- size
- colour
- quantity
- availability
- verified-quality badge
- reviews
- estimated logistics
- final-price-confirmation note

For weak standalone economics, support:
```text
Best value when combined with other items.
```

---

# 11. Verified Quality

Badge:
```text
✓ Quality Verified
```

Definition:
```text
This exact product or source has previously been ordered and personally inspected.
```

---

# 12. Reviews

Only completed orders may review.

Fields:
- stars
- quality rating
- value rating
- fit feedback
- text
- photos

Display:
```text
Verified Purchase
```

Admin approval before public display.

---

# 13. Multiple Quality Levels

Use customer-facing quality tiers only when materially different.

Example:
```text
Standard
Premium
```

Use when different in:
- materials
- finish
- construction
- QC
- overall quality

Do not create customer-facing quality tiers merely because two similar suppliers exist.

Internally support:
- primary supplier
- backup supplier
- quality-tier suppliers

Example:
```text
Product: white low-top sneaker

Standard
- Supplier A
- ¥260

Premium
- Supplier B
- ¥460
```

Supplier identity remains private.

---

# 14. Bulk Import

V1 must support:
```text
CSV / Excel import
```

Possible fields:
- product name
- category
- subcategory
- CNY cost
- China domestic shipping
- public selling price
- comparable retail
- size options
- colour options
- quality tier
- supplier
- private source URL
- weight
- verified status
- availability
- image references

Flow:
```text
Upload
→ Parse
→ Import Review
→ Fix titles/categories/prices/images
→ Select rows
→ Publish
```

Later:
- supported supplier-catalogue-assisted imports
- possible Yupoo-assisted import

Do not make scraping foundational.

---

# 15. Customers

Automatically create customer records from order activity.

Admin customer profile:
- name
- phone
- email
- preferred contact
- order history
- total spend
- number of products
- active orders
- last order
- notes
- reviews
- lifetime profit estimate if useful

---

# 16. Purchasing Batches

Purchasing batch and international haul are separate entities.

Purchasing batch:
```text
customer orders
→ grouped into China purchasing cycle
→ owner places supplier orders
```

Initial cadence:
```text
roughly every 7–14 days
```

But admin can buy earlier.

Suggested customer copy:
```text
Standard orders are consolidated into regular China purchasing batches, typically every 7–14 days, to help keep shipping costs lower.
```

---

# 17. International Hauls

After items arrive in warehouse:
```text
warehouse items
→ grouped into international haul
→ route selected
→ parcel shipped
```

Store:
- route name
- route class
- initial freight
- refund
- final freight
- dimensions
- actual weight
- chargeable weight
- value-added services
- tracking number
- shipped/arrived timestamps
- status

All linked customer orders should reflect haul status.

---

# 18. FX Data

Older:
```text
¥1,030 → $235.34 CAD
= $0.22849 CAD/CNY

¥444 → $102.19 CAD
= $0.23016 CAD/CNY
```

Weighted older:
```text
≈ $0.22899 CAD/CNY
```

Recent:
```text
¥225 → $37.90 USD → $54.12 CAD
= $0.24053 CAD/CNY

¥620 → $103.88 USD → $148.54 CAD
= $0.23958 CAD/CNY
```

Weighted recent:
```text
≈ $0.23983 CAD/CNY
```

Current internal pricing FX:
```text
INTERNAL_CNY_TO_CAD = 0.245
```

Must be editable.

---

# 19. USD → CAD for Shipping Quotes

Do not calculate:
```text
USD × 1.0388
```

Correct conceptual formula:
```text
Actual CAD Cost
= USD Quote
× Current USD/CAD Rate
× Bank FX Multiplier
```

Observed bank multiplier:
```text
BANK_FX_MULTIPLIER ≈ 1.0388
```

Example:
```text
USD/CAD = 1.3857

1.3857 × 1.0388
≈ 1.4395

$100 USD
≈ $143.95 CAD
```

Store these separately:
- current USD/CAD market rate
- bank FX multiplier

---

# 20. Product Acquisition Cost

Formula:
```text
Acquisition Cost CAD
=
(Product CNY Cost + Allocated China Domestic Shipping CNY)
× Internal CNY/CAD Rate
```

Example:
```text
Product = ¥130
Domestic = ¥5
FX = 0.245

(130 + 5) × 0.245
= $33.075
≈ $33.08 CAD
```

---

# 21. China Domestic Shipping

Do not use:
```text
¥10 × item count
```

Observed examples:
```text
Shoes → ¥15
Shoes → ¥12
Hoodie + T-shirt from same supplier → ¥9 total
```

Treat domestic freight as supplier/order-group cost.

Preferred:
```text
If actual domestic freight known:
    use actual
Else:
    estimate at supplier/order-group level
```

Possible allocation:
```text
Item Domestic Allocation
=
Supplier Domestic Freight
× (Item Cost / Supplier Order Item Cost Total)
```

Equal split is acceptable initially.

---

# 22. Minimum Product Profit

Current tiers:
```text
Acquisition < $15 → $3 minimum profit
$15–$40 → $5
$40–$80 → $8
$80+ → $12
```

---

# 23. Value-Based Markups

Working tiers:
```text
Basic → 20%
Standard → 25%
Strong Value → 30%
Premium Opportunity → 35%
```

Use comparable local value to choose tier.

---

# 24. Product Price Formula

```text
Percentage Profit
= Acquisition Cost × Value Tier Markup
```

```text
Recommended Profit
= MAX(Minimum Profit, Percentage Profit)
```

```text
Raw Selling Price
= Acquisition Cost + Recommended Profit
```

Then:
- round
- allow manual override

---

# 25. Rounding

Working rule:
```text
If selling price < $20:
    round to nearest whole dollar

If selling price >= $20:
    round to nearest $5
```

Examples:
```text
$10.70 → $11
$23.50 → $25
$38.80 → $40
$87.60 → $90
```

---

# 26. Existing Real Pricing

Reference points:
```text
¥120 shoes + domestic → about $40 CAD before international shipping
¥72 shirt + domestic → about $25
¥130 hoodie + domestic → about $40–45
¥260 shoes + domestic → about $80
¥460 shoes + domestic → about $140
¥150 sweatpants + domestic → about $50
```

The engine should remain competitive with these real customer expectations.

---

# 27. Comparable Retail Value

Private internal field:
```text
Comparable Retail Price CAD
```

Purpose:
- guide value tier
- avoid pricing too close to local retail
- identify strong/weak customer value

---

# 28. Customer Savings Test

```text
Estimated Customer Total
= Product Selling Price + Estimated Logistics
```

```text
Customer Savings $
= Comparable Retail - Estimated Customer Total
```

```text
Customer Savings %
= Customer Savings $ / Comparable Retail
```

Internal indicator:
```text
30%+ cheaper → Strong Value
15–30% cheaper → Moderate Value
<15% cheaper → Weak Value
```

---

# 29. Haul 1 — Ocean / Economy

Weights:
```text
T-shirt = 375 g
Sweatpants = 900 g
Belt = 185 g
Bracelet = 125 g
Jeans = 800 g
Shoes = 1,435 g
```

Warehouse total:
```text
3,820 g
```

Final:
```text
5,000 g
39 × 30 × 25 cm
```

Generic volumetric:
```text
39 × 30 × 25 / 6000
≈ 4.875 kg
```

Freight:
```text
First 1 kg = ¥76
Remaining 4 kg = ¥136
Total = ¥212
```

Services:
```text
Corner protection = ¥19.11
Stretch film = ¥15.28
Vacuum packaging = ¥17.00
Total = ¥51.39
```

Total parcel-side:
```text
≈ ¥263.38–¥263.39
```

Keep separate from standard-air model.

---

# 30. Haul 2 — Standard Air

Route:
```text
EMS Preferential Line-XN
```

Weights:
```text
Belts = 605 g total
Shoes = 3,960 g total
Warehouse total = 4,565 g
```

Final:
```text
4,400 g
38 × 35 × 27 cm
```

Freight:
```text
Initial = ¥528
Refund = ¥76
Actual = ¥452
```

Effective:
```text
¥102.73/kg
≈ $24.64 CAD/kg at recent actual FX
```

Boxes removed.

No value-added services.

---

# 31. Haul 3 — Standard Air

Route:
```text
EMS Preferential Line-XN
```

Warehouse:
```text
3,227 g
```

Final:
```text
3,145 g
37 × 28 × 19 cm
```

Freight:
```text
Initial = ¥414
Refund = ¥38
Actual = ¥376
```

Effective:
```text
¥119.55/kg
≈ $28.67 CAD/kg
```

No value-added services.

---

# 32. Standard-Air Baseline

Combined Hauls 2 + 3:
```text
Weight = 7.545 kg
Freight = ¥828
≈ $198.58 CAD
```

Weighted:
```text
≈ $26.32 CAD/kg
```

---

# 33. V1 Standard Shipping Estimator

Working rate:
```text
STANDARD_LOGISTICS_RATE = $30 CAD/kg
```

Formula:
```text
Estimated Logistics
=
MAX(
    $10 minimum,
    Estimated Weight kg × $30
)
```

Examples:
```text
0.15 kg belt → $10 minimum
0.365 kg T-shirt → ~$11
0.83 kg hoodie → ~$25
1.32 kg shoes → ~$40
2.0 kg mixed order → $60
```

This rate is roughly 14% above observed weighted standard-air freight.

---

# 34. Priority Shipping

Do not use standard consolidated estimator.

Use:
```text
Priority Customer Shipping
=
Actual Route Cost CAD × 1.10–1.15
```

Manually confirm.

---

# 35. Default Weights

Current provisional defaults:

```text
T-shirt = 365 g
Hoodie = 830 g
Shoes without box = 1,320 g
```

Observed shoe with probable box:
```text
1,685 g
```

Observed compact belts:
```text
135
155
150
165 g
Average = 151.25 g
```

Belts vary too much for one universal default without subtype/manual override.

---

# 36. Bulk Classes

Internal:
```text
Compact
Normal
Bulky
```

Examples:

Compact:
- jewellery
- socks
- thin belts
- small accessories

Normal:
- T-shirts
- pants
- hoodies
- sweaters

Bulky:
- shoes
- structured bags

Store now for future freight refinement.

---

# 37. Actual vs Estimated Weight

Observed:
```text
Haul 2 final / warehouse = 96.4%
Haul 3 final / warehouse = 97.5%
```

V1 rule:
```text
If actual warehouse weight known:
    use it
Else:
    use product/category default
```

Do not automatically discount by 2–4%.

---

# 38. Volumetric Weight

Generic:
```text
L × W × H / 6000
```

Do not blindly apply.

Example:
```text
Haul 2 volumetric ≈ 5.985 kg
but actual/chargeable was 4.4 kg
```

Store dimensions for future modeling.

---

# 39. Actual Freight Allocation

V1 actual profitability allocation:

```text
Order Freight Share
=
Order Actual Weight / Haul Total Actual Weight
```

```text
Order Actual Freight Cost
=
Haul Actual Freight Cost × Order Freight Share
```

---

# 40. Expected Profit

```text
Expected Product Profit
= Selling Price - Estimated Acquisition Cost
```

```text
Expected Shipping Profit
= Customer Logistics Charge - Estimated Allocated Freight
```

```text
Expected Gross Profit
= Product Profit + Shipping Profit
```

---

# 41. Actual Profit

```text
Actual Gross Profit
=
Customer Revenue
- Actual Acquisition Cost
- Actual Allocated International Freight
- Allocated Value-Added Services
- Other Direct Costs
```

---

# 42. Admin Navigation

```text
Dashboard
Products
Orders
Custom Requests
Customers
Purchasing Batches
Warehouse
Hauls
Suppliers
Reviews
Analytics
Settings
```

Dashboard should answer:
```text
What needs attention today?
```

---

# 43. Product Admin Fields

Public:
- name
- description
- photos
- category
- subcategory
- sizes
- colours
- selling price
- availability
- quality tier
- verified status
- reviews
- active/inactive

Private:
- supplier
- supplier URL
- platform
- source cost CNY
- domestic shipping
- FX rate
- estimated weight
- actual warehouse weight
- bulk class
- shipping class
- box removal
- comparable retail
- value tier
- recommended selling price
- manual override
- expected margin
- last price checked
- notes

---

# 44. Order Admin

Show:
- customer
- items
- variants
- estimate
- source cost
- recommended quote
- estimated product profit
- estimated shipping profit
- expected total profit

Actions:
- confirm quote
- adjust quote
- contact customer
- mark paid
- add to purchasing batch
- cancel

---

# 45. Supplier Database

Private fields:
- name
- platform
- contact
- URL
- specialization
- notes
- reliability
- domestic shipping patterns
- processing speed
- linked products
- quality notes

---

# 46. Locked Technical Direction

Application:
- Next.js
- React
- TypeScript

Styling:
- Tailwind CSS
- shadcn/ui where useful

Hosting:
- Vercel

Database:
- Supabase Postgres

Admin auth:
- Supabase Auth

MFA:
- optional
- NOT mandatory

Authorization:
- required but simple
- `public`
- `admin`

Images/files:
- Cloudflare R2

DNS/edge:
- Cloudflare

Anti-bot:
- Cloudflare Turnstile

Transactional email:
- Resend

Human/manual email:
- Gmail / Google Workspace

Errors:
- Sentry

Analytics:
- PostHog

Repo/CI:
- GitHub
- GitHub Actions

Payments later:
- Stripe

---

# 47. Authorization Decision

Authorization is necessary.

Authentication:
```text
Who are you?
```

Authorization:
```text
What are you allowed to access?
```

V1 only needs:
```text
public
admin
```

Do not build complex RBAC.

Public users must never access:
- supplier URLs
- source costs
- margins
- customers
- private orders
- admin settings
- admin endpoints

---

# 48. Email Decision

Use Resend for:
- order request received
- quote confirmed
- payment received
- major status changes
- haul shipped
- order ready
- review request

Use Gmail / Google Workspace for:
- manual support
- custom sourcing discussion
- customer questions
- exceptions

Long-term domain mailbox examples:
```text
hello@domain.ca
support@domain.ca
```

---

# 49. Domain Strategy

Registrar and hosting are separate.

When choosing a domain:
- compare reputable registrars
- compare renewal cost, not only first-year promo
- cheapest trustworthy registrar is acceptable
- point DNS to Cloudflare/Vercel

Changing registrar later is a:
```text
domain transfer / registrar transfer
```

Application code does not need to move because the registrar changes.

Cloudflare Registrar is a likely long-term option.

---

# 50. Security

Admin:
- email/password
- strong password
- secure session
- rate-limited login
- optional MFA

Public:
- no account

Validation:
- server-side
- Zod or equivalent

Never trust client-submitted:
- price
- freight
- total
- admin fields

Server recalculates everything.

---

# 51. Supplier Data Privacy

Never expose supplier/source data in:
- public APIs
- browser payloads
- page source
- client-side bundles
- analytics

Use dedicated public query shapes/views.

---

# 52. Upload Security

For review/request images:
- restrict MIME type
- restrict size
- safe generated storage keys
- do not execute uploaded content
- object storage
- strip unnecessary metadata where practical

---

# 53. Secrets

Never commit:
- Supabase service key
- Resend key
- R2 credentials
- Stripe secret
- Sentry secret
- private API keys

Separate:
- local
- preview
- production

---

# 54. Infrastructure Roles

Cloudflare:
- DNS
- R2
- Turnstile
- edge protection

Vercel:
- app hosting
- preview deployments
- production deploys

Supabase:
- Postgres
- admin auth
- database platform

Resend:
- transactional email

Sentry:
- error monitoring

PostHog:
- product analytics

GitHub:
- private repo
- CI
- Dependabot

---

# 55. Environments

```text
Local
Preview / Staging
Production
```

Production data must remain separate from development.

---

# 56. CI Gates

Before production:
```text
lint
typecheck
unit tests
integration tests
build
```

---

# 57. Suggested Analytics Events

```text
product_viewed
wishlist_added
request_started
request_submitted
custom_request_submitted
quality_tier_selected
filter_used
order_tracking_viewed
review_submitted
```

---

# 58. Expected Infra Cost

Development:
```text
~$0/month
```

using free tiers where practical.

Production launch estimate:
```text
~US$45/month core
```

primarily:
- Vercel Pro
- Supabase Pro

Cost principle:
```text
Do not save $10–20/month by creating major technical or operational complexity.
```

---

# 59. Core Database Entities

At minimum document:

```text
admins
customers
categories
products
product_variants
product_quality_tiers
suppliers
product_sources
product_images
custom_requests
custom_request_images
orders
order_items
purchasing_batches
purchasing_batch_items
warehouse_items
hauls
haul_items
reviews
review_images
settings
audit_logs
```

Wishlist is browser-local in V1.

---

# 60. Core Relationships

```text
customer
└── orders
    └── order_items
        ├── product
        ├── variant
        ├── quality tier
        ├── purchasing batch item
        ├── warehouse item
        │   └── haul item
        │       └── haul
        └── review
```

```text
product
├── variants
├── quality tiers
├── images
└── sources
    └── supplier
```

---

# 61. Out of Scope for V1

Do not add unless required:
- customer accounts
- loyalty program
- referral program
- direct online checkout
- automatic supplier ordering
- automatic WhatsApp
- complex roles
- microservices
- AI recommendations
- broad automatic scraping
- multi-currency checkout
- direct China-to-customer automation

---

# 62. Architecture Principle

Use one TypeScript application.

Avoid:
- microservices
- unnecessary separate backend
- needless vendors
- speculative infrastructure
- complex RBAC

Prefer:
- Postgres
- typed business logic
- explicit modules
- good tests
- strong docs
- portability

---

# 63. Markdown Files To Generate

Create:

```text
/docs
    PROJECT.md
    ARCHITECTURE.md
    DATABASE.md
    SECURITY.md
    PRICING_ENGINE.md
    SHIPPING_ENGINE.md
    ORDER_LIFECYCLE.md
    ADMIN.md
    STOREFRONT.md
    API.md
    TESTING.md
    DEPLOYMENT.md
    AGENTS.md
```

Optional if useful:
```text
EMAIL.md
IMPORTS.md
ANALYTICS.md
ERROR_HANDLING.md
OBSERVABILITY.md
DOMAIN_AND_DNS.md
```

Do not create files purely for appearance.

---

# 64. PROJECT.md Role

`PROJECT.md` should:
- be concise
- be read often
- define purpose
- define locked architecture
- define non-negotiables
- link to specialized docs

Do not duplicate every detail into PROJECT.md.

---

# 65. Specialized Doc Loading

Examples:

Shipping agent reads:
```text
PROJECT.md
SHIPPING_ENGINE.md
DATABASE.md
```

Storefront agent reads:
```text
PROJECT.md
STOREFRONT.md
API.md
```

Security agent reads:
```text
PROJECT.md
SECURITY.md
ARCHITECTURE.md
DATABASE.md
```

The goal is efficient context loading for coding agents.

---

# 66. Future Agent Workflow

Do not fully design orchestration until docs are stable.

Possible future roles:
- architect
- frontend implementer
- backend/database implementer
- security reviewer
- test agent
- UI reviewer
- code reviewer

Model selection happens after documentation/repo rules are finalized.

---

# 67. Still Open Later

Not yet locked:
- final business/site name
- final domain
- visual identity
- 2–3 design reference websites
- exact Google Workspace timing
- exact payment-provider timing
- direct-shipping policy
- when USD is enabled
- refined freight model
- exact local delivery/pickup flow
- notification cadence

The user specifically wants to provide 2–3 visual-reference websites later. Ask again during visual design.

---

# 68. Instructions to Claude

Generate the Markdown documentation set from this handoff.

Rules:

1. Treat this handoff as source of truth.
2. Do not invent major business rules that contradict it.
3. If an implementation detail is not locked, choose a sensible default and label it as proposed.
4. Keep business logic separate from infrastructure.
5. Avoid duplication.
6. Keep PROJECT.md concise and authoritative.
7. Make formulas explicit.
8. Include examples where helpful.
9. Explicitly define public/private data boundaries.
10. Define server-side validation and authorization.
11. Keep V1 simple.
12. Do not introduce microservices.
13. Do not make MFA mandatory.
14. Keep authorization simple: public/admin.
15. Use Resend for transactional email and Gmail/Google Workspace for human communication.
16. Keep registrar independent from hosting.
17. Preserve manual admin overrides for pricing, shipping, suppliers, and quotes.
18. Keep pricing/shipping constants editable in admin settings.
19. Keep purchasing batches separate from international hauls.
20. Preserve accountless order tracking.
21. Do not build customer accounts in V1.
22. Do not expose supplier data publicly.
23. Do not make scraping a required dependency.
24. Produce docs coherent enough that a separate coding agent could implement the system without needing this chat history.
