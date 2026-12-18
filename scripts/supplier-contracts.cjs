/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
require("tsx/cjs");
const { variantSchema, variantKey } = require("../apps/api/src/modules/suppliers/variant.ts");
const base = {
  plan: "PLUS",
  access: "PERSONAL",
  fulfillment: "ACCOUNT",
  delivery: "AUTOMATIC",
  warranty: { kind: "UNKNOWN" },
  region: "GLOBAL",
  quota: "STANDARD",
};
const normalized = variantSchema.parse(base);
assert.deepEqual(normalized.warranty, { kind: "NONE", days: 0, coverage: "NONE" });
assert.equal(
  variantKey(normalized, 30),
  variantKey({ ...normalized, warranty: { kind: "NONE", days: 0, coverage: "NONE" } }, 30),
);
for (const changed of [
  { ...normalized, access: "TEAM" },
  { ...normalized, fulfillment: "INVITE" },
  { ...normalized, delivery: "MANUAL" },
  { ...normalized, warranty: { kind: "WARRANTED", days: 30, coverage: "FULL" } },
])
  assert.notEqual(variantKey(normalized, 30), variantKey(changed, 30));
assert.notEqual(variantKey(normalized, 30), variantKey(normalized, 365));
assert(
  !variantSchema.safeParse({ ...base, warranty: { kind: "WARRANTED", days: 0, coverage: "FULL" } })
    .success,
);
assert(!variantSchema.safeParse({ ...base, warranty: { kind: "WARRANTED", days: 30 } }).success);
console.log("PASS: exact variants and unknown-to-no-warranty normalization");
const { matchingOffers } = require("../apps/api/src/modules/suppliers/suppliers.service.ts");
const reviewedSku = "6a7347f6b1446d1a93c12cdf";
const reviewedFingerprint = "4aa7403e67eac18477ea506ddbfd8210138c4c2b82caf7ff45ae323e4c29b3c2";
const reviewedVariant = variantSchema.parse({
  ...base,
  plan: "ChatGPT Plus",
  delivery: "MANUAL",
  warranty: { kind: "WARRANTED", days: 30, coverage: "FULL" },
});
const reviewedOffer = {
  supplier: "canboso2",
  externalId: reviewedSku,
  fingerprint: reviewedFingerprint,
  delivery: "UNVERIFIED",
  warranty: { kind: "NONE", days: 0 },
  flags: ["WARRANTY_CONFLICT"],
  stock: 5,
};
const { blocksAutomaticPurchase } = require("../apps/api/src/modules/suppliers/catalog.ts");
assert.equal(blocksAutomaticPurchase(reviewedOffer), false);
const bestSellerOffer = {
  ...reviewedOffer,
  externalId: "6a66defc3619f83cd25cc17d",
  fingerprint: "5ae771c066854b1015cde6a65eac8ef86e45232e948824d76829e288a0715aaf",
};
assert.equal(blocksAutomaticPurchase(bestSellerOffer), false);
assert.equal(blocksAutomaticPurchase({ ...bestSellerOffer, supplier: "canboso" }), true);
assert.equal(
  blocksAutomaticPurchase({ ...bestSellerOffer, fingerprint: reviewedFingerprint }),
  true,
);
assert.equal(
  blocksAutomaticPurchase({ ...bestSellerOffer, flags: ["WARRANTY_CONFLICT", "INPUT_CONFLICT"] }),
  true,
);
assert.equal(blocksAutomaticPurchase({ ...reviewedOffer, fingerprint: "a".repeat(64) }), true);
assert.equal(
  blocksAutomaticPurchase({ ...reviewedOffer, flags: ["WARRANTY_CONFLICT", "INPUT_CONFLICT"] }),
  true,
);
const matchReviewed = (offer, warranty = reviewedVariant.warranty) => {
  const variant = { ...reviewedVariant, warranty };
  const supplierMappings = [
    {
      supplier: "canboso2",
      externalId: offer.externalId,
      fingerprint: offer.fingerprint,
      variantKey: variantKey(variant, 30),
    },
  ];
  return matchingOffers(
    { id: "fixture", source: "SUPPLIER", durationDays: 30, variant, supplierMappings },
    new Map([["canboso2", { fetchedAt: new Date().toISOString(), offers: [offer] }]]),
  );
};
assert.equal(matchReviewed(reviewedOffer).length, 1);
assert.equal(matchReviewed(bestSellerOffer).length, 1);
const { supplierStockState } = require("../apps/api/src/modules/suppliers/suppliers.service.ts");
const stockNow = Date.now();
const reviewedPlan = {
  id: "stock-fixture",
  source: "SUPPLIER",
  durationDays: 30,
  variant: reviewedVariant,
  supplierMappings: [
    {
      supplier: "canboso2",
      externalId: reviewedSku,
      fingerprint: reviewedFingerprint,
      variantKey: variantKey(reviewedVariant, 30),
    },
  ],
};
const stateFor = (fetchedAt, offer) =>
  supplierStockState(
    reviewedPlan,
    new Map([["canboso2", { fetchedAt: new Date(fetchedAt).toISOString(), offers: [offer] }]]),
    stockNow,
  );
