import type { ActualProfitFn, ExpectedProfitFn } from "@/contracts/engine";
import { cents } from "@/contracts/money";
import {
  assertInt,
  assertNonNegInt,
  assertNonNegative,
  assertPositive,
  assertPositiveInt,
  centsToDollars,
  D,
  dec,
  fenToYuan,
  str,
  toCentsHalfUp,
} from "../money";

/**
 * PRICING_ENGINE §8 expected profit. Product profit = sum (price - estimated acquisition) x qty;
 * allocated freight = (sum of estimated kg) x CAD/kg rounded half-up to cents once;
 * shipping profit = customer logistics - allocated freight; gross = product + shipping + adjustments.
 */
export const expectedProfit: ExpectedProfitFn = ({
  lines,
  customerLogisticsCents,
  adjustmentsCents,
  estimatedFreightCostCadPerKg,
}) => {
  assertNonNegInt(customerLogisticsCents, "customerLogisticsCents");
  assertInt(adjustmentsCents, "adjustmentsCents");
  const freightRate = dec(estimatedFreightCostCadPerKg);
  assertNonNegative(freightRate, "estimatedFreightCostCadPerKg");
  let productProfit = 0;
  let totalGrams = new D(0);
  for (const line of lines) {
    assertNonNegInt(line.unitPriceCents, "unitPriceCents");
    assertNonNegInt(line.estUnitAcquisitionCents, "estUnitAcquisitionCents");
    assertNonNegInt(line.estUnitWeightG, "estUnitWeightG");
    assertPositiveInt(line.quantity, "quantity");
    productProfit += (line.unitPriceCents - line.estUnitAcquisitionCents) * line.quantity;
    totalGrams = totalGrams.plus(new D(line.estUnitWeightG).times(line.quantity));
  }
  const totalKg = totalGrams.div(1000);
  const freightExact = totalKg.times(freightRate);
  const allocatedFreight = toCentsHalfUp(freightExact);
  const shippingProfit = customerLogisticsCents - allocatedFreight;
  const gross = productProfit + shippingProfit + adjustmentsCents;
  return {
    expectedProductProfitCents: cents(productProfit),
    estimatedAllocatedFreightCents: allocatedFreight,
    expectedShippingProfitCents: cents(shippingProfit),
    expectedGrossProfitCents: cents(gross),
    breakdown: {
      totalEstimatedWeightKg: str(totalKg),
      estimatedFreightCostCadPerKg: str(freightRate),
      estimatedAllocatedFreightCadExact: str(freightExact),
      customerLogisticsCad: str(centsToDollars(customerLogisticsCents)),
      adjustmentsCad: str(centsToDollars(adjustmentsCents)),
      expectedProductProfitCad: str(centsToDollars(productProfit)),
      expectedShippingProfitCad: str(centsToDollars(shippingProfit)),
      expectedGrossProfitCad: str(centsToDollars(gross)),
    },
  };
};

/**
 * PRICING_ENGINE §8 actual profit. Gross = revenue - acquisition - freight - services - other.
 * Each purchasing line is rounded half-up to cents on its own; a line with any null input is
 * skipped whole and listed in `missing`. A null haul component contributes 0 and is listed.
 * Nothing is ever substituted by an estimate.
 */
export const actualProfit: ActualProfitFn = ({
  revenueCents,
  purchasingLines,
  haulAllocations,
  orderOtherDirectCostsCents,
}) => {
  assertInt(revenueCents, "revenueCents");
  assertNonNegInt(orderOtherDirectCostsCents, "orderOtherDirectCostsCents");
  const missing: string[] = [];

  let acquisition = 0;
  for (const line of purchasingLines) {
    assertPositiveInt(line.quantity, `quantity[${line.key}]`);
    const prefix = `purchasingLines.${line.key}`;
    const { actualUnitCostFen: unitCost, allocatedDomesticFen: domestic, batchCnyToCadRate: batchRate } = line;
    if (unitCost === null) missing.push(`${prefix}.actualUnitCostFen`);
    if (domestic === null) missing.push(`${prefix}.allocatedDomesticFen`);
    if (batchRate === null) missing.push(`${prefix}.batchCnyToCadRate`);
    if (unitCost === null || domestic === null || batchRate === null) continue;
    assertNonNegInt(unitCost, `actualUnitCostFen[${line.key}]`);
    assertNonNegInt(domestic, `allocatedDomesticFen[${line.key}]`);
    const lineRate = dec(batchRate);
    assertPositive(lineRate, `batchCnyToCadRate[${line.key}]`);
    acquisition += toCentsHalfUp(fenToYuan(unitCost * line.quantity + domestic).times(lineRate));
  }

  let freight = 0;
  let services = 0;
  let other: number = orderOtherDirectCostsCents;
  for (const haul of haulAllocations) {
    const prefix = `haulAllocations.${haul.haulId}`;
    for (const [name, value] of [
      ["freightCents", haul.freightCents],
      ["servicesCents", haul.servicesCents],
      ["otherCents", haul.otherCents],
    ] as const) {
      if (value === null) {
        missing.push(`${prefix}.${name}`);
        continue;
      }
      assertNonNegInt(value, `${name}[${haul.haulId}]`);
      if (name === "freightCents") freight += value;
      else if (name === "servicesCents") services += value;
      else other += value;
    }
  }

  const gross = revenueCents - acquisition - freight - services - other;
  return {
    incomplete: missing.length > 0,
    missing,
    revenueCents: cents(revenueCents),
    acquisitionCents: cents(acquisition),
    freightCents: cents(freight),
    servicesCents: cents(services),
    otherCostsCents: cents(other),
    grossProfitCents: cents(gross),
    breakdown: {
      revenueCad: str(centsToDollars(revenueCents)),
      acquisitionCad: str(centsToDollars(acquisition)),
      freightCad: str(centsToDollars(freight)),
      servicesCad: str(centsToDollars(services)),
      otherCostsCad: str(centsToDollars(other)),
      orderOtherDirectCostsCad: str(centsToDollars(orderOtherDirectCostsCents)),
      grossProfitCad: str(centsToDollars(gross)),
      purchasingLineCount: String(purchasingLines.length),
      haulAllocationCount: String(haulAllocations.length),
      missingCount: String(missing.length),
    },
  };
};
