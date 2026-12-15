/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict"),
  Module = require("node:module");
process.env.TSX_TSCONFIG_PATH = require("node:path").resolve(
  __dirname,
  "../apps/web/tsconfig.json",
);
require("tsx/cjs");
const React = require("react"),
  { renderToStaticMarkup } = require("react-dom/server");
// The badge used to sit on top of LTR digits inside an RTL field.
const css = require("node:fs").readFileSync(require("node:path").join(__dirname, "../apps/web/components/currency-payment.module.css"), "utf8");
const rule = name => css.split("." + name + " {")[1].split("}")[0];
assert.doesNotMatch(rule("amountUnit"), /position:\s*absolute/);
assert.match(rule("amountWrap"), /grid-template-columns:\s*minmax\(0, 1fr\) auto/);
assert.match(rule("amountInput"), /min-width:\s*0/);
const load = Module._load;
Module._load = function (name, ...args) {
  if (name.endsWith(".module.css"))
    return { __esModule: true, default: new Proxy({}, { get: (_, key) => String(key) }) };
  if (name === "@/lib/auth")
    return { useAuth: () => ({ token: "synthetic", user: { id: "fixture" } }) };
  if (name === "@/lib/use-api" && args[0]?.filename?.includes("currency-payment-page"))
    return { useApi: () => ({ data: null, refetch() {} }) };
  if (name === "@/lib/use-api")
    return {
      useApi: () => ({
        loading: false,
        error: null,
        refetch: () => {},
        data: {
          suppliers: [],
          pricing: null,
          fx: {
            configured: true,
            source: "NAVASAN_FREE",
            snapshot: {
              fetchedAt: "2026-11-07T12:00:00Z",
              rates: { USD: { irr: "1000000", updatedAt: "2026-11-07T10:00:00Z" } },
            },
            usedLast31Days: 1,
            budget: 100,
            intervalHours: 8,
            nextAttemptAt: "2026-11-07T20:00:00Z",
            expiresAt: "2027-02-07T12:00:00Z",
            blocked: false,
            lastError: null,
          },
        },
      }),
    };
  return load.call(this, name, ...args);
};
const { CurrencyPaymentPage } = require("../apps/web/components/currency-payment-page.tsx");
const { AdminSuppliers } = require("../apps/web/components/admin/admin-suppliers.tsx");
const {
  quoteErrorMessage,
  canBuyFirmQuote,
} = require("../apps/web/components/supplier-quote-panel.tsx");
const { ApiError } = require("../apps/web/lib/api.ts");
Module._load = load;
for (const locale of ["fa", "en"]) {
  const page = renderToStaticMarkup(React.createElement(CurrencyPaymentPage, {
    locale, telegramHref: "#",
    initialRates: { available: true, currencies: { USD: { irr: 1000000, toman: 100000, updatedAt: "2026-01-02T00:00:00Z" } } },
  }));
  assert.match(page, /class="amountWrap" dir="ltr"><input[^>]*value="25"/);
  assert.match(page, /class="amountUnit">USD/);
  assert.match(page, /<bdi dir="ltr">2.5 USD<\/bdi>/);
  assert.match(page, /class="presetBtn" dir="ltr"/);
}
const html = renderToStaticMarkup(React.createElement(AdminSuppliers, { locale: "fa" }));
assert(html.includes("نوسان رایگان"), "Admin must see free FX source and quota status");
assert(html.includes("هر ۸ ساعت"));
assert(html.includes("NAVASAN_FREE"));
assert(html.includes("زمان نرخ منبع"));
assert(!html.includes("SYNTHETIC-NAVASAN-KEY"));
assert.equal(
  quoteErrorMessage(new ApiError("private upstream text", 503, "PRICING_UNAVAILABLE"), true),
  "قیمت‌گذاری موقتاً در دسترس نیست؛ کمی بعد دوباره استعلام بگیر.",
);
assert.equal(
  quoteErrorMessage(new ApiError("private upstream text", 409, "NO_CURRENT_OFFER"), true),
  "این ترکیب فعلاً موجود نیست؛ گزینهٔ دیگری انتخاب کن.",
);
assert(!quoteErrorMessage(new ApiError("private upstream text", 500), false).includes("private"));
const firm = {
  id: "synthetic-quote",
  planId: "fixture-plan",
  amount: 1040000,
  currency: "IRR",
  kind: "FIRM",
  checkoutEnabled: true,
  expiresAt: new Date(200000).toISOString(),
};
assert(canBuyFirmQuote(firm, "fixture-plan", 100000));
for (const changed of [
  { kind: "INDICATIVE" },
  { checkoutEnabled: false },
  { planId: "another-plan" },
  { expiresAt: new Date(0).toISOString() },
  { amount: -1 },
  { amount: NaN },
])
  assert(!canBuyFirmQuote({ ...firm, ...changed }, "fixture-plan", 100000));
console.log("PASS: administrator sees sampled free FX timing, quota and explicit pricing source");