assert.equal(stateFor(stockNow, reviewedOffer).offers.length, 1);
const restockedPremiKeyPlus = {
  ...reviewedOffer,
  externalId: "6b15545cbd48cd54f6cc6ec3",
  fingerprint: "72d700b9e3d44b75767b307c1e64733f3a95253c8018f08799799b2a47e407f4",
  flags: [],
};
assert.equal(matchReviewed(restockedPremiKeyPlus).length, 1);
assert.equal(matchReviewed({ ...restockedPremiKeyPlus, fingerprint: reviewedFingerprint }).length, 0);
assert.equal(stateFor(stockNow, { ...reviewedOffer, stock: 0 }).stockUnconfirmed, false);
assert.equal(stateFor(stockNow - 60000, { ...reviewedOffer, stock: 0 }).stockUnconfirmed, true);
assert.equal(
  stateFor(stockNow, { ...reviewedOffer, fingerprint: "a".repeat(64) }).stockUnconfirmed,
  true,
);
assert.equal(supplierStockState(reviewedPlan, new Map(), stockNow).stockUnconfirmed, true);
assert.equal(matchReviewed({ ...reviewedOffer, fingerprint: "a".repeat(64) }).length, 0);
assert.equal(matchReviewed({ ...reviewedOffer, externalId: "different" }).length, 0);
assert.equal(
  matchReviewed({ ...reviewedOffer, flags: ["WARRANTY_CONFLICT", "SENSITIVE_MANUAL_FLOW"] }).length,
  0,
);
assert.equal(
  matchReviewed(reviewedOffer, { kind: "WARRANTED", days: 31, coverage: "FULL" }).length,
  0,
);
const { createPlanSchema } = require("../apps/api/src/modules/admin/admin.schemas.ts");
assert.equal(
  createPlanSchema.parse({ label: "Fixture", price: 100, source: "SUPPLIER", variant: base })
    .variant?.warranty.kind,
  "NONE",
  "Admin validation must retain structured variants",
);
const { normalizeCatalog } = require("../apps/api/src/modules/suppliers/catalog.ts");
const { relistedMappings } = require("../apps/api/src/modules/suppliers/suppliers.service.ts");
const relistFixture = {
  id: 111,
  name: "Netflix Premium 4K - 1 Month Slot",
  description: "Single profile",
  price: "1.50",
  currency: "USD",
  stock: 2,
};
const relistCatalog = (...products) => normalizeCatalog("toolsmarket", { success: true, products });
const priorRelist = relistCatalog(relistFixture);
const currentRelist = relistCatalog({ ...relistFixture, id: 222, price: "1.80", stock: 3 });
const priorOffer = priorRelist.offers[0];
assert(priorOffer);
const priorMapping = {
  supplier: priorOffer.supplier,
  externalId: priorOffer.externalId,
  fingerprint: priorOffer.fingerprint,
  variantKey: variantKey({ ...normalized, delivery: "MANUAL" }, 30),
};
assert.deepEqual(
  relistedMappings([priorMapping], priorRelist, currentRelist, undefined, undefined, new Set(["222"])),
  [],
  "skip an offer already linked to another active plan",
);
const rememberedMapping = { ...priorMapping, relistKey: priorOffer.relistKey };
assert.deepEqual(relistedMappings([rememberedMapping], relistCatalog(), currentRelist), [
  { ...rememberedMapping, externalId: "222", fingerprint: currentRelist.offers[0].fingerprint },
]);
assert.deepEqual(relistedMappings([priorMapping], relistCatalog(), currentRelist), []);
assert.equal(
  relistedMappings(
    [rememberedMapping, { ...rememberedMapping, externalId: "888" }],
    relistCatalog(),
    currentRelist,
  ).length,
  1,
);
assert.deepEqual(relistedMappings([priorMapping], priorRelist, currentRelist), [
  { ...priorMapping, externalId: "222", fingerprint: currentRelist.offers[0].fingerprint },
]);
const oldListingRetained = relistCatalog(
  { ...relistFixture, stock: 0 },
  { ...relistFixture, id: 222, stock: 3 },
);
const { supplierDeliveryType } = require("../apps/api/src/modules/suppliers/variant.ts");
assert.equal(supplierDeliveryType("ventebot", "ACCOUNT", { ...normalized, fulfillment: "CODE" }), "LICENSE");
assert.equal(supplierDeliveryType("ventebot", "ACCOUNT", { ...normalized, fulfillment: "ACCOUNT" }), "ACCOUNT");
assert.equal(supplierDeliveryType("canboso", "ACCOUNT", { ...normalized, fulfillment: "CODE" }), "LICENSE");
assert.equal(supplierDeliveryType("canboso2", "ACCOUNT", { ...normalized, fulfillment: "CODE" }), "LICENSE");
assert.equal(supplierDeliveryType("canboso2", "ACCOUNT", { ...normalized, fulfillment: "ACCOUNT" }), "ACCOUNT");
assert.equal(supplierDeliveryType("toolsmarket", "ACCOUNT", { ...normalized, fulfillment: "CODE" }), "ACCOUNT");
assert.deepEqual(relistedMappings([priorMapping], priorRelist, oldListingRetained), [
  { ...priorMapping, externalId: "222", fingerprint: currentRelist.offers[0].fingerprint },
]);
assert.deepEqual(
  relistedMappings(
    [priorMapping],
    priorRelist,
    relistCatalog({ ...relistFixture, stock: 0 }, { ...relistFixture, id: 222, stock: 0 }),
  ),
  [],
);
for (const replacement of [
  relistCatalog(relistFixture, { ...relistFixture, id: 222 }),
  relistCatalog({ ...relistFixture, id: 222 }, { ...relistFixture, id: 333 }),
  relistCatalog({ ...relistFixture, id: 222, description: "Shared profile" }),
  relistCatalog({ ...relistFixture, id: 222, warranty_days: 30 }),
  relistCatalog({ ...relistFixture, id: 222, delivery_type: "codes", auto_delivery: 1 }),
  relistCatalog({ ...relistFixture, id: 222, name: "Netflix Premium 4K - 3 Month Slot" }),
])
  assert.deepEqual(relistedMappings([priorMapping], priorRelist, replacement), []);
