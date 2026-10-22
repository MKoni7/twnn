import { EngineError, type AllocateHaulCostsFn, type HaulFinalFreightFn, type HaulOrderAllocation } from "@/contracts/engine";
import { cents, grams } from "@/contracts/money";
import {
  assertNonNegInt,
  assertPositive,
  centsToDollars,
  D,
  dec,
  invalid,
  largestRemainder,
  str,
  toCentsHalfUp,
} from "../money";

/** SHIPPING_ENGINE §6: final = initial - refund (minor units); CAD = final x fx, half-up to cents. */
export const haulFinalFreight: HaulFinalFreightFn = ({ currency, initialMinor, refundMinor, fxToCad }) => {
  assertNonNegInt(initialMinor, "initialMinor");
  assertNonNegInt(refundMinor, "refundMinor");
  if (refundMinor > initialMinor) return invalid("refund cannot exceed initial freight");
  const finalMinor = initialMinor - refundMinor;
  const base = { currency, initialMinor: String(initialMinor), refundMinor: String(refundMinor), finalMinor: String(finalMinor) };
  if (fxToCad === null) {
    return { finalMinor, finalCadCents: null, incomplete: true, breakdown: { ...base, fxToCad: "missing" } };
  }
  const fx = dec(fxToCad);
  assertPositive(fx, "fxToCad");
  const finalCad = centsToDollars(finalMinor).times(fx);
  return {
    finalMinor,
    finalCadCents: toCentsHalfUp(finalCad),
    incomplete: false,
    breakdown: { ...base, fxToCad: str(fx), finalCad: str(finalCad) },
  };
};

/**
 * SHIPPING_ENGINE §6 / D-11 / D-P12: share = order warehouse weight / haul weight; freight,
 * services and other costs are each allocated in cents by largest remainder (ties -> earlier order).
 * Units of the same order are merged; orders keep first-appearance order.
 */
export const allocateHaulCosts: AllocateHaulCostsFn = ({
  finalFreightCadCents,
  servicesCadCents,
  otherDirectCostsCents,
  units,
}) => {
  assertNonNegInt(finalFreightCadCents, "finalFreightCadCents");
  assertNonNegInt(servicesCadCents, "servicesCadCents");
  assertNonNegInt(otherDirectCostsCents, "otherDirectCostsCents");
  const byOrder = new Map<string, number>();
  for (const unit of units) {
    assertNonNegInt(unit.warehouseWeightG, `warehouseWeightG[${unit.orderId}]`);
    byOrder.set(unit.orderId, (byOrder.get(unit.orderId) ?? 0) + unit.warehouseWeightG);
  }
  const orderIds = [...byOrder.keys()];
  const weights = orderIds.map((id) => new D(byOrder.get(id)!));
  const totalWeight = weights.reduce((a, w) => a.plus(w), new D(0));
  if (!totalWeight.gt(0)) throw new EngineError("EMPTY_ALLOCATION", "haul has no warehouse weight to allocate over");
  const freight = largestRemainder(finalFreightCadCents, weights);
  const services = largestRemainder(servicesCadCents, weights);
  const other = largestRemainder(otherDirectCostsCents, weights);
  const orders: HaulOrderAllocation[] = orderIds.map((orderId, i) => ({
    orderId,
    weightG: grams(weights[i]!.toNumber()),
    share: str(weights[i]!.div(totalWeight)),
    freightCents: cents(freight[i]!),
    servicesCents: cents(services[i]!),
    otherCents: cents(other[i]!),
  }));
  return {
    orders,
    totalWeightG: grams(totalWeight.toNumber()),
    breakdown: {
      totalWeightG: totalWeight.toFixed(),
      orderCount: String(orders.length),
      finalFreightCadCents: String(finalFreightCadCents),
      servicesCadCents: String(servicesCadCents),
      otherDirectCostsCents: String(otherDirectCostsCents),
      freightAllocatedCents: String(freight.reduce((a, b) => a + b, 0)),
      servicesAllocatedCents: String(services.reduce((a, b) => a + b, 0)),
      otherAllocatedCents: String(other.reduce((a, b) => a + b, 0)),
    },
  };
};
