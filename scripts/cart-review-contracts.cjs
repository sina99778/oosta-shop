/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
require("tsx/cjs");
const { planDedupeKey, planDisplayLabel } = require("../apps/web/lib/product-variant.ts");
const { statedWarrantyLabel: sellerLabel, purchaseTrustSummary: sellerSummary } = require("../apps/web/lib/product-variant.ts");
const sellerPlan = "ChatGPT Plus 30 Days warranty 24H";
assert.match(sellerLabel(sellerPlan,true),/۲۴ ساعته/);
const summary24=sellerSummary({label:sellerPlan,sellerTerms:{duration:{fa:"۳۰ روز"},warranty:{fa:"ضمانت فروشنده ۲۴ ساعت"}}},"fa");
assert.match(summary24.warranty,/۲۴ ساعت/);
assert.match(summary24.access,/۳۰ روز/);
const rawLabel = "Chatgpt plus 1M (Apple pay)Gmail 24h warranty";
assert.equal(planDisplayLabel(rawLabel, true), "Chatgpt plus ۱ ماهه (Apple pay) Gmail");
assert.equal(planDisplayLabel(rawLabel, false), "Chatgpt plus 1M (Apple pay) Gmail");
assert.equal(planDisplayLabel("ChatGPT Plus 1 month (W25D)", true), "ChatGPT Plus ۱ ماهه");
assert.equal(planDisplayLabel("ChatGPT Plus 1 month 7 days full warranty", true), "ChatGPT Plus ۱ ماهه");
assert.equal(
  planDisplayLabel("ChatGPT Plus GG pay 1 month - no warranty", true),
  "ChatGPT Plus ۱ ماهه",
);
assert.equal(
  planDisplayLabel("SLOTT GEMINI PRO GG 5TB 6 MONTHS warranty 4 months", true),
  "دعوت Gemini Pro GG ۵TB ۶ ماهه",
);
assert.equal(
  planDisplayLabel("ChatGPT Plus یک‌ماهه · Best Seller · ضمانت ۳۰ روزه", true),
  "ChatGPT Plus یک‌ماهه · ضمانت ۳۰ روزه",
);
assert.equal(
  planDisplayLabel("Slot Chatgpt Business Renewal for 1 month full warranty", true),
  "دعوت ChatGPT Business تمدید",
);
assert.equal(
  planDisplayLabel("ChatGPT Business extended 1 month", true),
  "ChatGPT Business تمدید ۱ ماهه",
);
assert.equal(
  planDisplayLabel("ChatGPT Business renewal 1 month", true),
  "ChatGPT Business تمدید ۱ ماهه",
);
const baseVariant = {
  plan: "ChatGPT Plus",
  access: "PERSONAL",
  fulfillment: "ACCOUNT",
  delivery: "AUTOMATIC",
  warranty: { kind: "WARRANTED", days: 30, coverage: "FULL" },
  region: "UNSPECIFIED",
  quota: "UNSPECIFIED",
};
assert.equal(
  planDedupeKey({
    id: "p1",
    label: "ChatGPT Plus یک‌ماهه · ضمانت کامل ۳۰ روزه",
    durationDays: 30,
    variant: baseVariant,
  }),
  planDedupeKey({
    id: "p2",
    label: "ChatGPT Plus یک‌ماهه · Best Seller · ضمانت ۳۰ روزه",
    durationDays: 30,
    variant: baseVariant,
  }),
);
const proVariant = {
  plan: "ChatGPT",
  access: "PERSONAL",
  fulfillment: "ACCOUNT",
  delivery: "MANUAL",
  warranty: { kind: "NONE", days: 0, coverage: "NONE" },
  region: "UNSPECIFIED",
  quota: "UNSPECIFIED",
};
assert.notEqual(
  planDedupeKey({
    id: "pro1",
    label: "CHATGPT PRO 100 1 MONTH (7-day warranty)",
    durationDays: 30,
    variant: proVariant,
  }),
  planDedupeKey({
    id: "pro2",
    label: "Chatgpt Pro 100 1 month - 14 days warranty",
    durationDays: 30,
    variant: proVariant,
  }),
);
assert.equal(
  planDedupeKey({
    id: "pro3",
    label: "CHATGPT PRO 100 1 MONTH",
    durationDays: 30,
    variant: proVariant,
  }),
  planDedupeKey({
    id: "pro4",
    label: "Chatgpt Pro 100 1 month - no warranty",
    durationDays: 30,
    variant: proVariant,
  }),
);

const { cartReviewRecovery, isInvoiceExpired } = require("../apps/web/lib/cart-review.ts");

const now = 1_800_000_000_000;
assert.equal(isInvoiceExpired(new Date(now - 1).toISOString(), now), true);
assert.equal(isInvoiceExpired(new Date(now).toISOString(), now), true);
assert.equal(isInvoiceExpired(new Date(now + 1).toISOString(), now), false);
assert.equal(isInvoiceExpired("not-a-timestamp", now), true);

for (const code of ["CART_CHANGED", "SUPPLIER_QUOTE_EXPIRED", "INVOICE_EXPIRED", "SNAPPPAY_NOT_ELIGIBLE"]) {
  assert.equal(cartReviewRecovery(code, true), "refresh");
  assert.equal(cartReviewRecovery(code, false), "refresh");
}
for (const code of ["OUT_OF_STOCK", "NOT_FOUND"]) {
  assert.equal(cartReviewRecovery(code, true), "cart_or_products");
  assert.equal(cartReviewRecovery(code, false), "cart_or_products");
}
for (const code of ["BLU_STOCK_ORDER_OPEN", "WELCOME_GIFT_PENDING"]) {
  assert.equal(cartReviewRecovery(code, true), "orders");
  assert.equal(cartReviewRecovery(code, false), "orders");
}
assert.equal(cartReviewRecovery("INVALID_DISCOUNT_CODE", true), null);
assert.equal(cartReviewRecovery("INVALID_DISCOUNT_CODE", false), "retry");
assert.equal(cartReviewRecovery(null, true), null);
assert.equal(cartReviewRecovery(null, false), "retry");