assert.deepEqual(
  relistedMappings([{ ...priorMapping, automaticVerified: true }], priorRelist, currentRelist),
  [],
);
assert.deepEqual(
  relistedMappings([{ ...priorMapping, fingerprint: "a".repeat(64) }], priorRelist, currentRelist),
  [],
);
assert.deepEqual(
  relistedMappings(
    [priorMapping],
    relistCatalog(relistFixture, { ...relistFixture, id: 333 }),
    currentRelist,
  ),
  [],
);
const digitalProduct = {
  id: 193,
  name: "Fixture Pro subscription",
  description: "Activation warranty only",
  price: 2.8,
  currency: "USD",
  stock: 16,
  min_qty: 1,
  max_qty: 100,
};
const digital = normalizeCatalog("getdigitaltools", {
  products: [
    digitalProduct,
    { ...digitalProduct, id: 194, currency: "USDT", stock: 0 },
    { ...digitalProduct, id: 195, currency: "EUR" },
    { ...digitalProduct, id: 196, min_qty: 2 },
    { ...digitalProduct, id: 197, stock: null },
    { ...digitalProduct, id: 198, description: "Submit automatic SheerID student verification" },
  ],
});
assert.equal(digital.rejected, 3);
assert.deepEqual(
  digital.offers.slice(0, 2).map(({ externalId, cost, currency, stock, delivery, warranty }) => ({
    externalId,
    cost,
    currency,
    stock,
    delivery,
    warranty,
  })),
  [
    {
      externalId: "193",
      cost: "2.8",
      currency: "USD",
      stock: 16,
      delivery: "UNVERIFIED",
      warranty: { kind: "NONE", days: 0 },
    },
    {
      externalId: "194",
      cost: "2.8",
      currency: "USDT",
      stock: 0,
      delivery: "UNVERIFIED",
      warranty: { kind: "NONE", days: 0 },
    },
  ],
);
assert(digital.offers[2].flags.includes("SENSITIVE_MANUAL_FLOW"));
assert.throws(() => normalizeCatalog("getdigitaltools", { success: false, products: [] }));
const c1 = normalizeCatalog("canboso", {
  success: true,
  walletCurrency: "USD",
  products: [
    {
      productId: "same",
      name: "Fixture",
      description: "",
      productType: "account",
      price: { amount: 2, currency: "USD" },
      availability: { available: 3 },
    },
  ],
});
const c2 = normalizeCatalog("canboso2", {
  success: true,
  walletCurrency: "USD",
  products: [
    {
      productId: "same",
      name: "Fixture",
      description: "",
      productType: "account",
      price: { amount: 3, currency: "USD" },
      availability: { available: 4 },
    },
  ],
});
assert.notEqual(c1.supplier, c2.supplier);
assert.equal(c1.offers[0].cost, "2");
assert.equal(c1.offers[0].warranty.kind, "NONE");
assert.equal(
  normalizeCatalog("aitoolify", {
    success: true,
    products: [
      { id: 1, name: "Fixture", your_cost: 1, price_usdt: 2, stock: 5, requires_email: false },
    ],
  }).offers[0].cost,
  "1",
);
assert.throws(() => normalizeCatalog("canboso", { success: false, products: [] }));
console.log("PASS: supplier identity, reseller cost, schema and unknown warranty normalization");
const { pricingSchema, indicativePrice } = require("../apps/api/src/modules/suppliers/pricing.ts");
const now = new Date("2026-11-07T10:00:00Z");
const policy = {
  enabled: true,
  rateSource: "MANUAL",
  rates: { USD: "1000000", USDT: "1010000" },
  markupPercent: "10",
  minimumProfitIrr: "0",
  fixedCostIrr: "0",
  ttlSeconds: 300,
  updatedAt: now.toISOString(),
};
const dollarPolicy = {
  ...policy,
  markupPercent: "30",
  minimumProfitIrr: "0",
  fixedCostIrr: "100000",
};
assert(
  !pricingSchema.safeParse({ ...dollarPolicy, minimumProfitIrr: "500000" }).success,
  "No Rial profit floor may override the approved dollar markup",
);
assert.equal(
  indicativePrice("10", "USD", dollarPolicy, now).toString(),
  "13100000",
  "Markup applies to supplier dollars, not Rial fees",
);
assert.equal(
  indicativePrice("10", "USDT", { ...dollarPolicy, fixedCostIrr: "0" }, now).toString(),
  "13130000",
);
assert.equal(indicativePrice("1.9", "USD", policy, now).toString(), "2090000");
assert.equal(indicativePrice("0.1", "USDT", policy, now).toString(), "111100");
assert.throws(() => indicativePrice("1", "USD", { ...policy, enabled: false }, now));
assert.throws(() => indicativePrice("1", "USD", policy, new Date(now.getTime() + 301000)));
assert(!pricingSchema.safeParse({ ...policy, rates: { USD: "0" } }).success);
console.log(
  "PASS: decimal currency markup, no Rial floor, distinct currencies and stale/disabled guards",
);

async function networkContracts() {
  const { fetchCatalog } = require("../apps/api/src/modules/suppliers/catalog.ts");
  process.env.CANBOSO_API_KEY = "SYNTHETIC-CATALOG-SECRET";
  const original = global.fetch;
  try {
    global.fetch = async (url, options) => {
      assert.equal(options.method, "GET");
      assert.equal(options.redirect, "error");
      assert(!String(url).includes("SYNTHETIC"));
      return new Response(
        JSON.stringify({
          success: true,
          products: [
            {
              productId: "fixture",
              name: "Fixture SYNTHETIC-CATALOG-SECRET",
              price: { amount: 1, currency: "USD" },
              availability: { available: 1 },
            },
          ],
        }),
        { status: 200 },
      );
    };
    const c = await fetchCatalog("canboso");
    assert(!JSON.stringify(c).includes("SYNTHETIC-CATALOG-SECRET"));
    process.env.GETDIGITALTOOLS_API_KEY = "SYNTHETIC-DIGITAL-SECRET";
    global.fetch = async (url, options) => {
      assert.equal(url, "https://shop-bot-production-07f9.up.railway.app/api/products");
      assert.equal(options.method, "GET");
      assert.equal(options.redirect, "error");
      assert.equal(new Headers(options.headers).get("x-api-key"), "SYNTHETIC-DIGITAL-SECRET");
      return Response.json({
        products: [{ ...digitalProduct, description: "SYNTHETIC-DIGITAL-SECRET" }],
      });
    };
    const reseller = await fetchCatalog("getdigitaltools");
    assert.equal(reseller.offers[0].description, "[redacted]");
    const { liveSupplierRegistry } = require("../apps/api/src/modules/suppliers/live-adapters.ts");
    assert.equal(liveSupplierRegistry().has("getdigitaltools"), false);
    global.fetch = async () => new Response("SYNTHETIC-CATALOG-SECRET", { status: 429 });
    await assert.rejects(
      () => fetchCatalog("canboso"),
      (e) => e.code === "SUPPLIER_UNAVAILABLE" && !e.message.includes("SYNTHETIC"),
    );
    global.fetch = async () => new Response("not json", { status: 200 });
    await assert.rejects(
      () => fetchCatalog("canboso"),
      (e) => e.code === "SUPPLIER_UNAVAILABLE",
    );
    console.log(
      "PASS: GET-only fixed-host transport, secret redaction and upstream failure handling",
    );
  } finally {
    global.fetch = original;
    delete process.env.CANBOSO_API_KEY;
    delete process.env.GETDIGITALTOOLS_API_KEY;
  }
}
// chained with hybridQuoteContracts below
// Semantic changes must invalidate approval even when a legacy type field is also present.
const beforeDelivery = normalizeCatalog("toolsmarket", {
  ok: true,
  products: [
    {
      product_id: "fixture",
      name: "Fixture",
      price: 1,
      stock: 2,
      type: "account",
      delivery_type: "codes",
      auto_delivery: 1,
    },
  ],
}).offers[0];
const afterDelivery = normalizeCatalog("toolsmarket", {
  ok: true,
  products: [
    {
      product_id: "fixture",
      name: "Fixture",
      price: 1,
      stock: 2,
      type: "account",
      delivery_type: "manual",
      auto_delivery: 1,
    },
  ],
}).offers[0];
assert.notEqual(beforeDelivery.delivery, afterDelivery.delivery);
assert.notEqual(
  beforeDelivery.fingerprint,
  afterDelivery.fingerprint,
  "Delivery semantics must invalidate supplier approval",
);

