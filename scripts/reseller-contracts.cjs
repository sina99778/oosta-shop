/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
require("tsx/cjs");
const { Prisma } = require("@prisma/client");
const {
  DEFAULT_RESELLER_CONFIG,
  HARD_MAX_RESELLER_DISCOUNT,
  resolveResellerStatus,
} = require("../apps/api/src/modules/reseller/reseller.config.ts");
const { effectiveCartDiscount, cartDiscountDecision } = require("../apps/api/src/modules/orders/cart-state.ts");

assert.equal(HARD_MAX_RESELLER_DISCOUNT, 15);
assert.equal(DEFAULT_RESELLER_CONFIG.maxDiscountPercent, 15);

// Tier resolution by cumulative top-up
assert.equal(
  resolveResellerStatus(DEFAULT_RESELLER_CONFIG, {
    resellerEnabled: false,
    resellerDiscountOverride: null,
    resellerTotalTopupIrr: 10_000_000, // 1M Toman (< 2M Bronze)
  }).discountPercent,
  0,
);
assert.equal(
  resolveResellerStatus(DEFAULT_RESELLER_CONFIG, {
    resellerEnabled: true,
    resellerDiscountOverride: null,
    resellerTotalTopupIrr: 20_000_000, // 2M Toman -> Bronze 5%
  }).discountPercent,
  5,
);
assert.equal(
  resolveResellerStatus(DEFAULT_RESELLER_CONFIG, {
    resellerEnabled: true,
    resellerDiscountOverride: null,
    resellerTotalTopupIrr: 50_000_000, // 5M Toman -> Silver 10%
  }).discountPercent,
  10,
);
assert.equal(
  resolveResellerStatus(DEFAULT_RESELLER_CONFIG, {
    resellerEnabled: true,
    resellerDiscountOverride: null,
    resellerTotalTopupIrr: 80_000_000, // 8M Toman -> Gold 15%
  }).discountPercent,
  15,
);

// Override is clamped to 15% max and disabled program zeroes discount
assert.equal(
  resolveResellerStatus(DEFAULT_RESELLER_CONFIG, {
    resellerEnabled: true,
    resellerDiscountOverride: 40,
    resellerTotalTopupIrr: 0,
  }).discountPercent,
  15,
);
assert.equal(
  resolveResellerStatus(
    { ...DEFAULT_RESELLER_CONFIG, enabled: false },
    {
      resellerEnabled: true,
      resellerDiscountOverride: 15,
      resellerTotalTopupIrr: 200_000_000,
    },
  ).discountPercent,
  0,
);

// Base-price discount math (never stacks on salePrice or promo code)
const base = new Prisma.Decimal("1000000"); // 100k Toman
for (const codePercent of [5, 10]) {
  const result = cartDiscountDecision({
    subtotal: new Prisma.Decimal("950000"), baseSubtotal: base, codePercent, resellerPercent: 10,
  });
  assert.equal(result.codeApplied, false);
  assert.equal(result.discount.toString(), "50000");
}
const capped = new Prisma.Decimal("100000000");
assert.equal(cartDiscountDecision({
  subtotal: capped, baseSubtotal: capped, codePercent: 20, resellerPercent: 10,
}).codeApplied, false);
const sale = new Prisma.Decimal("900000"); // 90k Toman (10% sale)
// Reseller 15% off base (100k -> 85k) yields 5k extra off sale (90k -> 85k)
assert.equal(
  effectiveCartDiscount({
    subtotal: sale,
    baseSubtotal: base,
    codePercent: 0,
    resellerPercent: 15,
    currency: "IRR",
  }).toString(),
  "50000",
);
// Deep sale (70k < 85k reseller target): reseller pays 70k, no stacking!
assert.equal(
  effectiveCartDiscount({
    subtotal: new Prisma.Decimal("700000"),
    baseSubtotal: base,
    codePercent: 0,
    resellerPercent: 15,
    currency: "IRR",
  }).toString(),
  "0",
);
// Promo code (20%) beats reseller (15%): takes 20%, no stacking
assert.equal(
  effectiveCartDiscount({
    subtotal: base,
    baseSubtotal: base,
    codePercent: 20,
    resellerPercent: 15,
    currency: "IRR",
  }).toString(),
  "200000",
);
// Promo code (10%) vs reseller (15%): takes 15%
assert.equal(
  effectiveCartDiscount({
    subtotal: base,
    baseSubtotal: base,
    codePercent: 10,
    resellerPercent: 15,
    currency: "IRR",
  }).toString(),
  "150000",
);

console.log("PASS: reseller tiers, 15% cap, and non-stacking base-price discount math");