const component = fs.readFileSync(
  path.resolve(__dirname, "../apps/web/components/shopping-cart.tsx"),
  "utf8",
);
const guestCart = fs.readFileSync(
  path.resolve(__dirname, "../apps/web/components/guest-cart-items.tsx"),
  "utf8",
);
for (const [source, labels] of [
  [component, ["line.label", "item.label"]],
  [guestCart, ["plan.label"]],
]) {
  for (const label of labels) assert(source.includes(`planDisplayLabel(${label}, fa)`));
  assert.doesNotMatch(source, /toLocaleTimeString/);
}
for (const snippet of [
  "invoice.expiresAt",
  "اعتبار فاکتور تا",
  "دریافت فاکتور تازه",
  "/dashboard#account-orders",
  "/products",
  "/cart",
]) {
  assert(component.includes(snippet), `Missing ${snippet} in shopping-cart.tsx`);
}

for (const code of [
  "PRICING_UNAVAILABLE",
  "METHOD_UNAVAILABLE",
  "SUPPLIER_PURCHASE_UNSUPPORTED",
  "QUOTE_LIMIT",
  "INVITE_EMAIL_REQUIRED",
]) {
  assert(component.includes(code), `Missing error code mapping for ${code} in shopping-cart.tsx`);
}

// Product listings, homepage comparisons, and product detail pages include
// short-lived supplier indicativePrice (~60s TTL); Next Data Cache (revalidate > 0)
// would serve expired prices as "قیمت با استعلام" on a visitor's first load.
for (const [rel, pattern] of [
  [
    "../apps/web/app/[locale]/products/[slug]/page.tsx",
    /loadProduct[\s\S]*?fetchJson<[^()]+>\(\s*`\/products\/\$\{encodeURIComponent\(slug\)\}`\s*,\s*0\s*,\s*true\s*\)/,
  ],
  [
    "../apps/web/components/products-browser.tsx",
    /fetchJson<[^()]+>\(\s*`\/products\?\$\{query\}`\s*,\s*0\s*\)/,
  ],
  [
    "../apps/web/components/home-sections.tsx",
    /fetchJson<[^()]+>\(\s*"\/products\?pageSize=8&sort=recommended"\s*,\s*0\s*\)/,
  ],
  [
    "../apps/web/components/home-sections.tsx",
    /fetchJson<[^()]+>\(\s*`\/products\/compare\?slugs=\$\{COMPARE_SLUGS\.join\(","\)\}`\s*,\s*0\s*,?\s*\)/,
  ],
]) {
  const src = fs.readFileSync(path.resolve(__dirname, rel), "utf8");
  assert.match(src, pattern, `${rel} must use revalidate=0 for live product prices`);
}

const productView = fs.readFileSync(
  path.resolve(__dirname, "../apps/web/components/product-detail-view.tsx"),
  "utf8",
);
assert.match(
  productView,
  /liveProduct\?\.base === initialProduct \? liveProduct\.value : initialProduct[\s\S]*api\.get<[^()]+>\(\s*`\/products\/\$\{encodeURIComponent\(slug\)\}\/prices`\s*,?\s*\)/,
  "ProductDetailView must refresh live prices via lightweight /prices endpoint and still accept fresh initialProduct props",
);
assert.match(
  productView,
  /initialProduct\.plans\.some\(\(option\) => option\.source === "SUPPLIER"\)[\s\S]*Math\.min\(30000, untilExpiry\)/,
  "ProductDetailView must refresh all supplier products within 30 seconds, including sold-out plans",
);
assert.match(
  productView,
  /Math\.max\(3000, earliestExpiry[\s\S]*finally\s*\{\s*running = false;\s*scheduleRefresh\(\)/,
  "ProductDetailView must space price retries and keep refreshing after a failure",
);
assert.match(productView, /visibilitychange/);

const { compareProductsQuery } = require("../apps/api/src/modules/catalog/catalog.schemas.ts");
assert.deepEqual(compareProductsQuery.parse({ slugs: "chatgpt,gemini,chatgpt,claude" }), {
  slugs: ["chatgpt", "gemini", "claude"],
});
assert.equal(compareProductsQuery.safeParse({ slugs: "a,b,c,d,e,f,g,h,i" }).success, false);
assert.equal(compareProductsQuery.safeParse({ slugs: "bad slug!" }).success, false);
assert.equal(compareProductsQuery.safeParse({ slugs: "" }).success, false);

const catalogRoutesSrc = fs.readFileSync(
  path.resolve(__dirname, "../apps/api/src/modules/catalog/catalog.routes.ts"),
  "utf8",
);
const compareRoutePos = catalogRoutesSrc.indexOf('"/products/compare"');
const pricesRoutePos = catalogRoutesSrc.indexOf('"/products/:slug/prices"');
const slugRoutePos = catalogRoutesSrc.indexOf('"/products/:slug"');
assert(compareRoutePos !== -1 && compareRoutePos < slugRoutePos);
assert(pricesRoutePos !== -1 && pricesRoutePos < slugRoutePos);

console.log(
  "PASS: invoice expiry timing, actionable recovery mapping and cart review links/actions",
);