const { classify, terms } = require("./import-supplier-storefront.cjs");
const { families } = require("./supplier-storefront-families.json");
const apiOffer = {
  name: "API 50M Token Claude 1 Day",
  description: "",
  flags: [],
  warranty: { kind: "NONE" },
};
assert.equal(classify(apiOffer, families).slug, "claude-api");
assert.equal(terms(apiOffer, { name: "Claude API" }).durationDays, 1);
assert.equal(terms(apiOffer, { name: "Claude API" }).variant.quota, "50M Token");
assert.equal(classify({ ...apiOffer, name: "Claude Pro 1 Month" }, families).slug, "claude");
assert.equal(
  classify({ ...apiOffer, name: "Discord Nitro 3M Token not guaranteed" }, families).slug,
  "discord",
);

const slotBody = {
  success: true,
  products: [
    {
      productId: "slot-1",
      name: "Slot Canva Pro 1 Month full warranty",
      description: "Invite slot on your email",
      productType: "slot",
      delivery_type: "manual",
      warranty_days: 30,
      purchaseRequirements: { customerEmail: true, quantityFixed: 1 },
      availability: { available: 12 },
      price: { amount: 0.73, currency: "USD" },
    },
  ],
};
const slotWithoutReq = normalizeCatalog("canboso2", {
  ...slotBody,
  products: [{ ...slotBody.products[0], purchaseRequirements: undefined }],
}).offers[0];
const slotWithReq = normalizeCatalog("canboso2", slotBody).offers[0];
assert.equal(slotWithReq.requiresCustomerEmail, true);
assert.equal(slotWithoutReq.requiresCustomerEmail, undefined);
assert.equal(
  slotWithReq.fingerprint,
  slotWithoutReq.fingerprint,
  "requiresCustomerEmail must not break existing fingerprints",
);
const {
  canbosoSlotResult,
} = require("../apps/api/src/modules/suppliers/live-adapters.ts");
const slotCred = canbosoSlotResult(
  {
    success: true,
    order: {
      orderCode: "ORD-SLOT-1",
      productId: "slot-1",
      productType: "slot",
      status: "completed",
      quantity: 1,
    },
    payment: { currency: "USD", amount: "0.73" },
  },
  { reference: "ref-slot-1", externalId: "slot-1" },
  "buyer-invite@example.com",
  "Auto add ACCESS THE BOT NOW: https://t.me/OtherBot",
);
assert.match(slotCred.credential.deliveryInstructions, /راهنمای محصول/);
assert.equal(slotCred.state, "COMPLETE");
assert.equal(slotCred.credential.accountEmail, "buyer-invite@example.com");
assert.equal(slotCred.credential.accountPassword, "");
const paidSlot = canbosoSlotResult(
  {
    success: true,
    order: {
      orderCode: "ORDERYV36TEM0B6",
      productId: "slot-1",
      productType: "slot",
      status: "paid",
      fulfillmentStatus: "waiting_seller",
      quantity: 1,
    },
    payment: { currency: "USD", amount: 0.73 },
  },
  { reference: "ref-slot-paid", externalId: "slot-1" },
  "buyer-invite@example.com",
);
assert.equal(paidSlot.state, "PENDING");
assert.equal(paidSlot.supplierOrderId, "ORDERYV36TEM0B6");
assert.equal(paidSlot.amount, "0.73");
console.log("PASS: Canboso slot email-invite catalog & result normalization");
const { canbosoResult } = require("../apps/api/src/modules/suppliers/live-adapters.ts");
const canboso2fa = canbosoResult(
  {
    success: true,
    order: {
      orderCode: "ORD-2FA-1",
      productId: "6a66defc3619f83cd25cc17d",
      productType: "account",
      status: "completed",
      quantity: 1,
      finalQuantity: 1,
      bonusQuantity: 0,
    },
    payment: { currency: "USD", amount: "5.64" },
    delivery: {
      accounts: [
        {
          user: "buyer@example.com",
          password: "Synthetic-pass",
          verifyEmail: "SYNTHETIC2FASECRETEXAMPLE",
        },
      ],
    },
  },
  { reference: "ref-2fa-1", externalId: "6a66defc3619f83cd25cc17d" },
);
assert(
  canboso2fa.credential.deliveryInstructions.includes("کلید تأیید دومرحله‌ای (2FA): SYNTHETIC2FASECRETEXAMPLE"),
);
assert(canboso2fa.credential.deliveryInstructions.includes("2fa.page"));
assert(!canboso2fa.credential.deliveryInstructions.includes("ایمیل بازیابی:"));
const canbosoEmailNote = canbosoResult(
  {
    success: true,
    order: {
      orderCode: "ORD-EMAIL-1",
      productId: "6a66defc3619f83cd25cc17d",
      productType: "account",
      status: "completed",
      quantity: 1,
      finalQuantity: 1,
      bonusQuantity: 0,
    },
    payment: { currency: "USD", amount: "5.64" },
    delivery: {
      accounts: [
        {
          user: "buyer@example.com",
          password: "Synthetic-pass",
          verifyEmail: "recovery@example.com",
        },
      ],
    },
  },
  { reference: "ref-email-1", externalId: "6a66defc3619f83cd25cc17d" },
);
assert(
  canbosoEmailNote.credential.deliveryInstructions.includes("ایمیل بازیابی: recovery@example.com"),
);
console.log("PASS: Canboso delivery instructions distinguish 2FA secret from recovery email");

