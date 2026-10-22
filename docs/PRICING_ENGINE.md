# PRICING ENGINE

Pure TypeScript in `src/domain/{money,fx,pricing,profit}` (owner: commerce-engine). No I/O; all inputs passed in, including the settings version. Handoff refs: §18–28, §40–41.

## 1. FX inputs (separate, all editable)

| Setting | Default | Status | Use |
|---|---|---|---|
| `internalCnyToCad` | **0.245** | LOCKED (editable) | Product pricing only |
| `usdCadMarketRate` | 1.3857 | LOCKED concept, value PROPOSED as seed | Converting USD shipping quotes |
| `bankFxMultiplier` | **1.0388** | LOCKED concept (observed) | Converting USD shipping quotes |
| Actual CNY→CAD per batch / haul | entered by admin | APPROVED | Actual profitability only |

Reference observations (test fixtures, not settings): older weighted 0.22899 CAD/CNY; recent weighted 0.23983 CAD/CNY.

### USD shipping quote → CAD (LOCKED)
```text
Actual CAD Cost = USD Quote × usdCadMarketRate × bankFxMultiplier
Example: 100 × 1.3857 × 1.0388 = 143.946… → $143.95
```
Never compute `USD × 1.0388` alone.

## 2. Acquisition cost (LOCKED)
```text
Acquisition Cost CAD = (Product CNY Cost + Allocated China Domestic Shipping CNY) × internalCnyToCad
Example: (130 + 5) × 0.245 = 33.075 → displayed $33.08 (kept at full precision internally)
```
- **Estimate** (pricing, quotes): CNY cost and estimated domestic from the tier's primary `product_sources` row. Domestic estimate is per-unit from the source (supplier/order-group estimate, not `¥10 × item count`).
- **Actual** (profitability): actual unit cost + allocated actual domestic freight from the supplier order ([§7](#7-domestic-freight-allocation)), converted with the batch's actual rate.

## 3. Minimum profit (LOCKED values; boundaries APPROVED)

| Acquisition cost (CAD) | Minimum profit |
|---|---|
| `< 15` | $3 |
| `≥ 15 and < 40` | $5 |
| `≥ 40 and < 80` | $8 |
| `≥ 80` | $12 |

## 4. Value-based markups (LOCKED working values)

| Value tier | Markup |
|---|---|
| `basic` | 20% |
| `standard` | 25% |
| `strong_value` | 30% |
| `premium_opportunity` | 35% |

Admin chooses the value tier per quality tier (APPROVED D-08), guided by comparable retail and the savings indicator (§6). No automatic selection.

## 5. Price formula

```text
Percentage Profit  = Acquisition × Markup(valueTier)                (LOCKED)
Recommended Profit = MAX(MinimumProfit(Acquisition), Percentage Profit) (LOCKED)
Raw Selling Price  = Acquisition + Recommended Profit                (LOCKED)
Recommended Price  = RoundUp(Raw Selling Price)                      (LOCKED — D-01)
Effective Price    = Manual Override ?? Recommended Price            (LOCKED: overrides allowed)
```

### Rounding (LOCKED, D-01: always round up)
```text
If Raw < $20.00:  ceil to next whole dollar
If Raw ≥ $20.00:  ceil to next multiple of $5
Exact values are unchanged: $19.00 → $19, $20.00 → $20, $25.00 → $25
```
| Raw | Price |
|---|---|
| 10.70 | 11 |
| 19.01 | 20 |
| 19.99 | 20 |
| 20.00 | 20 |
| 20.01 | 25 |
| 23.50 | 25 |
| 38.80 | 40 |
| 87.60 | 90 |

Rounding up always satisfies the minimum profit, so no floor guard is needed.

### Manual override
- Stored on `product_tier_pricing.manual_override_price_cents` with a reason.
- Engine returns warnings (not errors) when override `< Acquisition + MinimumProfit` (`BELOW_MIN_PROFIT`) or `< Acquisition` (`BELOW_COST`). Admin UI shows them; saving still allowed.
- Import "public selling price" populates the override when it differs from the recommended price ([IMPORTS.md](IMPORTS.md)).

### Worked examples (test fixtures; markup 20% `basic` unless stated)

| Handoff reference (§26) | Inputs | Acquisition | Profit | Raw | Price | Handoff expectation |
|---|---|---|---|---|---|---|
| ¥120 shoes | ¥120 + ¥15 | 33.075 | max(5, 6.615)=6.615 | 39.69 | **40** | ~$40 ✓ |
| ¥72 shirt | ¥72 + ¥5 | 18.865 | max(5, 3.773)=5 | 23.865 | **25** | ~$25 ✓ |
| ¥130 hoodie | ¥130 + ¥5 | 33.075 | 6.615 | 39.69 | **40** (25% → 41.34 → **45**) | $40–45 ✓ |
| ¥260 shoes | ¥260 + ¥10 | 66.15 | max(8, 13.23) | 79.38 | **80** | ~$80 ✓ |
| ¥260 shoes | ¥260 + ¥15 | 67.375 | 13.475 | 80.85 | **85** | ~$80 (round-up consequence, documented) |
| ¥460 shoes | ¥460 + ¥15 | 116.375 | max(12, 23.275) | 139.65 | **140** | ~$140 ✓ |
| ¥150 sweatpants | ¥150 + ¥10 | 39.2 | max(5, 7.84) | 47.04 | **50** | ~$50 ✓ |

## 6. Comparable retail and customer savings (LOCKED formulas; internal only)
```text
Estimated Customer Total = Effective Price + Standalone Estimated Logistics
Customer Savings $       = Comparable Retail − Estimated Customer Total
Customer Savings %       = Customer Savings $ / Comparable Retail
Indicator: ≥ 30% → strong ; ≥ 15% and < 30% → moderate ; < 15% → weak
```
Comparable retail is private (`product_tier_pricing.comparable_retail_cents`). If absent, indicator = `unknown`. Never shown publicly.

## 7. Domestic freight allocation

Status: LOCKED principle; method APPROVED (D-09). Domestic freight is a supplier/order-group cost (handoff §21).
```text
If actual supplier-order domestic freight is known: use it
Else: use the per-unit estimate from the source

Proportional (default):
  Item Allocation = Supplier Domestic Freight × (Item Cost / Supplier Order Item Cost Total)
Equal (selectable per supplier order):
  Item Allocation = Supplier Domestic Freight / number of units
```
Allocation is in integer fen using the largest-remainder method so allocations sum exactly to the total. Quantity > 1 counts as that many units (cost-weighted).

## 8. Profit

### Expected (at quote; LOCKED formulas)
```text
Expected Product Profit  = Σ line (Selling Price − Estimated Acquisition Cost) × qty
Expected Shipping Profit = Customer Logistics Charge − Estimated Allocated Freight
Estimated Allocated Freight = Σ estimated weight kg × estimatedFreightCostCadPerKg   (APPROVED D-06; default 26.32)
Expected Gross Profit    = Expected Product Profit + Expected Shipping Profit + Σ adjustments
```

### Actual (at completion; LOCKED formula)
```text
Actual Gross Profit =
    Customer Revenue (Σ payments − refunds)
  − Actual Acquisition Cost (actual unit cost + allocated actual domestic) × batch actual rate
  − Actual Allocated International Freight          (SHIPPING_ENGINE §6)
  − Allocated Value-Added Services                   (SHIPPING_ENGINE §6)
  − Other Direct Costs (order-level + allocated haul-level)
```
Missing actuals (e.g. batch rate not entered) → result flagged `incomplete` with the list of missing inputs; never silently substituted with estimates.

## 9. Precision and rounding points

| Quantity | Precision |
|---|---|
| Internal computation | `decimal.js`, ≥ 20 significant digits |
| Acquisition cost (stored snapshot) | rounded half-up to cents |
| Selling price | §5 round-up, whole dollars |
| Logistics estimate | SHIPPING_ENGINE §3 (whole dollars) |
| Profits, allocations stored | cents (half-up) / fen (largest remainder) |
| Displayed rates | 5 decimals |

## 10. Settings

Seed `settings_versions` row 1 (all editable in Admin → Settings; each save creates a new version):

```jsonc
{
  "fx": { "internalCnyToCad": 0.245, "usdCadMarketRate": 1.3857, "bankFxMultiplier": 1.0388 },
  "pricing": {
    "minProfitTiers": [ {"fromCad": 0, "profitCad": 3}, {"fromCad": 15, "profitCad": 5},
                        {"fromCad": 40, "profitCad": 8}, {"fromCad": 80, "profitCad": 12} ],
    "valueTierMarkups": { "basic": 0.20, "standard": 0.25, "strong_value": 0.30, "premium_opportunity": 0.35 },
    "rounding": { "mode": "ceil", "thresholdCad": 20, "belowStepCad": 1, "aboveStepCad": 5 },
    "savingsThresholds": { "strong": 0.30, "moderate": 0.15 }
  },
  "shipping": { /* see SHIPPING_ENGINE §8 */ },
  "storefront": { "underPriceThresholdCad": 50 },
  "quotes": { "expiryDays": 7 },
  "customerCopy": { "etransferEmail": "", "paymentInstructions": "…", "pickupDeliveryNote": "…", "taxNote": "…" }  // D-D1/D-D4/D-D11, draft copy
}
```
Rounding `mode` is fixed to `ceil` by D-01; the field exists only so a future decision doesn't require a migration.

## 11. Repricing (APPROVED D-07)

Public prices are materialized on `product_quality_tiers.current_price_cents`.
1. Admin edits settings → new version saved but **not applied**.
2. Repricing preview lists every tier whose recommended price would change (old → new, override tiers flagged as unaffected).
3. Admin applies → transaction updates `recommended_price_cents`, `current_price_cents` (non-override tiers), `priced_settings_version_id`; audit-logged.
4. Existing orders are never touched. New order requests price from the tier's materialized price; quote revisions may re-price against the current version (admin sees the diff).

## 12. Engine API (signatures fixed in `src/contracts/engine.ts`)

`acquisitionCost`, `minimumProfit`, `recommendedPrice`, `roundSellingPrice`, `evaluateOverride`, `savingsIndicator`, `allocateDomesticFreight`, `usdQuoteToCad`, `expectedProfit`, `actualProfit`. Each returns values plus a `breakdown` object used for admin display and audit snapshots.
