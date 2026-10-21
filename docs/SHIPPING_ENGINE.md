# SHIPPING ENGINE

Pure TypeScript in `src/domain/shipping` and `src/domain/profit` (owner: commerce-engine). Handoff refs: §29–39.

## 1. Route classes

| Class | Customer estimator | Status |
|---|---|---|
| `standard_air` (e.g. EMS Preferential Line-XN) | Standard estimator (§3) | LOCKED |
| `priority` | Manually quoted (§5) | LOCKED |
| `economy` (ocean/economy, Haul 1) | Not offered to customers in V1; recorded on hauls only. Kept separate from the standard-air model. | LOCKED (separation) |

## 2. Weight resolution (LOCKED, handoff §37)

For each unit, the first available:
1. Actual warehouse weight of that unit (`warehouse_items.weight_g`)
2. Variant weight override
3. Product estimated weight (`product_internal.estimated_weight_g`)
4. Category default weight
5. Missing → line flagged `WEIGHT_MISSING`; product cannot be published until resolved.

No automatic 2–4% discount from warehouse to final weight (observed ratios 96.4%/97.5% are reference only).

Provisional defaults (seeded, editable): T-shirt 365 g, hoodie 830 g, shoes without box 1,320 g. Observed shoe with probable box 1,685 g. Belts vary (compact 135–165 g, average 151.25 g) → belts need per-product weight; no universal belt default.

## 3. Standard logistics estimate (LOCKED formula; rounding APPROVED D-25)

```text
Estimated Logistics = RoundHalfUpWholeDollar( MAX( minimumCad, Σ unit weight kg × standardRateCadPerKg ) )
standardRateCadPerKg = 30   minimumCad = 10
```
- Applied **per order request** (the cart), not per item: the minimum is charged once.
- Handoff examples (fixtures):

| Order | Calc | Estimate |
|---|---|---|
| 0.15 kg belt | max(10, 4.50) | $10 |
| 0.365 kg T-shirt | 10.95 | $11 |
| 0.83 kg hoodie | 24.90 | $25 |
| 1.32 kg shoes | 39.60 | $40 |
| 2.0 kg mixed | 60.00 | $60 |

The $30/kg rate is ≈14% above the observed weighted standard-air cost ($26.32/kg).

## 4. Product page standalone estimate

Product page shows the single-unit estimate (§3 applied to one unit). If `minimumCad > weight kg × rate` (the minimum dominates), the product carries `best_value_combined = true` and displays **"Best value when combined with other items."** (handoff §10). Flag recomputed on repricing and product save.

## 5. Priority shipping (LOCKED)

Not estimated by the standard model.
```text
Priority Customer Shipping = Actual Route Cost CAD × priorityMultiplier
priorityMultiplier ∈ [1.10, 1.15], default 1.15, chosen by admin per quote
```
Route cost entered by admin (CNY or USD; USD converted per PRICING_ENGINE §1). Always manually confirmed in the quote. Whether customers can request priority at submission is **OPEN (D-O8)**; until decided, the request form offers a "I need this urgently" note checkbox only, and priority is set by admin.

## 6. Actual haul cost and allocation (LOCKED formulas; denominator APPROVED D-11)

```text
Final Freight          = Initial Freight − Refund                       (in haul currency)
Final Freight CAD      = Final Freight × haul actual FX rate
Services CAD           = Σ haul_services × FX
Haul Items Weight      = Σ warehouse weight of units in the haul
Order Freight Share    = Order's units' warehouse weight in haul / Haul Items Weight
Order Actual Freight   = Final Freight CAD × Order Freight Share
Order Services         = Services CAD × Order Freight Share
Order Other Haul Costs = haul other_direct_costs × Order Freight Share
```
- Shares use summed **item warehouse weights** so all shares sum to exactly 1; allocation in cents uses largest remainder.
- An order split across hauls sums its allocations over all hauls.
- Final parcel weight, chargeable weight, dimensions and volumetric weight are stored for future modeling but do not change allocation in V1.

### Volumetric (reference only, handoff §38)
```text
Volumetric kg = L × W × H (cm) / 6000
```
Computed and displayed; never applied automatically.

## 7. Historical hauls (fixtures for tests)

| Haul | Route class | Warehouse g | Final g | Dims cm | Freight | Services | Notes |
|---|---|---|---|---|---|---|---|
| 1 | economy | 3,820 (375+900+185+125+800+1,435) | 5,000 | 39×30×25 (vol 4.875 kg) | ¥76 first kg + ¥136 = ¥212 | ¥19.11 + ¥15.28 + ¥17.00 = ¥51.39 | Total ¥263.39 |
| 2 | standard_air | 4,565 (605 + 3,960) | 4,400 | 38×35×27 (vol 5.985 kg) | ¥528 − ¥76 = ¥452 | none | ¥102.73/kg ≈ $24.64/kg @0.23983; boxes removed |
| 3 | standard_air | 3,227 | 3,145 | 37×28×19 | ¥414 − ¥38 = ¥376 | none | ¥119.55/kg ≈ $28.67/kg |
| 2+3 | — | — | 7,545 | — | ¥828 ≈ $198.58 | — | $26.32/kg baseline |

Effective per-kg figures use **final** weight (as in the handoff); allocation (§6) uses item warehouse weights.

## 8. Settings (part of `settings_versions.data.shipping`)

```jsonc
{
  "standardRateCadPerKg": 30,
  "standardMinimumCad": 10,
  "estimatedFreightCostCadPerKg": 26.32,     // APPROVED D-06, for expected shipping profit
  "priorityMultiplierMin": 1.10,
  "priorityMultiplierMax": 1.15,
  "priorityMultiplierDefault": 1.15,
  "volumetricDivisor": 6000,
  "defaultWeightsG": { "tshirt": 365, "hoodie": 830, "shoes_no_box": 1320 }
}
```
Category default weights live on `categories.default_weight_g` and are seeded from these values.

## 9. Bulk classes (store now, no logic in V1)

`compact` (jewellery, socks, thin belts, small accessories), `normal` (T-shirts, pants, hoodies, sweaters), `bulky` (shoes, structured bags). Stored on product/category for future freight refinement (refined freight model is **OPEN**).

## 10. Engine API (signatures in `src/contracts/engine.ts`)

`resolveUnitWeight`, `standardLogisticsEstimate`, `standaloneEstimate`, `priorityShippingCharge`, `volumetricWeight`, `haulFinalFreight`, `allocateHaulCosts`.