const deepseekOfferDesc = [
  "⚡ Vibi · All-in-One API Distributor",
  "🔍 DeepSeek API is suitable for technical Q&A, code explanation, and document summarization.",
  "✳️ Featured Model · DeepSeek V4.1 Flash. Can switch to Qwen when the lock group and app support it.",
  "🎟️ Receive Items · One-time redeem code for your Vibi account.",
  "🌐 Website · https://vibi.top",
  "📣 Notification Channel · https://t.me/vibiapi",
  "📖 Setup · https://api.vibi.top/docs",
  "VIDEO Tutorial: https://t.me/vibiapi/23",
  "📊 Limits · https://api.vibi.top/wallet → Service package to check remaining limits if the package is time-limited.",
  "💬 Support · Click Support in the bot and send the order code.",
].join("\n");
const canbosoDeepseek = canbosoResult(
  {
    success: true,
    order: {
      orderCode: "ORD-VIBI-1",
      productId: "6b0000000000000000000001",
      productType: "account",
      status: "completed",
      quantity: 1,
      finalQuantity: 1,
      bonusQuantity: 0,
    },
    payment: { currency: "USD", amount: "1.11" },
    delivery: {
      accounts: [
        {
          user: "vibi-redeem-code-123",
          password: "vibi-redeem-secret",
          verifyEmail: "$",
        },
      ],
    },
  },
  { reference: "ref-vibi-1", externalId: "6b0000000000000000000001" },
  deepseekOfferDesc,
);
assert(!canbosoDeepseek.credential.deliveryInstructions.includes("2FA"));
assert(!canbosoDeepseek.credential.deliveryInstructions.includes("2fa.page"));
assert(!canbosoDeepseek.credential.deliveryInstructions.includes("کلید تأیید دومرحله‌ای"));
assert(canbosoDeepseek.credential.deliveryInstructions.includes("https://vibi.top"));
assert(canbosoDeepseek.credential.deliveryInstructions.includes("https://api.vibi.top/docs"));
assert(canbosoDeepseek.credential.deliveryInstructions.includes("https://t.me/vibiapi/23"));
assert(
  canbosoDeepseek.credential.deliveryInstructions.includes(
    "https://oostaai.store/fa/p/api-guide",
  ),
);
assert(!canbosoDeepseek.credential.deliveryInstructions.includes("Click Support in the bot"));

for (const placeholder of ["N/A", "-"]) {
  const placeholderRes = canbosoResult(
    {
      success: true,
      order: {
        orderCode: "ORD-PH-1",
        productId: "6b0000000000000000000001",
        productType: "account",
        status: "completed",
        quantity: 1,
        finalQuantity: 1,
        bonusQuantity: 0,
      },
      payment: { currency: "USD", amount: "1.11" },
      delivery: {
        accounts: [
          {
            user: "buyer@example.com",
            password: "Synthetic-pass",
            verifyEmail: placeholder,
          },
        ],
      },
    },
    { reference: "ref-ph-1", externalId: "6b0000000000000000000001" },
  );
  assert.equal(placeholderRes.credential.deliveryInstructions, undefined);
}

const canbosoLinkNote = canbosoResult(
  {
    success: true,
    order: {
      orderCode: "ORD-LINK-1",
      productId: "6b0000000000000000000001",
      productType: "account",
      status: "completed",
      quantity: 1,
      finalQuantity: 1,
      bonusQuantity: 0,
    },
    payment: { currency: "USD", amount: "1.11" },
    delivery: {
      accounts: [
        {
          user: "buyer@example.com",
          password: "Synthetic-pass",
          verifyEmail: "https://vibi.top/redeem",
        },
      ],
    },
  },
  { reference: "ref-link-1", externalId: "6b0000000000000000000001" },
);
assert(
  canbosoLinkNote.credential.deliveryInstructions.includes(
    "اطلاعات تکمیلی: https://vibi.top/redeem",
  ),
);
assert(!canbosoLinkNote.credential.deliveryInstructions.includes("2fa.page"));
console.log("PASS: Canboso delivery drops placeholder verifyEmail and includes sanitized offer setup guide");

const { venteResult } = require("../apps/api/src/modules/suppliers/live-adapters.ts");
const { deriveVariant } = require("../apps/api/src/modules/suppliers/auto-listing-rules.ts");

