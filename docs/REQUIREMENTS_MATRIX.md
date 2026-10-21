# REQUIREMENTS MATRIX

Every section of `china_sourcing_platform_handoff.md` → status → where specified → milestone → how verified. Status legend in [PROJECT.md](PROJECT.md#requirement-status-labels-used-across-all-docs).

| § | Requirement | Status | Spec | M | Verification |
|---|---|---|---|---|---|
| — | Lawful goods only; no counterfeit workflows | LOCKED | PROJECT, SECURITY Compliance, D-21 | all | Security review; brand attestation test |
| 1 | Target flow browse → … → completed; request/quote, not checkout-first | LOCKED | PROJECT, ORDER_LIFECYCLE | M4–M6 | E2E 1, 2, 6 |
| 2 | Growth stages A/B/C | Context; Stage A = V1 | PROJECT | — | — |
| 3 | Categories (shoes … small tech; not winter jackets/broad electronics) | LOCKED (catalogue content) | STOREFRONT, seed | M1, M3 | Seed review |
| 3 | Prominent "Request an Item" with images, name, link, colour, size, budget, notes | LOCKED | STOREFRONT, ORDER_LIFECYCLE §11 | M5 | E2E 5 |
| 3 | Admin review/source/contact/convert request | LOCKED | ADMIN Custom Requests | M5 | Integration + E2E |
| 4 | 500+ products; CSV/Excel import required; supplier channels | LOCKED | IMPORTS | M5 | 500-row fixture |
| 5 | Public nav: Shop, Under $50, Request an Item, How It Works, Track Order, Wishlist, Cart | LOCKED (recommended) | STOREFRONT | M3–M5 | E2E nav |
| 5 | Category structure Men/Women/Shoes/Tops/… + subcategories | APPROVED as audience + 2-level categories (D-13) | DATABASE categories, STOREFRONT | M3 | E2E filters |
| 5 | Brand filtering only for legitimate branded goods | LOCKED | SECURITY Compliance, D-21 | M3 | Test: unattested brand cannot activate |
| 6 | No customer accounts; collect name, phone, email, preferred contact, Instagram, notes | LOCKED | STOREFRONT cart, DATABASE customers | M4 | Input schema tests |
| 6 | Wishlist browser-local | LOCKED | STOREFRONT | M3 | E2E |
| 6 | Tracking via tokenized link, no login | LOCKED | SECURITY §4 | M4 | Integration + E2E 4 |
| 7 | Choose product/tier/size/colour/qty → Add to Request → cart subtotal, est. logistics, est. total → Submit Order Request; confirmation note | LOCKED | STOREFRONT, API | M4 | E2E 1 |
| 7 | Order status list | LOCKED labels; APPROVED hybrid model (D-05) | ORDER_LIFECYCLE §2–4 | M4, M6 | Status-machine unit tests |
| 7 | Admin human-readable updates | LOCKED | ORDER_LIFECYCLE §4, ADMIN Orders | M4 | E2E |
| 8 | Public order number + high-entropy token; no auth by number; token hash; revoke/regenerate | LOCKED | SECURITY §4, DATABASE order_access_tokens | M4 | Integration token tests |
| 9 | Request fields incl. category, quality preference, contact; budget buckets; request statuses | LOCKED | STOREFRONT, DATABASE custom_requests, ORDER_LIFECYCLE §11 | M5 | Schema + E2E |
| 10 | Product page contents; "Best value when combined" | LOCKED | STOREFRONT, SHIPPING_ENGINE §4 | M3 | E2E product page |
| 11 | ✓ Quality Verified badge + definition | LOCKED | STOREFRONT | M3 | E2E |
| 12 | Reviews: completed orders only; fields; Verified Purchase; admin approval | LOCKED; mechanism APPROVED (D-15) | STOREFRONT, DATABASE reviews | M7 | Integration + E2E 6 |
| 13 | Quality tiers only when materially different; primary/backup/tier suppliers; supplier private | LOCKED | DATABASE catalogue, D-27 | M3 | Admin E2E; leak canary |
| 14 | Bulk import fields and flow; scraping not foundational; Yupoo later | LOCKED / DEFERRED | IMPORTS | M5 | Import fixtures |
| 15 | Auto-create customers; admin profile metrics | LOCKED; matching APPROVED (D-26) | DATABASE customers, ADMIN Customers | M4–M5 | Integration |
| 16 | Purchasing batches separate from hauls; 7–14 day cadence, buy earlier; customer copy | LOCKED | ORDER_LIFECYCLE §5, STOREFRONT tracking | M6 | M6 criterion 3 |
| 17 | Hauls: route, class, initial freight, refund, final freight, dims, actual/chargeable weight, services, tracking, timestamps, status; orders reflect haul status | LOCKED | DATABASE hauls, ORDER_LIFECYCLE §7 | M6 | Propagation E2E |
| 18 | FX observations; `INTERNAL_CNY_TO_CAD = 0.245` editable | LOCKED | PRICING_ENGINE §1, §10 | M1–M3 | Engine fixtures; settings test |
| 19 | USD quote × USD/CAD × bank multiplier; store separately | LOCKED | PRICING_ENGINE §1 | M2 | Engine fixture |
| 20 | Acquisition cost formula | LOCKED | PRICING_ENGINE §2 | M2 | Fixture 130+5 |
| 21 | Domestic freight as supplier/order-group cost; allocation; equal split acceptable | LOCKED; method APPROVED (D-09) | PRICING_ENGINE §7, DATABASE supplier_orders | M2, M6 | Allocation tests |
| 22 | Minimum profit tiers | LOCKED; boundaries APPROVED (D-12) | PRICING_ENGINE §3 | M2 | Boundary tests |
| 23 | Value-based markups; comparable value guides tier | LOCKED; manual choice APPROVED (D-08) | PRICING_ENGINE §4 | M2–M3 | Unit |
| 24 | Price formula + rounding + manual override | LOCKED | PRICING_ENGINE §5 | M2–M3 | Unit + admin E2E |
| 25 | Rounding rule and examples | LOCKED, amended to round-up (D-01) | PRICING_ENGINE §5 | M2 | Rounding table tests |
| 26 | Real pricing reference points; stay competitive | LOCKED (guidance) | PRICING_ENGINE §5 table | M2 | Reference fixtures |
| 27 | Comparable retail private field | LOCKED | DATABASE product_tier_pricing | M3 | Leak canary |
| 28 | Customer savings test & indicator | LOCKED | PRICING_ENGINE §6 | M2–M3 | Unit |
| 29 | Haul 1 economy data; keep separate from standard air | LOCKED | SHIPPING_ENGINE §1, §7 | M2, M6 | Haul fixture |
| 30–31 | Hauls 2–3 standard air data | LOCKED | SHIPPING_ENGINE §7 | M2, M6 | Haul fixtures |
| 32 | Standard-air baseline $26.32/kg | LOCKED | SHIPPING_ENGINE §7, D-06 | M2 | Fixture |
| 33 | Standard estimator MAX($10, kg × $30) + examples | LOCKED; granularity APPROVED (D-25) | SHIPPING_ENGINE §3 | M2, M4 | Example fixtures |
| 34 | Priority = route cost × 1.10–1.15, manual | LOCKED; customer selectability OPEN (D-O8) | SHIPPING_ENGINE §5 | M4 | Unit |
| 35 | Default weights; belts need override | LOCKED (provisional values) | SHIPPING_ENGINE §2, §8 | M1–M2 | Seed + unit |
| 36 | Bulk classes stored | LOCKED | SHIPPING_ENGINE §9, DATABASE | M1 | Schema |
| 37 | Actual weight if known else default; no auto discount | LOCKED | SHIPPING_ENGINE §2 | M2 | Unit |
| 38 | Volumetric L×W×H/6000, don't apply blindly; store dims | LOCKED | SHIPPING_ENGINE §6 | M2, M6 | Unit |
| 39 | Actual freight allocation by weight share | LOCKED; denominator APPROVED (D-11) | SHIPPING_ENGINE §6 | M2, M6 | Allocation tests |
| 40 | Expected product/shipping/gross profit | LOCKED; freight estimate APPROVED (D-06) | PRICING_ENGINE §8 | M2, M4 | Unit + admin order view |
| 41 | Actual gross profit | LOCKED; actual FX APPROVED (D-10) | PRICING_ENGINE §8 | M6 | Unit + completion test |
| 42 | Admin navigation; dashboard "what needs attention today?" | LOCKED | ADMIN | M1 shell, M7 dashboard | Dashboard count tests |
| 43 | Product admin public/private fields | LOCKED | ADMIN Products, DATABASE | M3 | Admin E2E; leak canary |
| 44 | Order admin show/actions | LOCKED | ADMIN Orders | M4 | E2E 2 |
| 45 | Supplier database private fields | LOCKED | DATABASE suppliers, ADMIN | M3 | Leak canary |
| 46 | Locked technical direction | LOCKED | PROJECT, ARCHITECTURE | M1+ | Review |
| 47 | Authorization public/admin; no RBAC; public never accesses private data | LOCKED | SECURITY §2–3 | M1+ | RLS/auth tests; leak canary |
| 48 | Resend for transactional; Gmail for human | LOCKED | EMAIL | M4–M7 | Email adapter tests |
| 49 | Domain strategy, registrar ≠ hosting | LOCKED principle; name/domain OPEN (D-O5) | DEPLOYMENT §7 | M8 | — |
| 50 | Admin security; server-side Zod validation; never trust client money | LOCKED | SECURITY §3, §5 | M1, M4 | Tamper E2E 3 |
| 51 | No supplier data in APIs/payloads/source/bundles/analytics; public query shapes | LOCKED | SECURITY §2, ARCHITECTURE §4 | M3+ | Leak canary |
| 52 | Upload security | LOCKED | SECURITY §6 | M5 | Upload abuse tests |
| 53 | Secrets never committed; env separation | LOCKED | SECURITY §10, DEPLOYMENT §6 | M0+ | .gitignore; secret scanning |
| 54 | Infrastructure roles | LOCKED | ARCHITECTURE §1, DEPLOYMENT | M1, M8 | — |
| 55 | Local / Preview / Production; prod data separate | LOCKED | DEPLOYMENT §1 | M1, M8 | — |
| 56 | CI gates lint/typecheck/unit/integration/build | LOCKED | TESTING, DEPLOYMENT §4 | M1 | CI run |
| 57 | Analytics events | LOCKED (suggested) | ARCHITECTURE §11 | M7 | Payload tests |
| 58 | Infra cost; cost principle | LOCKED (guidance) | DEPLOYMENT §8 | M8 | Owner approval |
| 59 | Core entities | LOCKED (+ approved additions) | DATABASE | M1 | Schema review |
| 60 | Core relationships | LOCKED | DATABASE overview | M1 | Schema/FK tests |
| 61 | Out of scope for V1 | DEFERRED | PROJECT, DECISIONS | — | Review |
| 62 | One TS app; avoid microservices etc. | LOCKED | ARCHITECTURE §1, §14 | all | Review |
| 63 | Docs to generate (+ optional) | Done: all 13 + IMPORTS, EMAIL; others folded in | docs/ | M0 | This matrix |
| 64 | PROJECT.md concise, authoritative | Done | PROJECT | M0 | Review |
| 65 | Specialized doc loading per agent | Done | AGENTS | M0 | Agent files |
| 66 | Agent workflow after docs stable | Done (owner requested in setup) | AGENTS, `.claude/agents` | M0 | Fresh-session agent load check (PROGRESS M0) |
| 67 | Still open items | OPEN | DECISIONS D-O1…D-O11 | — | Ask owner (visual refs before M8) |
| 68 | Instructions to Claude (24 rules) | Applied | All docs | M0 | Verification in PROGRESS M0 |

## Engineering additions not in the handoff (all APPROVED or PROPOSED, none contradict it)

supplier_orders, product_internal, product_tier_pricing, order_access_tokens, order_events, payments, order_adjustments, shipping_routes, haul_services, settings_versions, import_batches/rows, email_log, rate_limit_hits; quote acceptance and revisions (D-02); `quote_expired`, `cancelled`, `refunded` states; Track Order email lookup (D-16); brand attestation (D-21); internal freight cost setting (D-06).
