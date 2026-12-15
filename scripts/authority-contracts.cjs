/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const test = require("node:test");
const { getOffer, csvCell } = require("../apps/web/lib/ai-guide.ts");
test("Quotes expire, normalize tomans, never turn an annual offer into monthly checkout", () => {
  const p = {
    inStock: true,
    pricePlanId: "plan",
    priceDurationDays: 365,
    quoteRequired: true,
    indicativePriceFrom: { amount: 3650000, expiresAt: "2026-01-02T00:00:00Z" },
  };
  assert.deepEqual(getOffer(p, 0), { total: 365000, monthly: 30000, estimate: true });
  assert.equal(getOffer(p, Date.parse(p.indicativePriceFrom.expiresAt)).total, null);
  assert.equal(getOffer({ ...p, inStock: false }, 0).total, null);
  assert.equal(
    getOffer({ ...p, quoteRequired: false, currency: "IRT", priceFrom: 150 }, 0).total,
    150,
  );
  assert.equal(csvCell(" =1+1")[1], "'");
});
test("Legacy references go directly to canonical pages", async () => {
  const rules = await require("../apps/web/next.config.ts").default.redirects();
  for (const [from, to] of Object.entries({
    aboutus: "about",
    "return-policy": "return-policy",
    "contact-us": "contact",
  })) {
    for (const [src, dest] of [
      ["", "/fa"],
      ["/:locale(en|fa)", "/:locale"],
    ]) {
      assert(
        rules.some(
          (r) =>
            r.source === src + "/" + from && r.destination === dest + "/p/" + to && r.permanent,
        ),
      );
    }
  }
});