const { customerDelivery } = require("../apps/api/src/modules/orders/customer-delivery.ts");
const { planGuideKey, defaultGuide } = require("../apps/api/src/modules/orders/customer-delivery.ts");
const guideCatalog = require("../apps/api/src/modules/suppliers/catalog.ts");
const unsafeGuideOffer = { flags: [], description: "Just send account. Gmail | Password | 2FA or Backup Code" };
assert.equal(guideCatalog.blocksAutomaticPurchase(unsafeGuideOffer, "NONE"), true);
assert.equal(guideCatalog.blocksAutomaticPurchase({ flags: [], description: "Format: Gmail | Password | 2FA" }), false);
const hmaGuide = planGuideKey("hma", "Hma");
assert.match(defaultGuide(hmaGuide), /HMA/);
assert.equal(defaultGuide(planGuideKey("other", "Hma")), null);
assert.match(customerDelivery(null, undefined, hmaGuide).deliveryGuide, /HMA/);
assert.equal(customerDelivery("private", undefined, hmaGuide).deliveryInstructions, "private");
assert.equal(customerDelivery(null, new Map([[hmaGuide, "ویرایش مدیر"]]), hmaGuide).deliveryGuide, "ویرایش مدیر");
assert.doesNotMatch(customerDelivery("راهنمای محصول:\nunknown version", undefined, hmaGuide).deliveryGuide, /HMA/);
const inviteDelivery = customerDelivery(slotCred.credential.deliveryInstructions);
assert.match(inviteDelivery.deliveryGuide, /خودکار/);
assert.match(inviteDelivery.deliveryInstructions, /buyer-invite@example.com/);
assert.doesNotMatch(inviteDelivery.deliveryGuide, /buyer-invite/);
const deliveryTranslations = require("../apps/api/src/modules/orders/delivery-fa.json");
for (const [digest, guide] of Object.entries(deliveryTranslations)) {
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.match(guide, /[آ-ی]/);
  assert.doesNotMatch(guide, /bullshit\.services|subcription\.online|redeem\.activateit\.online/i);
  assert.doesNotMatch(guide, /t\.me\/|@\w+bot\b|<[^>]+>/i);
}
const vibiDelivery = customerDelivery(canbosoDeepseek.credential.deliveryInstructions);
assert.match(vibiDelivery.deliveryGuide, /یک‌بارمصرف/);
assert.match(vibiDelivery.deliveryGuide, /https:\/\/api\.vibi\.top\/docs/);
assert.doesNotMatch(JSON.stringify(vibiDelivery), /t\.me|Support|Distributor|Notification Channel/);
const privateNote = customerDelivery(
  "Recovery email: buyer@example.invalid\nOTP link: https://example.invalid/get?key=SECRET\nSupport: @SomeBot\nDo not change password",
);
assert.equal(
  privateNote.deliveryInstructions,
  "ایمیل بازیابی: buyer@example.invalid\nلینک دریافت کد ورود: https://example.invalid/get?key=SECRET\nرمز عبور را تغییر ندهید.",
);
assert.equal(privateNote.deliveryGuide, null);
const twoFactor = canboso2fa.credential.deliveryInstructions;
assert.equal(customerDelivery(twoFactor).deliveryInstructions, twoFactor);
const {splitDeliveryFields}=require("../apps/web/lib/delivery-fields.ts");
const separated=splitDeliveryFields(twoFactor+"\nایمیل بازیابی: synthetic@example.invalid");
assert.equal(separated.key,"SYNTHETIC2FASECRETEXAMPLE");
assert.equal(separated.recovery,"synthetic@example.invalid");
assert.match(separated.notes,/2fa.page/);
assert.doesNotMatch(separated.notes,/SYNTHETIC2FASECRETEXAMPLE|synthetic@example/);
assert.equal(splitDeliveryFields("unknown: ABC").notes,"unknown: ABC");
const changed = customerDelivery(
  twoFactor + "\n\nراهنمای محصول:\nNew offer @OtherBot https://t.me/OtherBot",
);
assert.equal(changed.deliveryInstructions, twoFactor);
assert.match(changed.deliveryGuide, /پشتیبانی/);
assert.doesNotMatch(JSON.stringify(changed), /OtherBot|New offer/);
assert.equal(customerDelivery(null).deliveryGuide, null);
assert.equal(
  customerDelivery("ABC|secret\nhttps://example.invalid/redeem?token=TOKEN").deliveryInstructions,
  "ABC|secret\nhttps://example.invalid/redeem?token=TOKEN",
);

const botFilteredDesc = [
  deepseekOfferDesc,
  "Support: @SomeBot",
  "Bot link: https://t.me/myshopbot",
  "Enter quantity to buy (1-971):",
].join("\n");

for (const pass of ["", "$"]) {
  const licRes = canbosoResult(
    {
      success: true,
      order: {
        orderCode: "ORD-LIC-1",
        productId: "6b0000000000000000000001",
        productType: "account",
        status: "completed",
        quantity: 1,
        finalQuantity: 1,
        bonusQuantity: 0,
      },
      payment: { currency: "USD", amount: "1.11" },
      delivery: {
        accounts: [
          {
            user: "VIBI-REDEEM-KEY-999",
            password: pass,
            verifyEmail: "$",
          },
        ],
      },
    },
    { reference: "ref-lic-1", externalId: "6b0000000000000000000001" },
    botFilteredDesc,
    "LICENSE",
  );
  assert.equal(licRes.credential.type, "LICENSE");
  assert.equal(licRes.credential.licenseKey, "VIBI-REDEEM-KEY-999");
  assert(!licRes.credential.deliveryInstructions.includes("2FA"));
  assert(licRes.credential.deliveryInstructions.includes("https://vibi.top"));
  assert(licRes.credential.deliveryInstructions.includes("https://t.me/vibiapi/23"));
  assert(!licRes.credential.deliveryInstructions.includes("@SomeBot"));
  assert(!licRes.credential.deliveryInstructions.includes("https://t.me/myshopbot"));
  assert(!licRes.credential.deliveryInstructions.includes("Enter quantity to buy"));
}

const acctPlaceholderPass = canbosoResult(
  {
    success: true,
    order: {
      orderCode: "ORD-PH-PASS",
      productId: "6b0000000000000000000001",
      productType: "account",
      status: "completed",
      quantity: 1,
      finalQuantity: 1,
      bonusQuantity: 0,
    },
    payment: { currency: "USD", amount: "1.11" },
    delivery: {
      accounts: [
        {
          user: "VIBI-REDEEM-KEY-999",
          password: "$",
          verifyEmail: "$",
        },
      ],
    },
  },
  { reference: "ref-ph-pass", externalId: "6b0000000000000000000001" },
);
assert.equal(acctPlaceholderPass.credential.type, "ACCOUNT");
assert.equal(acctPlaceholderPass.credential.accountPassword, "");

const venteLic = venteResult(
  {
    id: 42,
    product_id: 77,
    quantity: 1,
    delivery_type: "stock",
    idempotency_key: "ref-vente-lic",
    customer_reference: "ref-vente-lic",
    amount_usd: "1.11",
    status: "COMPLETED",
    items: [{ account_data: "VIBI-CODE-42" }],
  },
  { reference: "ref-vente-lic", externalId: "77" },
  "LICENSE",
  botFilteredDesc,
);
assert.equal(venteLic.credential.type, "LICENSE");
assert.equal(venteLic.credential.licenseKey, "VIBI-CODE-42");
assert(venteLic.credential.deliveryInstructions.includes("https://api.vibi.top/docs"));
assert(!venteLic.credential.deliveryInstructions.includes("@SomeBot"));

