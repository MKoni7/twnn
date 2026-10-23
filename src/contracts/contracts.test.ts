import { describe, expect, it } from "vitest";
import { AdminLoginInput, CartLineInput, ContactInput, OrderRequestInput, OrderToken } from "./inputs";
import { rate } from "./money";
import { CartQuote, PublicProductCard, PublicTier } from "./public";
import { DEFAULT_SETTINGS, SettingsSchema } from "./settings";

const uuid = "3f2b6a8e-4c1d-4e7a-9b2f-1a2b3c4d5e6f";
const line = { productId: uuid, tierId: uuid, variantId: uuid, quantity: 1 };
const contact = { firstName: "Ada", lastName: "L", email: "ada@example.com", preferredContact: "email" as const };

describe("settings", () => {
  it("default settings match PRICING_ENGINE §10 / SHIPPING_ENGINE §8 and validate", () => {
    expect(SettingsSchema.parse(DEFAULT_SETTINGS)).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS.fx).toEqual({ internalCnyToCad: 0.245, usdCadMarketRate: 1.3857, bankFxMultiplier: 1.0388 });
    expect(DEFAULT_SETTINGS.pricing.minProfitTiers.map((t) => [t.fromCad, t.profitCad])).toEqual([
      [0, 3],
      [15, 5],
      [40, 8],
      [80, 12],
    ]);
    expect(DEFAULT_SETTINGS.pricing.rounding.mode).toBe("ceil");
    expect(DEFAULT_SETTINGS.shipping.estimatedFreightCostCadPerKg).toBe(26.32);
  });

  it("rejects unordered tiers, unknown keys and non-ceil rounding", () => {
    const tiers = [...DEFAULT_SETTINGS.pricing.minProfitTiers].reverse();
    expect(SettingsSchema.safeParse({ ...DEFAULT_SETTINGS, pricing: { ...DEFAULT_SETTINGS.pricing, minProfitTiers: tiers } }).success).toBe(false);
    expect(SettingsSchema.safeParse({ ...DEFAULT_SETTINGS, extra: 1 }).success).toBe(false);
    const rounding = { ...DEFAULT_SETTINGS.pricing.rounding, mode: "nearest" };
    expect(SettingsSchema.safeParse({ ...DEFAULT_SETTINGS, pricing: { ...DEFAULT_SETTINGS.pricing, rounding } }).success).toBe(false);
  });
});

describe("public inputs reject client-supplied money", () => {
  it.each(["unitPriceCents", "price", "lineTotalCents"])("cart line rejects %s", (key) => {
    expect(CartLineInput.safeParse({ ...line, [key]: 1 }).success).toBe(false);
  });

  it.each(["subtotalCents", "totalCents", "estimatedTotalCents", "logisticsCents"])("order request rejects %s", (key) => {
    const input = { lines: [line], contact, turnstileToken: "x", [key]: 0 };
    expect(OrderRequestInput.safeParse(input).success).toBe(false);
  });

  it("accepts a well-formed order request", () => {
    expect(OrderRequestInput.safeParse({ lines: [line], contact, turnstileToken: "x" }).success).toBe(true);
  });

  it("enforces quantity limits and contact rules", () => {
    expect(CartLineInput.safeParse({ ...line, quantity: 0 }).success).toBe(false);
    expect(CartLineInput.safeParse({ ...line, quantity: 21 }).success).toBe(false);
    expect(ContactInput.safeParse({ ...contact, email: undefined }).success).toBe(false);
    expect(ContactInput.safeParse({ ...contact, preferredContact: "sms" }).success).toBe(false);
    for (const ok of ["Mary-Jane", "O'Brien Jr.", "J. R.", "José", "Nguyễn"]) {
      expect(ContactInput.safeParse({ ...contact, firstName: ok }).success, ok).toBe(true);
    }
    for (const bad of ["www.evil-pay.com", "evil.com", "Ada1", "a@b", "x/y"]) {
      expect(ContactInput.safeParse({ ...contact, firstName: bad }).success, bad).toBe(false);
    }
  });

  it("only accepts 43-char base64url tokens and internal admin redirects", () => {
    expect(OrderToken.safeParse("a".repeat(43)).success).toBe(true);
    expect(OrderToken.safeParse("a".repeat(42)).success).toBe(false);
    const login = { email: "a@example.com", password: "x", turnstileToken: "t" };
    expect(AdminLoginInput.safeParse({ ...login, next: "/admin/orders" }).success).toBe(true);
    expect(AdminLoginInput.safeParse({ ...login, next: "https://evil.example" }).success).toBe(false);
    expect(AdminLoginInput.safeParse({ ...login, next: "//evil.example" }).success).toBe(false);
  });
});

describe("public DTOs reject private keys", () => {
  const tier = { id: uuid, code: "default", displayName: "Standard", description: null, isCustomerFacing: false, priceCents: 4000 };

  it.each(["costFen", "supplierName", "comparableRetailCents", "manualOverridePriceCents", "valueTier", "markupRate"])(
    "tier rejects %s",
    (key) => {
      expect(PublicTier.safeParse(tier).success).toBe(true);
      expect(PublicTier.safeParse({ ...tier, [key]: "CANARY_SUPPLIER_7f3a" }).success).toBe(false);
    },
  );

  it("product card and cart quote are strict", () => {
    const card = {
      id: uuid,
      slug: "s",
      name: "n",
      brand: null,
      audience: "unisex",
      categorySlug: "c",
      fromPriceCents: 100,
      image: null,
      isVerifiedQuality: false,
      hasAvailableVariant: true,
    };
    expect(PublicProductCard.safeParse(card).success).toBe(true);
    expect(PublicProductCard.safeParse({ ...card, estimatedWeightG: 300 }).success).toBe(false);
    const quote = { lines: [], subtotalCents: 0, estimatedLogisticsCents: 0, estimatedTotalCents: 0, hasBlockingIssues: false };
    expect(CartQuote.safeParse({ ...quote, expectedProfitCents: 1 }).success).toBe(false);
  });
});

describe("money constructors", () => {
  it("rate() keeps decimal text and expands exponents", () => {
    expect(rate(0.245)).toBe("0.245");
    expect(rate("1.038800")).toBe("1.038800");
    expect(rate(1e-7)).toBe("0.0000001");
    expect(() => rate(Number.NaN)).toThrow();
  });
});
