/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
require("tsx/cjs");

const {
  calculateCurrencyPayment,
} = require("../apps/api/src/modules/invoices/fx-pricing.ts");
const {
  calculateCurrencyPayment: webCalc,
} = require("../apps/web/lib/currency-payment.ts");
const { redactLogUrl } = require("../apps/api/src/lib/redactLogUrl.ts");

const USD_RATE_IRR = 1_000_000; // 100,000 Toman
const EUR_RATE_IRR = 1_100_000; // 110,000 Toman

// 1. Under $20: flat 1.5 fee
const under1 = calculateCurrencyPayment("USD", 1, USD_RATE_IRR);
assert.equal(under1.tier, "UNDER_20");
assert.equal(under1.feeType, "FLAT");
assert.equal(under1.feeForeign, 1.5);
assert.equal(under1.totalForeign, 2.5);
assert.equal(under1.totalToman, 250_000);
assert.equal(under1.totalIrr, 2_500_000);
assert.equal(under1.totalIrr % 10, 0);

const underBoundary = calculateCurrencyPayment("USD", 19.99, USD_RATE_IRR);
assert.equal(underBoundary.tier, "UNDER_20");
assert.equal(underBoundary.feeForeign, 1.5);

// 2. 20 to 100 inclusive: 10% fee
const at20 = calculateCurrencyPayment("USD", 20, USD_RATE_IRR);
assert.equal(at20.tier, "20_TO_100");
assert.equal(at20.feeType, "PERCENT");
assert.equal(at20.feeValue, 10);
assert.equal(at20.feeForeign, 2);
assert.equal(at20.totalForeign, 22);
assert.equal(at20.totalToman, 2_200_000);

const at50Eur = calculateCurrencyPayment("EUR", 50, EUR_RATE_IRR);
assert.equal(at50Eur.tier, "20_TO_100");
assert.equal(at50Eur.feeForeign, 5);
assert.equal(at50Eur.totalForeign, 55);
assert.equal(at50Eur.totalToman, 6_050_000);

const at100 = calculateCurrencyPayment("USD", 100, USD_RATE_IRR);
assert.equal(at100.tier, "20_TO_100");
assert.equal(at100.feeForeign, 10);
assert.equal(at100.totalToman, 11_000_000);

// 3. Above 100: 8% fee
const overBoundary = calculateCurrencyPayment("USD", 100.01, USD_RATE_IRR);
assert.equal(overBoundary.tier, "OVER_100");
assert.equal(overBoundary.feeType, "PERCENT");
assert.equal(overBoundary.feeValue, 8);

const at250 = calculateCurrencyPayment("EUR", 250, EUR_RATE_IRR);
assert.equal(at250.tier, "OVER_100");
assert.equal(at250.feeForeign, 20);
assert.equal(at250.totalForeign, 270);
assert.equal(at250.totalToman, 29_700_000);

// 4. Parity between API and Web calculator + invalid input handling
for (const [cur, amt, rate] of [
  ["USD", 12.34, 987_650],
  ["EUR", 20, 1_123_450],
  ["USD", 150, 1_050_000],
]) {
  const apiRes = calculateCurrencyPayment(cur, amt, rate);
  const webRes = webCalc(cur, amt, rate);
  assert.deepEqual(webRes, apiRes);
  assert.equal(apiRes.totalIrr % 10, 0);
}

assert.throws(() => calculateCurrencyPayment("USD", 0, USD_RATE_IRR));
assert.throws(() => calculateCurrencyPayment("USD", -5, USD_RATE_IRR));
assert.throws(() => calculateCurrencyPayment("EUR", 10, 0));
assert.equal(webCalc("USD", 0, USD_RATE_IRR), null);
assert.equal(webCalc("EUR", -1, EUR_RATE_IRR), null);

// 5. Log URL redaction for invoice/one-time tokens + Next.js invoice security headers
assert.equal(redactLogUrl(undefined), "-");
assert.equal(
  redactLogUrl("/invoices/INV-1234ABCD?t=secret123"),
  "/invoices/INV-1234ABCD?t=[REDACTED]",
);
assert.equal(
  redactLogUrl("/invoices/INV-1234ABCD?foo=bar&t=secret123#frag"),
  "/invoices/INV-1234ABCD?foo=bar&t=[REDACTED]#frag",
);
assert.equal(
  redactLogUrl("/auth/reset?token=abc999"),
  "/auth/reset?token=[REDACTED]",
);
// Gateway returns carry payment identifiers: every value under /payments is masked.
assert.equal(
  redactLogUrl("/payments/verify?Authority=A001&Status=OK"),
  "/payments/verify?Authority=[REDACTED]&Status=[REDACTED]",
);
assert.equal(
  redactLogUrl("/payments/snapppay/callback?state=OK&transactionId=TX9&amount=50000"),
  "/payments/snapppay/callback?state=[REDACTED]&transactionId=[REDACTED]&amount=[REDACTED]",
);
// Known identifier names are masked on any path, whatever their case.
assert.equal(
  redactLogUrl("/fa/checkout/result?paymentToken=PT1&refNum=77&trackingCode=55&page=2"),
  "/fa/checkout/result?paymentToken=[REDACTED]&refNum=[REDACTED]&trackingCode=[REDACTED]&page=2",
);
assert.equal(redactLogUrl("/x?TICKET=abc&email=a%40b.c"), "/x?TICKET=[REDACTED]&email=[REDACTED]");
// Full URLs (the Referer header) are masked the same way.
assert.equal(
  redactLogUrl("https://oostaai.store/fa/invoice/INV-1?t=s3cret"),
  "https://oostaai.store/fa/invoice/INV-1?t=[REDACTED]",
);
assert.equal(
  redactLogUrl("https://pay.example/payments/digipay/callback?ticket=T&x=1"),
  "https://pay.example/payments/digipay/callback?ticket=[REDACTED]&x=[REDACTED]",
);
assert.equal(redactLogUrl("/products?q=vpn&page=2"), "/products?q=vpn&page=2");

const nextConfigText = fs.readFileSync(
  path.resolve(__dirname, "../apps/web/next.config.ts"),
  "utf8",
);
assert(
  nextConfigText.includes("/:locale(en|fa)/invoice/:path*"),
  "next.config.ts must define dedicated security headers for invoice pages",
);
assert(
  nextConfigText.includes('"no-referrer"') && nextConfigText.includes('"private, no-store"'),
  "next.config.ts invoice headers must enforce Referrer-Policy: no-referrer and Cache-Control: private, no-store",
);

console.log("PASS: currency payment fee tiers, USD/EUR math, Toman rounding, token redaction and invoice headers");