const derivedDeepseek = deriveVariant({
  supplier: "canboso2",
  externalId: "6b0000000000000000000001",
  name: "Deepseek API $10 1 month full warranty",
  description: deepseekOfferDesc,
  cost: "1.11",
  currency: "USD",
  stock: 971,
  onRequest: false,
  delivery: "AUTOMATIC",
  warranty: { kind: "WARRANTED", days: 30 },
  flags: [],
  fingerprint: "0".repeat(64),
});
assert.equal(derivedDeepseek.fulfillment, "CODE");
console.log("PASS: Canboso/VenteBot LICENSE delivery, placeholder password cleanup, and description CODE detection");

const { parseCanbosoBalance } = require("../apps/api/src/modules/suppliers/live-adapters.ts");
assert.equal(
  parseCanbosoBalance({ success: true, currency: "USD", balance: 7.429999 }).toString(),
  "7.429999",
);
assert.equal(
  parseCanbosoBalance({ success: true, walletCurrency: "USD", balance: "2.409999" }).toString(),
  "2.409999",
);
assert.throws(() => parseCanbosoBalance({ success: true, currency: "EUR", balance: 5 }));
assert.throws(() => parseCanbosoBalance({ success: true, balance: 5 }));
console.log("PASS: Canboso balance accepts currency or walletCurrency USD and rejects others");

const canbosoV2Catalog = normalizeCatalog("canboso2", {
  success: true,
  products: [
    {
      productId: "v2-empty-arrays",
      name: "Canboso V2 Streamlined Account",
      description: "Account 1 Month",
      productType: "account",
      promotions: [],
      purchaseRequirements: [],
      price: { amount: 1.25, currency: "USD" },
      availability: { available: 5 },
    },
  ],
});
assert.equal(canbosoV2Catalog.offers.length, 1);
assert.equal(canbosoV2Catalog.offers[0].delivery, "AUTOMATIC");
assert.equal(canbosoV2Catalog.offers[0].requiresCustomerEmail, undefined);
assert.equal(canbosoV2Catalog.offers[0].cost, "1.25");
assert.equal(c1.offers[0].delivery, "AUTOMATIC");
const canbosoUpgradeOffer = normalizeCatalog("canboso", {
  success: true,
  products: [
    {
      productId: "c1-upgrade",
      name: "ChatGPT Plus Upgrade",
      description: "Upgrade existing account",
      productType: "upgrade_account",
      price: { amount: 5, currency: "USD" },
      availability: { available: 2 },
    },
  ],
}).offers[0];
assert.equal(canbosoUpgradeOffer.delivery, "UNVERIFIED");

const warConflictOffer = {
  ...canbosoV2Catalog.offers[0],
  supplier: "canboso",
  externalId: "gpt-war-conflict",
  name: "ChatGPT Plus 1 month full warranty",
  description: "No warranty after login",
  flags: ["WARRANTY_CONFLICT"],
};
assert.equal(blocksAutomaticPurchase(warConflictOffer, "NONE"), false);
assert.equal(blocksAutomaticPurchase(warConflictOffer, "WARRANTED"), true);
assert.equal(
  blocksAutomaticPurchase({ ...warConflictOffer, flags: ["WARRANTY_CONFLICT", "SENSITIVE_MANUAL_FLOW"] }, "NONE"),
  true,
);

const { offerMatchesCheckoutVariant } = require("../apps/api/src/modules/suppliers/suppliers.service.ts");
const mockCanbosoAdapter = {
  capabilities: { priceCeiling: false, walletExposure: true, idempotency: true, lookup: true, emailInvite: true },
};
assert.equal(
  offerMatchesCheckoutVariant(normalized, warConflictOffer, mockCanbosoAdapter),
  true,
);
assert.equal(
  offerMatchesCheckoutVariant(
    { ...normalized, warranty: { kind: "WARRANTED", days: 30, coverage: "FULL" } },
    warConflictOffer,
    mockCanbosoAdapter,
  ),
  false,
);
const sensitiveCanboso2 = normalizeCatalog("canboso2", {
  success: true,
  products: [
    {
      productId: "v2-sensitive",
      name: "Manual Password Account",
      description: "Send your email and password after checkout",
      productType: "account",
      price: { amount: 5, currency: "USD" },
      availability: { available: 2 },
    },
  ],
}).offers[0];
assert.equal(sensitiveCanboso2.delivery, "UNVERIFIED");
console.log("PASS: Canboso Buyer API v2 streamlined products and auto account delivery normalize cleanly");

async function hybridQuoteContracts() {
  const fs = require("node:fs");
  const path = require("node:path");
  const { walletAdapter } = require("../apps/api/src/modules/suppliers/live-adapters.ts");
  process.env.CANBOSO2_API_KEY = "SYNTHETIC-PK-SECRET";
  const original = global.fetch;
  const offer = canbosoV2Catalog.offers[0];
  try {
    global.fetch = async (url) => {
      if (String(url).includes("/products")) {
        return Response.json({
          success: true,
          products: [
            {
              productId: "v2-empty-arrays",
              name: "Canboso V2 Streamlined Account",
              description: "Account 1 Month",
              productType: "account",
              price: { amount: 1.25, currency: "USD" },
              availability: { available: 5 },
            },
          ],
        });
      }
      if (String(url).includes("/balance")) {
        return Response.json({ success: true, currency: "USD", balance: "0.10" });
      }
      throw new Error("Unexpected URL " + url);
    };
    const quoted = await walletAdapter("canboso2").quote({
      externalId: offer.externalId,
      fingerprint: offer.fingerprint,
      currency: "USD",
      maximumCost: offer.cost,
      productType: "ACCOUNT",
      estimateWithoutWallet: true,
    });
    assert.equal(quoted.cost, "1.25");
    await assert.rejects(
      () =>
        walletAdapter("canboso2").quote({
          externalId: offer.externalId,
          fingerprint: offer.fingerprint,
          currency: "USD",
          maximumCost: offer.cost,
          productType: "ACCOUNT",
          estimateWithoutWallet: false,
        }),
      /Wallet unavailable/,
    );
    const checkoutSrc = fs.readFileSync(
      path.resolve(__dirname, "../apps/api/src/modules/suppliers/checkout.ts"),
      "utf8",
    );
    assert.match(checkoutSrc, /!methods\.online\s*&&\s*!methods\.digipay\s*&&\s*!methods\.paystar\s*&&\s*!methods\.cardToCard/);
    const fulfillmentSrc = fs.readFileSync(
      path.resolve(__dirname, "../apps/api/src/modules/suppliers/fulfillment.ts"),
      "utf8",
    );
    assert.match(fulfillmentSrc, /isWalletShortfall[\s\S]*AWAITING_FUNDS/);
    console.log("PASS: Hybrid quote estimation, DigiPay method check, and AWAITING_FUNDS fallback");
  } finally {
    global.fetch = original;
    delete process.env.CANBOSO2_API_KEY;
  }
}
networkContracts()
  .then(hybridQuoteContracts)
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "postgresql://oosta:oosta@127.0.0.1:5432/oosta";
const { selectRelatedByPrice } = require("../apps/api/src/modules/catalog/catalog.service.ts");
const relatedSelected = selectRelatedByPrice(
  [
    {
      id: "grok-50m",
      category: { id: "ai", name: "AI", slug: "ai" },
      availability: "SUPPLIER_STOCK",
      priceFrom: null,
      currency: "IRR",
      indicativePriceFrom: { amount: 500_000_000, currency: "IRR", expiresAt: "2099-01-01T00:00:00Z" },
      onlineCheckoutAvailable: true,
    },
    {
      id: "perplexity-43m",
      category: { id: "ai", name: "AI", slug: "ai" },
      availability: "SUPPLIER_STOCK",
      priceFrom: null,
      currency: "IRR",
      indicativePriceFrom: { amount: 430_000_000, currency: "IRR", expiresAt: "2099-01-01T00:00:00Z" },
      onlineCheckoutAvailable: false,
    },
    {
      id: "canva-3m",
      category: { id: "design", name: "Design", slug: "design" },
      availability: "SUPPLIER_STOCK",
      priceFrom: null,
      currency: "IRR",
      indicativePriceFrom: { amount: 18_500_000, currency: "IRR", expiresAt: "2099-01-01T00:00:00Z" },
      onlineCheckoutAvailable: true,
    },
    {
      id: "fin-ai",
      category: { id: "ai", name: "AI", slug: "ai" },
      availability: "SUPPLIER_STOCK",
      priceFrom: null,
      currency: "IRR",
      indicativePriceFrom: { amount: 12_000_000, currency: "IRR", expiresAt: "2099-01-01T00:00:00Z" },
      onlineCheckoutAvailable: true,
    },
    {
      id: "claude-12m",
      category: { id: "ai", name: "AI", slug: "ai" },
      availability: "LOCAL_STOCK",
      priceFrom: 12_000_000,
      currency: "IRR",
      indicativePriceFrom: null,
      onlineCheckoutAvailable: true,
    },
  ],
  19_500_000,
  "ai",
  3,
);
assert.deepEqual(
  relatedSelected.map((item) => item.id),
  ["claude-12m", "fin-ai", "canva-3m"],
  "Related items stay in 0.3x-3x band and rank same-category online-buyable products ahead of cross-category",
);
console.log("PASS: selectRelatedByPrice prioritizes in-band online-buyable related products");

// Fingerprint split: description-only drift is classified separately from identity changes.
{
  const { classifyOfferChange } = require("../apps/api/src/modules/suppliers/suppliers.service.ts");
  const driftBase = {
    productId: "drift-1",
    name: "Drift fixture Plus 1 Month",
    description: "Private account.",
    price: { amount: 2, currency: "USD" },
    availability: { available: 3 },
    productType: "account",
  };
  const offerOf = (p) => normalizeCatalog("canboso2", { success: true, products: [p] }).offers[0];
  const before = offerOf(driftBase);
  const textOnly = offerOf({ ...driftBase, description: "Private account. New steps." });
  assert.match(before.coreFingerprint, /^[a-f0-9]{64}$/);
  assert.notEqual(before.fingerprint, textOnly.fingerprint, "Full fingerprint still covers text");
  assert.equal(before.coreFingerprint, textOnly.coreFingerprint);
  assert.equal(
    offerOf({ ...driftBase, price: { amount: 9, currency: "USD" } }).fingerprint,
    before.fingerprint,
  );
  for (const changed of [
    { ...driftBase, name: "Drift fixture Plus 1 Week" },
    { ...driftBase, price: { amount: 2, currency: "USDT" } },
    { ...driftBase, productType: "slot" },
    { ...driftBase, description: "Send your email and password to the seller." },
  ])
    assert.notEqual(
      offerOf(changed).coreFingerprint,
      before.coreFingerprint,
      JSON.stringify(changed),
    );
  assert.deepEqual(classifyOfferChange(before, textOnly), {
    kind: "TEXT_ONLY",
    fields: ["description"],
  });
  const renamed = classifyOfferChange(before, offerOf({ ...driftBase, name: "Drift 1 Week" }));
  assert.equal(renamed.kind, "CRITICAL");
  assert(renamed.fields.includes("name"));
  const hiddenIdentity = classifyOfferChange(
    before,
    offerOf({ ...driftBase, productType: "slot" }),
  );
  assert.equal(hiddenIdentity.kind, "CRITICAL", "Unseen identity fields are never text-only");
  assert.deepEqual(classifyOfferChange(null, textOnly), { kind: "UNKNOWN", fields: [] });
  const legacy = { ...before };
  delete legacy.coreFingerprint;
  assert.equal(
    classifyOfferChange(legacy, textOnly).kind,
    "UNKNOWN",
    "Legacy snapshots are not guessed",
  );
  console.log("PASS: supplier fingerprint split classifies text-only drift without approving it");
}
