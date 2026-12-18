import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pricingSchema } from "../src/modules/suppliers/pricing";
import { Prisma } from "@prisma/client";
import { inject } from "light-my-request";
import { prisma } from "../src/lib/prisma";
import { normalizeCatalog } from "../src/modules/suppliers/catalog";
import { variantSchema, variantKey } from "../src/modules/suppliers/variant";
import { walletAdapter, liveSupplierRegistry } from "../src/modules/suppliers/live-adapters";
import {
  dispatchManualSupplier,
  manualSupplierWalletSnapshot,
  processSupplierFulfillment,
  reconcileSupplierFulfillment,
} from "../src/modules/suppliers/fulfillment";
import { reserveWallet } from "../src/modules/suppliers/wallet-budget";
import { manualSupplierJobs, refundManualSupplier } from "../src/modules/suppliers/manual-admin";
import { env } from "../src/config/env";
import { patchGatewayConfig } from "../src/lib/gatewayConfig";
import { uploadReceipt } from "../src/modules/orders/orders.service";
import { createApp } from "../src/app";
import { signAccessToken } from "../src/lib/jwt";
import { createSupplierCheckout } from "../src/modules/suppliers/checkout";
import { selectSupplierPurchase } from "../src/modules/suppliers/fulfillment";
import { generateApiKey } from "../src/lib/apiKey";
import type { SupplierAdapter } from "../src/modules/suppliers/fulfillment";
import { cartSignature } from "../src/modules/orders/cart-state";
import { getWelcomeGift } from "../src/modules/orders/welcome-gift";
import { reconcileOnlineCartPayments } from "../src/modules/orders/cart-payment-recovery";
import { expireOnlineSupplierOrder } from "../src/modules/suppliers/online-order-expiry";

assert.equal(process.env.ISOLATED_REGRESSION_DB, "1");
const acceptedRisk = {
  capabilities: { priceCeiling: false, walletExposure: true, idempotency: true, lookup: true },
  quote: async () => null,
  purchase: async () => null,
  lookup: async () => null,
} satisfies SupplierAdapter;
assert.equal(
  createSupplierCheckout(new Map([["ventebot", acceptedRisk]])).available,
  true,
  "Explicit existing-wallet adapters must not falsely claim an upstream price ceiling",
);
console.log("PASS: explicit wallet exposure capability");

const variant = variantSchema.parse({
  plan: "Synthetic",
  access: "PERSONAL",
  fulfillment: "ACCOUNT",
  delivery: "AUTOMATIC",
  warranty: { kind: "NONE" },
  region: "GLOBAL",
  quota: "MONTHLY",
});
let vendorOrderId = 700;
const capcutId = "6ae56552ca7826922602de76";
const capcutName = "Capcut Pro 500 credit 7D warranty 6D";
let posts = 0,
  wallet = "2",
  price = "0.5",
  mode = "complete",
  reference = "";
const originalFetch = globalThis.fetch;
const merchant = "synthetic-supplier-gateway";
let gatewayMode: "initialization-error" | "unpaid" | "paid" = "unpaid";
let inquiryStatus: "IN_BANK" | "REVERSED" = "IN_BANK";
let gatewayAuthority = "";
let gatewayAmount = 0;
const rawCatalog = (supplier: string) => ({
  success: true,
  products:
    supplier === "ventebot"
      ? [
          {
            id: 101,
            name: "Synthetic account",
            description: "Synthetic fixture",
            price_usd: price,
            stock: 5,
            delivery_type: "stock",
            warranty_days: 0,
            api_test: false,
          },
        ]
      : [
          {
            productId: supplier === "canboso2" ? capcutId : "sku-1",
            name: supplier === "canboso2" ? capcutName : "Synthetic account",
            description: "Synthetic fixture",
            price: { amount: price, currency: "USD" },
            availability: { available: 5 },
            productType: "account",
          },
        ],
});
const rawVente = () => ({
  id: vendorOrderId,
  product_id: mode === "wrong-id" ? 102 : 101,
  quantity: 1,
  delivery_type: "stock",
  idempotency_key: reference,
  customer_reference: reference,
  amount_usd: mode === "drift" ? "1.2" : "0.5",
  status: "COMPLETED",
  items: [
    {
      account_data:
        mode === "dashed"
          ? "dash-fixture@example.invalid-------Synth:pa$s-1"
          : "fixture@example.invalid|synthetic-password|recovery@example.invalid",
    },
  ],
});
globalThis.fetch = (async (url: string | URL | Request, options?: RequestInit) => {
  const u = new URL(String(url));
  if (u.hostname === "sandbox.zarinpal.com") {
    const body = JSON.parse(String(options?.body));
    assert.equal(body.merchant_id, merchant);
    assert.equal(options?.method, "POST");
    if (u.pathname.endsWith("/request.json")) {
      if (gatewayMode === "initialization-error") return new Response(null, { status: 503 });
      gatewayAmount = body.amount;
      return Response.json({ data: { code: 100, authority: gatewayAuthority } });
    }
    assert.equal(body.authority, gatewayAuthority);
    if (u.pathname.endsWith("/inquiry.json"))
      return Response.json({ data: { code: 100, status: inquiryStatus } });
    assert.equal(u.pathname, "/pg/v4/payment/verify.json");
    assert.equal(body.amount, gatewayAmount);
    return Response.json({
      data: gatewayMode === "paid" ? { code: 100, ref_id: 412345 } : { code: -21 },
    });
  }
  const key = new Headers(options?.headers).get("x-buyer-key");
  const supplier =
    u.hostname === "canboso.com"
      ? key === "synthetic-premikey-wallet-key"
        ? "canboso2"
        : "canboso"
      : u.hostname === "batman.sarl"
        ? "ventebot"
        : "FORBIDDEN";
  assert.notEqual(supplier, "FORBIDDEN", "No real external calls in wallet regressions");
  if (u.pathname.endsWith("/products")) return Response.json(rawCatalog(supplier));
  if (u.pathname.endsWith("/balance"))
    return Response.json({ success: true, walletCurrency: "USD", balance: wallet });
  if (u.pathname.endsWith("/me")) return Response.json({ success: true, wallet_balance: wallet });
  if (u.pathname.endsWith("/quote"))
    return Response.json({
      success: true,
      quote: {
        product_id: 101,
        quantity: 1,
        total: mode === "quote-drift" ? "0.7" : price,
        delivery_type: "stock",
        stock: 5,
      },
      wallet_balance: wallet,
    });
  if (u.pathname.endsWith("/orders/lookup")) {
    assert.equal(options?.method, "GET");
    return Response.json({
      success: true,
      results:
        mode === "not-found"
          ? []
          : [
              {
                idempotency_key: reference,
                customer_reference: reference,
                request_status: mode === "no-charge" ? "failed_no_charge" : "completed",
                order: mode === "no-charge" ? null : rawVente(),
              },
            ],
    });
  }
  assert.equal(options?.method, "POST");
  const body = JSON.parse(String(options?.body)) as Record<string, unknown>;
  posts++;
  reference =
    supplier === "ventebot"
      ? String(body.idempotency_key)
      : String((options?.headers as Record<string, string>)["Idempotency-Key"]);
  assert.equal(body.quantity, 1);
  assert(reference.startsWith("wallet-fixture-") || reference.startsWith("oosta-checkout-"));
  if (mode === "timeout" || mode === "not-found" || mode === "no-charge")
    throw new Error("Synthetic lost response");
  if (mode === "malformed") return Response.json({ success: true, delivery: "invalid" });
  if (supplier === "ventebot") return Response.json({ success: true, order: rawVente() });
  return Response.json({
    success: true,
    order: {
      orderCode: "fixture-" + reference,
      productId: mode === "wrong-id" ? "sku-other" : supplier === "canboso2" ? capcutId : "sku-1",
      productType: "account",
      status: "completed",
      quantity: 1,
      bonusQuantity: 0,
      finalQuantity: 1,
    },
    payment: {
      currency: mode === "wrong-currency" ? "USDT" : "USD",
      amount: mode === "drift" ? "1.2" : supplier === "canboso2" ? "0.46" : "0.5",
    },
    delivery: {
      accounts: [
        {
          user:
            supplier === "canboso2"
              ? "fixture@example.invalid|synthetic-password" +
                (mode === "bad-packed" ? "|unexpected" : "")
              : "fixture@example.invalid",
          password: supplier === "canboso2" ? "" : "synthetic-password",
          verifyEmail: "recovery@example.invalid",
          otherInfo: "Synthetic instructions",
        },
      ],
    },
  });
}) as typeof fetch;
process.env.CANBOSO_API_KEY = "synthetic-canboso-wallet-key";
process.env.CANBOSO2_API_KEY = "synthetic-premikey-wallet-key";
process.env.VENTEBOT_API_KEY = "synthetic-vente-wallet-key";

async function fixture(supplier: "canboso" | "canboso2" | "ventebot" = "canboso", state = "READY") {
  vendorOrderId++;
  mode = "complete";
  posts = 0;
  price = supplier === "canboso2" ? "0.46" : "0.5";
  wallet = supplier === "canboso2" ? "0.46" : "2";
  await prisma.supplierWalletBudget.upsert({
    where: { supplier },
    create: { supplier, currency: "USD", authorizedAmount: 2, remainingAmount: 2, enabled: true },
    update: {
      currency: "USD",
      enabled: true,
      authorizedAmount: 2,
      remainingAmount: 2,
      activeReference: null,
    },
  });
  const catalog = normalizeCatalog(supplier, rawCatalog(supplier));
  assert.equal(catalog.offers.length, 1);
  await prisma.siteSetting.upsert({
    where: { key: "suppliers.catalog." + supplier },
    create: { key: "suppliers.catalog." + supplier, value: JSON.stringify(catalog) },
    update: { value: JSON.stringify(catalog) },
  });
  await prisma.siteSetting.upsert({
    where: { key: "suppliers.pricing" },
    create: { key: "suppliers.pricing", value: "" },
    update: {},
  });
  await prisma.siteSetting.update({
    where: { key: "suppliers.pricing" },
    data: {
      value: JSON.stringify({
        enabled: true,
        rateSource: "MANUAL",
        rates: { USD: "100000" },
        markupPercent: "30",
        minimumProfitIrr: "0",
        fixedCostIrr: "0",
        ttlSeconds: 900,
        updatedAt: new Date().toISOString(),
      }),
    },
  });
  await prisma.siteSetting.upsert({
    where: { key: "pay.provider" },
    create: { key: "pay.provider", value: "mock" },
    update: { value: "mock" },
  });
  const user = await prisma.user.create({
    data: {
      name: "Synthetic wallet",
      email: randomUUID() + "@example.invalid",
      passwordHash: "synthetic-unused",
    },
  });
  const product = await prisma.product.create({
    data: {
      name: "Synthetic wallet product",
      slug: randomUUID(),
      type: "ACCOUNT",
      description: "Synthetic only",
      category: { create: { name: "Synthetic wallet category", slug: randomUUID() } },
      plans: {
        create: {
          label: "Synthetic month",
          price: 65000,
          source: "SUPPLIER",
          durationDays: 30,
          variant,
          supplierMappings: [
            {
              supplier,
              externalId: catalog.offers[0].externalId,
              fingerprint: catalog.offers[0].fingerprint,
              variantKey: variantKey(variant, 30),
              automaticVerified: true,
            },
          ],
        },
      },
    },
    include: { plans: true },
  });
  const order = await prisma.order.create({
    data: {
      userId: user.id,
      totalAmount: 65000,
      currency: "IRR",
      paymentStatus: "PAID_PENDING_FULFILLMENT",
      paidAt: new Date(),
      paymentProvider: "ZARINPAL",
      paymentRefId: "synthetic-" + randomUUID(),
      items: {
        create: {
          productId: product.id,
          planId: product.plans[0].id,
          quantity: 1,
          unitPrice: 65000,
          lineTotal: 65000,
          planSnapshot: { source: "SUPPLIER", variant, durationDays: 30 },
        },
      },
    },
  });
  const job = await prisma.supplierFulfillment.create({
    data: {
      orderId: order.id,
      supplier,
      reference: "wallet-fixture-" + randomUUID(),
      externalId: catalog.offers[0].externalId,
      fingerprint: catalog.offers[0].fingerprint,
      variantKey: variantKey(variant, 30),
      quoteId: randomUUID(),
      maximumCost: "0.5",
      currency: "USD",
      expiresAt: new Date(Date.now() + 900000),
      state,
    },
  });
  return { job, order, product, user, registry: new Map([[supplier, walletAdapter(supplier)]]) };
}

async function verifyCapcutCheckout() {
  assert(!env.TELEGRAM_BOT_TOKEN);
  const stagedFixture = await fixture("canboso", "NO_CHARGE");
  const stagedPlan = stagedFixture.product.plans[0];
  const manualOfferCatalog = normalizeCatalog("canboso", {
    success: true,
    products: [
      {
        productId: "sku-manual-1",
        name: "Synthetic upgrade",
        description: "Synthetic fixture",
        price: { amount: price, currency: "USD" },
        availability: { available: 5 },
        productType: "upgrade_account",
      },
    ],
  });
  await prisma.siteSetting.upsert({
    where: { key: "suppliers.catalog.canboso" },
    create: { key: "suppliers.catalog.canboso", value: JSON.stringify(manualOfferCatalog) },
    update: { value: JSON.stringify(manualOfferCatalog) },
  });
  const f = await fixture("canboso2", "NO_CHARGE");
  env.SUPPLIER_MANUAL_APPROVAL = true;
  await patchGatewayConfig({
    cardEnabled: true,
    cardNumber: "1234567890123456",
    cardHolder: "Synthetic",
  });
  await prisma.supplierWalletBudget.update({
    where: { supplier: "canboso2" },
    data: { remainingAmount: "0.46", authorizedAmount: "0.46" },
  });
  const plan = f.product.plans[0];
  const stagedVariant = variantSchema.parse({
    ...variant,
    plan: "CapCut",
    quota: "500 credits",
    delivery: "MANUAL",
  });
  const stagedMappings = [
    {
      ...((stagedPlan.supplierMappings as Prisma.JsonArray)[0] as Prisma.JsonObject),
      externalId: manualOfferCatalog.offers[0].externalId,
      fingerprint: manualOfferCatalog.offers[0].fingerprint,
      automaticVerified: false,
      variantKey: variantKey(stagedVariant, null),
    },
  ];
  await prisma.productPlan.update({
    where: { id: stagedPlan.id },
    data: { variant: stagedVariant, durationDays: null, supplierMappings: stagedMappings },
  });
  const app = createApp({ supplierAdapters: f.registry });
  const buyerToken = signAccessToken({ sub: f.user.id, role: "USER" });
  const admin = await prisma.user.create({
    data: { name: "CapCut QA admin", passwordHash: "unused", role: "ADMIN" },
  });
  const adminToken = signAccessToken({ sub: admin.id, role: "ADMIN" });
  const call = (method: "GET" | "POST", url: string, payload?: object, token = buyerToken) =>
    inject(app, { method, url, payload, headers: { authorization: "Bearer " + token } });

  const current = await call("POST", "/supplier-quotes", { planId: stagedPlan.id });
  assert.equal(current.statusCode, 200, current.body);
  assert.equal(current.json().quote.kind, "INDICATIVE");
  assert.equal(
    (await call("POST", "/supplier-checkout/quotes", { planId: stagedPlan.id })).statusCode,
    503,
  );
  assert.equal(posts, 0);

  // Clean PremiKeyBot (canboso2) account offers normalize to AUTOMATIC and check out via cart.
  const mappings = plan.supplierMappings as Prisma.JsonArray;
  const approvedVariant = variantSchema.parse({ ...stagedVariant, delivery: "AUTOMATIC" });
  await prisma.productPlan.update({
    where: { id: plan.id },
    data: {
      durationDays: null,
      variant: approvedVariant,
      supplierMappings: [
        {
          ...(mappings[0] as Prisma.JsonObject),
          automaticVerified: true,
          variantKey: variantKey(approvedVariant, null),
        },
      ],
    },
  });
  const added = await call("POST", "/cart/items", { planId: plan.id });
  assert.equal(added.statusCode, 201, added.body);
  const path = "/cart/items/" + added.json().id;
  const reviewed = await call("POST", path + "/review", {});
  assert.equal(reviewed.statusCode, 200, reviewed.body);
  const { invoice } = reviewed.json();
  assert.equal(invoice.methods.cardToCard, true);
  const payment = {
    quoteId: invoice.quoteId,
    subtotal: invoice.subtotal,
    total: invoice.total,
    method: "card_to_card",
  };
  const created = await call("POST", path + "/pay", payment);
  assert.equal(created.statusCode, 201, created.body);
  const orderId = created.json().order.id;
  assert.equal((await call("POST", path + "/pay", payment)).json().order.id, orderId);
  const job = await prisma.supplierFulfillment.findFirstOrThrow({ where: { orderId } });
  assert.equal(job.supplier, "canboso2");
  assert.equal(job.externalId, capcutId);
  assert.equal(job.maximumCost.toString(), "0.46");
  const dispatchPath = "/admin/suppliers/manual/" + job.id + "/dispatch";
  assert.equal((await call("POST", dispatchPath, {}, adminToken)).statusCode, 409);
  assert.equal(posts, 0);
  const receipt = await uploadReceipt(
    f.user.id,
    orderId,
    { buffer: Buffer.from("synthetic PNG"), mimetype: "image/png" },
    "12345678",
  );
  const approval = "/admin/receipts/" + receipt.receiptId + "/approve";
  assert.equal((await call("POST", approval, {})).statusCode, 403);
  assert.equal((await call("POST", approval, {}, adminToken)).statusCode, 200);
  assert.equal(posts, 0);
  const dispatched = await call("POST", dispatchPath, {}, adminToken);
  assert.equal(dispatched.statusCode, 200, dispatched.body);
  assert.equal(dispatched.json().state, "DELIVERED");
  assert.equal(posts, 1);
  assert.equal((await budget("canboso2")).remainingAmount.toString(), "0");
  assert.equal((await call("POST", dispatchPath, {}, adminToken)).statusCode, 409);
  assert.equal(posts, 1);
  const complete = await call("GET", "/orders/" + orderId);
  assert.equal(complete.json().order.paymentStatus, "PAID");
  assert.equal(complete.json().order.items[0].credentials.length, 1);
  const [deliveredAccount] = complete.json().order.items[0].credentials;
  assert.equal(deliveredAccount.accountEmail, "fixture@example.invalid");
  assert.equal(deliveredAccount.accountPassword, "synthetic-password");
  assert.match(String(complete.headers["cache-control"]), /private.*no-store/);
  const malformed = await fixture("canboso2");
  mode = "bad-packed";
  const rejected = await processSupplierFulfillment(malformed.job.id, malformed.registry);
  assert.equal(rejected.state, "UNCERTAIN");
  assert.equal(
    await prisma.inventoryItem.count({ where: { orderItem: { orderId: malformed.order.id } } }),
    0,
  );
  console.log(
    "PASS: exact PremiKey CapCut SKU via cart and receipt-to-dispatch with simulated upstream, one debit and owner delivery",
  );
}
async function budget(supplier = "canboso") {
  return prisma.supplierWalletBudget.findUniqueOrThrow({ where: { supplier } });
}

async function verifyManualBatmanWallet() {
  const f = await fixture("ventebot", "AWAITING_FUNDS");
  env.SUPPLIER_MANUAL_APPROVAL = true;
  try {
    const admin = await prisma.user.create({
      data: { name: "Synthetic buyer operator", passwordHash: "unused", role: "ADMIN" },
    });
    const receipt = await prisma.receipt.create({
      data: {
        orderId: f.order.id,
        imageData: Buffer.from("synthetic"),
        mimeType: "image/png",
        status: "APPROVED",
      },
    });
    await prisma.order.update({
      where: { id: f.order.id },
      data: {
        paymentProvider: "CARD_TO_CARD",
        paymentRefId: `card:${receipt.id}`,
        paymentMetadata: {
          manualSupplier: true,
          quoteId: f.job.quoteId,
          number: "1234567890123456",
          holder: "Synthetic",
          bank: "Synthetic",
          expiresAt: f.job.expiresAt.toISOString(),
        },
      },
    });
    await prisma.supplierWalletBudget.update({
      where: { supplier: "ventebot" },
      data: { remainingAmount: "0.16" },
    });
    await assert.rejects(dispatchManualSupplier(f.job.id, f.user.id, f.registry), {
      statusCode: 403,
    });
    assert.equal(posts, 0);
    const snapshot = await manualSupplierWalletSnapshot({ id: f.job.id }, admin.id, f.registry);
    assert.equal(
      snapshot.blocked,
      null,
      "BatmanBot manual dispatch must use the funded live wallet",
    );
    wallet = "0.1";
    await assert.rejects(dispatchManualSupplier(f.job.id, admin.id, f.registry), {
      code: "SUPPLIER_WALLET_UNAVAILABLE",
    });
    assert.equal(posts, 0);
    wallet = "2";
    await prisma.supplierWalletBudget.update({
      where: { supplier: "ventebot" },
      data: { activeReference: "other-purchase", remainingAmount: 0 },
    });
    await assert.rejects(dispatchManualSupplier(f.job.id, admin.id, f.registry), {
      code: "SUPPLIER_WALLET_UNAVAILABLE",
    });
    assert.equal(posts, 0);
    await prisma.supplierWalletBudget.update({
      where: { supplier: "ventebot" },
      data: { activeReference: null, remainingAmount: "0.16" },
    });
    const result = await dispatchManualSupplier(f.job.id, admin.id, f.registry);
    assert.equal(result.state, "DELIVERED");
    assert.equal(posts, 1);
    assert.equal((await budget("ventebot")).remainingAmount.toString(), "0.16");
    assert.equal((await budget("ventebot")).activeReference, null);
    await assert.rejects(dispatchManualSupplier(f.job.id, admin.id, f.registry));
    assert.equal(posts, 1);
  } finally {
    env.SUPPLIER_MANUAL_APPROVAL = false;
  }
}

async function onlineWelcomeFixture() {
  const f = await fixture();
  await prisma.supplierFulfillment.delete({ where: { id: f.job.id } });
  await prisma.order.delete({ where: { id: f.order.id } });
  await patchGatewayConfig({
    provider: "zarinpal",
    zarinpalMerchantId: merchant,
    zarinpalSandbox: true,
  });
  const checkout = createSupplierCheckout(f.registry);
  const plan = f.product.plans[0];
  const q = await checkout.quote(f.user.id, plan.id);
  const gift = await prisma.welcomeGift.create({
    data: { userId: f.user.id, code: "WELCOME-" + randomUUID() },
  });
  const line = await prisma.cartLine.create({
    data: {
      userId: f.user.id,
      planId: plan.id,
      signature: cartSignature(plan),
      amount: q.amount,
      currency: q.currency,
      expiresAt: new Date(Date.now() + 60_000),
    },
  });
  const cart = {
    lineId: line.id,
    code: gift.code,
    subtotal: String(q.amount),
    total: String(q.amount - Math.floor(q.amount * 0.15)),
  };
  gatewayAuthority = "A" + randomUUID();
  return { ...f, checkout, q, cart };
}

async function resetsWelcomeAfterInitializationFailure() {
  const { user, q, cart, checkout } = await onlineWelcomeFixture();
  gatewayMode = "initialization-error";
  await assert.rejects(checkout.create("wrong-owner", q.id, "online", cart), {
    code: "SUPPLIER_QUOTE_EXPIRED",
  });
  await assert.rejects(checkout.create(user.id, q.id, "online", cart), {
    code: "PAYMENT_INITIALIZATION_FAILED",
  });
  const order = await prisma.order.findFirstOrThrow({
    where: { supplierCheckoutQuotes: { some: { id: q.id } } },
    include: { supplierFulfillments: true },
  });
  assert.equal(order.welcomeGift, true);
  assert.equal(order.paymentAuthority, null);
  assert.equal(order.paymentStatus, "EXPIRED");
  assert.equal(order.supplierFulfillments[0]?.state, "NO_CHARGE");
  assert.equal(
    (await prisma.cartLine.findUniqueOrThrow({ where: { id: cart.lineId } })).orderId,
    null,
  );
  assert.equal((await getWelcomeGift(user.id))?.state, "AVAILABLE");
  assert.equal((await budget()).remainingAmount.toString(), "2");
  assert.equal((await budget()).activeReference, null);
  assert.equal(posts, 0);
}

async function preservesLateVerifiedSupplierPayment() {
  const { user, q, cart, checkout } = await onlineWelcomeFixture();
  gatewayMode = "unpaid";
  const created = await checkout.create(user.id, q.id, "online", cart);
  const orderId = created.order.id;
  const job = await prisma.supplierFulfillment.findFirstOrThrow({ where: { orderId } });
  await prisma.supplierFulfillment.update({
    where: { id: job.id },
    data: { expiresAt: new Date(0) },
  });
  await checkout.sweep();
  assert.equal(
    (await budget()).activeReference,
    job.reference,
    "A local supplier quote deadline cannot release a Zarinpal reservation",
  );
  assert.equal((await checkout.verify(gatewayAuthority, "NOK"))?.status, "failed");
  assert.equal(await expireOnlineSupplierOrder(orderId, "wrong-authority"), false);

  inquiryStatus = "IN_BANK";
  await reconcileOnlineCartPayments(new Date(), checkout.verify);
  assert.equal((await budget()).activeReference, job.reference);
  assert.equal((await getWelcomeGift(user.id))?.state, "RESERVED");

  inquiryStatus = "REVERSED";
  await reconcileOnlineCartPayments(new Date(), checkout.verify);
  await reconcileOnlineCartPayments(new Date(), checkout.verify);
  const expired = await prisma.order.findUniqueOrThrow({
    where: { id: orderId },
    include: { supplierFulfillments: true },
  });
  assert.equal(expired.paymentStatus, "EXPIRED");
  assert.equal(expired.supplierFulfillments[0]?.state, "NO_CHARGE");
  assert.equal(
    (await prisma.cartLine.findUniqueOrThrow({ where: { id: cart.lineId } })).orderId,
    null,
  );
  assert.equal((await getWelcomeGift(user.id))?.state, "AVAILABLE");
  assert.equal((await budget()).remainingAmount.toString(), "2");

  assert.equal((await checkout.verify(gatewayAuthority, "OK"))?.status, "failed");
  assert.equal((await checkout.verify(gatewayAuthority, "NOK"))?.status, "failed");
  gatewayMode = "paid";
  assert.equal((await checkout.verify(gatewayAuthority, "OK"))?.status, "pending");
  assert.equal((await checkout.verify(gatewayAuthority, "OK"))?.status, "pending");
  const paid = await prisma.order.findUniqueOrThrow({
    where: { id: orderId },
    include: { supplierFulfillments: true },
  });
  assert.equal(paid.paymentStatus, "PAID_PENDING_FULFILLMENT");
  assert.equal(paid.paymentRefId, "412345");
  assert(paid.paidAt);
  assert.equal(paid.supplierFulfillments[0]?.state, "REVIEW");
  assert.equal((await budget()).remainingAmount.toString(), "2");
  assert.equal(posts, 0);
  // Nothing was bought from the supplier, so the admin can record the refund.
  const lateJob = paid.supplierFulfillments[0]!;
  assert.equal(
    (await manualSupplierJobs(orderId)).find((j) => j.id === lateJob.id)?.refundable,
    true,
  );
  const admin = await prisma.user.create({
    data: {
      name: "Synthetic late-payment admin",
      email: randomUUID() + "@example.invalid",
      passwordHash: "unused",
      role: "ADMIN",
    },
  });
  await assert.rejects(refundManualSupplier(lateJob.id, user.id, "REF-LATE-BUYER"), {
    code: "FORBIDDEN",
  });
  assert.equal((await refundManualSupplier(lateJob.id, admin.id, "REF-LATE-1")).state, "REFUNDED");
  await assert.rejects(refundManualSupplier(lateJob.id, admin.id, "REF-LATE-2"));
  assert.equal(posts, 0);
}
async function combinedFixture(
  supplier: "canboso" | "ventebot",
  link: "own" | "other-line" | "foreign" | "none",
) {
  const f = await fixture(supplier);
  const supplierItem = await prisma.orderItem.findFirstOrThrow({ where: { orderId: f.order.id } });
  const local = await prisma.product.create({
    data: {
      name: "Synthetic local stock",
      slug: randomUUID(),
      type: "ACCOUNT",
      description: "Synthetic only",
      category: { create: { name: "Synthetic local category", slug: randomUUID() } },
      plans: { create: { label: "Local month", price: 35000, durationDays: 30 } },
    },
    include: { plans: true },
  });
  const localItem = await prisma.orderItem.create({
    data: {
      orderId: f.order.id,
      productId: local.id,
      planId: local.plans[0].id,
      quantity: 1,
      unitPrice: 35000,
      lineTotal: 35000,
    },
  });
  await prisma.order.update({ where: { id: f.order.id }, data: { totalAmount: 100000 } });
  const foreign = link === "foreign" ? await fixture(supplier) : null;
  const foreignItem = foreign
    ? await prisma.orderItem.findFirstOrThrow({ where: { orderId: foreign.order.id } })
    : null;
  const orderItemId =
    link === "own"
      ? supplierItem.id
      : link === "other-line"
        ? localItem.id
        : link === "foreign"
          ? foreignItem!.id
          : null;
  // Mirrors the combined checkout, which links every supplier job to its own order line.
  const job = await prisma.supplierFulfillment.update({
    where: { id: f.job.id },
    data: { orderItemId },
  });
  if (foreign)
    await prisma.supplierFulfillment.update({
      where: { id: foreign.job.id },
      data: { state: "NO_CHARGE" },
    });
  vendorOrderId++;
  mode = "complete";
  posts = 0;
  return { ...f, job, supplierItem, localItem };
}

async function verifyCombinedOrderDelivery() {
  for (const supplier of ["canboso", "ventebot"] as const) {
    const ok = await combinedFixture(supplier, "own");
    const outcome = await processSupplierFulfillment(ok.job.id, ok.registry);
    assert.equal(outcome.state, "DELIVERED", supplier + " combined-order line must be purchased");
    assert.equal(posts, 1);
    const delivered = await prisma.inventoryItem.findFirstOrThrow({
      where: { orderItemId: ok.supplierItem.id },
    });
    assert.equal(delivered.orderItemId, ok.supplierItem.id);
    assert.equal(
      await prisma.siteSetting.count({ where: { key: "supplierAudit.overCap." + ok.job.id } }),
      0,
      "A debit within the line cap is not flagged",
    );
    assert.equal(
      await prisma.inventoryItem.count({ where: { orderItemId: ok.localItem.id } }),
      0,
      "Supplier credential must not be attached to the local-stock line",
    );
  }
  console.log("PASS: combined order delivers the linked supplier line");
  for (const link of ["other-line", "foreign", "none"] as const) {
    const bad = await combinedFixture("canboso", link);
    const outcome = await processSupplierFulfillment(bad.job.id, bad.registry).catch(
      (error: Error) => ({ state: "REJECTED:" + error.message }),
    );
    assert.notEqual(outcome.state, "DELIVERED", link + " must not purchase");
    assert.equal(posts, 0, link + " must not call the supplier purchase endpoint");
    assert.equal(
      await prisma.inventoryItem.count({ where: { orderItem: { orderId: bad.order.id } } }),
      0,
    );
  }
  console.log("PASS: combined order rejects unlinked, foreign and non-supplier lines");
}

async function verifyStuckOnlineRefunds() {
  const admin = await prisma.user.create({
    data: {
      name: "Synthetic admin",
      email: randomUUID() + "@example.invalid",
      passwordHash: "unused",
      role: "ADMIN",
    },
  });
  const expectBlocked = async (id: string, actor: string, code: string, label: string) => {
    await assert.rejects(
      refundManualSupplier(id, actor, "REF-" + label),
      (error: Error & { code?: string }) => {
        assert.equal(error.code, code, label);
        return true;
      },
    );
  };
  const refundedLine = async (orderId: string) =>
    prisma.orderItem.count({ where: { orderId, refundedAmount: { gt: 0 } } });

  // An online combined order stuck in NO_CHARGE (the pre-fix failure) must be refundable.
  // The adapter's pre-purchase rejection (here a price above the line cap) yields NO_CHARGE.
  const stuck = await combinedFixture("canboso", "own");
  price = "0.6";
  assert.equal((await processSupplierFulfillment(stuck.job.id, stuck.registry)).state, "NO_CHARGE");
  assert.equal(posts, 0);
  const listed = await manualSupplierJobs(stuck.order.id);
  assert.equal(listed.find((job) => job.id === stuck.job.id)?.refundable, true);
  await expectBlocked(stuck.job.id, stuck.user.id, "FORBIDDEN", "buyer-denied");
  assert.equal(
    (await refundManualSupplier(stuck.job.id, admin.id, "REF-STUCK-1")).state,
    "REFUNDED",
  );
  const line = await prisma.orderItem.findUniqueOrThrow({ where: { id: stuck.supplierItem.id } });
  assert(line.refundedAmount.eq(line.lineTotal));
  assert.equal(
    (
      await prisma.orderItem.findUniqueOrThrow({ where: { id: stuck.localItem.id } })
    ).refundedAmount.toString(),
    "0",
    "Only the supplier line is refunded",
  );
  await expectBlocked(stuck.job.id, admin.id, "SUPPLIER_REFUND_UNAVAILABLE", "replay");

  // A NO_CHARGE job whose wallet reservation is still held is not proven debit-free.
  const held = await fixture();
  await prisma.$transaction((tx) => reserveWallet(tx, held.job));
  await prisma.supplierFulfillment.update({
    where: { id: held.job.id },
    data: { state: "NO_CHARGE" },
  });
  assert.equal((await manualSupplierJobs(held.order.id))[0]?.refundable, false);
  await expectBlocked(held.job.id, admin.id, "SUPPLIER_DEBIT_UNRESOLVED", "held-wallet");
  assert.equal(await refundedLine(held.order.id), 0);
  await prisma.supplierWalletBudget.update({
    where: { supplier: "canboso" },
    data: { activeReference: null, remainingAmount: 2 },
  });

  // REVIEW raised before any purchase call (expired quote) is refundable.
  const expired = await fixture();
  await prisma.supplierFulfillment.update({
    where: { id: expired.job.id },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  assert.equal(
    (await processSupplierFulfillment(expired.job.id, expired.registry)).state,
    "REVIEW",
  );
  assert.equal(posts, 0);
  assert.equal(
    (await refundManualSupplier(expired.job.id, admin.id, "REF-PRECHECK")).state,
    "REFUNDED",
  );

  // REVIEW after a supplier debit, or legacy REVIEW without the pre-purchase marker, stays blocked.
  for (const data of [
    { state: "REVIEW", chargedCost: "0.5", supplierOrderId: "synthetic-debit" },
    { state: "REVIEW" },
  ]) {
    const debited = await fixture();
    await prisma.supplierFulfillment.update({ where: { id: debited.job.id }, data });
    await expectBlocked(
      debited.job.id,
      admin.id,
      "SUPPLIER_DEBIT_UNRESOLVED",
      "review-" + Object.keys(data).length,
    );
    assert.equal(await refundedLine(debited.order.id), 0);
  }
  console.log(
    "PASS: stuck online NO_CHARGE/pre-purchase REVIEW refunds; held wallet, debited and legacy REVIEW stay blocked",
  );
}

async function verifyMarkupMigration() {
  const sql = readFileSync(
    path.join(__dirname, "../prisma/migrations/20261206000100_supplier_markup_40/migration.sql"),
    "utf8",
  );
  const policy = (markupPercent: string) =>
    JSON.stringify({
      enabled: true,
      rateSource: "MANUAL",
      rates: { USD: "100000" },
      markupPercent,
      minimumProfitIrr: "0",
      fixedCostIrr: "0",
      ttlSeconds: 900,
      updatedAt: new Date().toISOString(),
    });
  for (const [before, after] of [
    ["30", "40"],
    ["35", "35"],
    ["40", "40"],
  ]) {
    await prisma.siteSetting.upsert({
      where: { key: "suppliers.pricing" },
      create: { key: "suppliers.pricing", value: policy(before) },
      update: { value: policy(before) },
    });
    await prisma.$executeRawUnsafe(sql);
    const saved = await prisma.siteSetting.findUniqueOrThrow({
      where: { key: "suppliers.pricing" },
    });
    assert.equal(JSON.parse(saved.value).markupPercent, after, "markup " + before);
    pricingSchema.parse(JSON.parse(saved.value));
  }
  console.log("PASS: markup migration raises only the old 30% default to 40%");
}

async function verifyPreferredSupplier() {
  const saved = {
    CANBOSO_API_KEY: process.env.CANBOSO_API_KEY,
    VENTEBOT_API_KEY: process.env.VENTEBOT_API_KEY,
  };
  // Keep the per-supplier test catalogs: no live sync during selection.
  delete process.env.CANBOSO_API_KEY;
  delete process.env.VENTEBOT_API_KEY;
  try {
    const costs: Record<string, string> = {};
    const catalogFor = async (supplier: "canboso" | "ventebot", cost: string) => {
      price = cost;
      const catalog = normalizeCatalog(supplier, rawCatalog(supplier));
      await prisma.siteSetting.upsert({
        where: { key: "suppliers.catalog." + supplier },
        create: { key: "suppliers.catalog." + supplier, value: JSON.stringify(catalog) },
        update: { value: JSON.stringify(catalog) },
      });
      costs[supplier] = cost;
      return catalog.offers[0];
    };
    const stub = (supplier: string): SupplierAdapter => ({
      capabilities: { priceCeiling: false, walletExposure: true, idempotency: true, lookup: true },
      quote: async (input) => ({
        quoteId: randomUUID(),
        externalId: input.externalId,
        quantity: 1,
        currency: "USD",
        cost: costs[supplier],
        expiresAt: new Date(Date.now() + 600000).toISOString(),
      }),
      purchase: async () => null,
      lookup: async () => null,
    });
    const registry = new Map([
      ["canboso", stub("canboso")],
      ["ventebot", stub("ventebot")],
    ]) as Parameters<typeof selectSupplierPurchase>[1];
    await fixture("canboso"); // pricing policy, gateway and budgets
    const cheap = await catalogFor("canboso", "0.5");
    const pricey = await catalogFor("ventebot", "1.4");
    const product = await prisma.product.create({
      data: {
        name: "Synthetic multi-source",
        slug: randomUUID(),
        type: "ACCOUNT",
        description: "Synthetic only",
        category: { create: { name: "Synthetic multi", slug: randomUUID() } },
        plans: {
          create: {
            label: "Multi month",
            price: 65000,
            source: "SUPPLIER",
            durationDays: 30,
            variant,
            supplierMappings: [cheap, pricey].map((offer) => ({
              supplier: offer.supplier,
              externalId: offer.externalId,
              fingerprint: offer.fingerprint,
              variantKey: variantKey(variant, 30),
              automaticVerified: true,
            })),
          },
        },
      },
      include: { plans: true },
    });
    const plan = { ...product.plans[0], productType: "ACCOUNT" as const };
    const pick = async () => {
      const selected = await selectSupplierPurchase(plan, registry);
      return { supplier: selected.offer.supplier, price: selected.price.toString() };
    };
    const baseline = await pick();
    assert.equal(baseline.supplier, "canboso", "Cheapest source by default");

    const admin = await prisma.user.create({
      data: {
        name: "Pref admin",
        email: randomUUID() + "@example.invalid",
        passwordHash: "x",
        role: "ADMIN",
      },
    });
    const buyer = await prisma.user.create({
      data: { name: "Pref buyer", email: randomUUID() + "@example.invalid", passwordHash: "x" },
    });
    const key = generateApiKey();
    await prisma.apiKey.create({
      data: { userId: admin.id, name: "fixture", prefix: key.prefix, keyHash: key.hash },
    });
    const app = createApp({ supplierAdapters: registry });
    const url = `/admin/suppliers/plans/${product.plans[0].id}/preferred`;
    const call = (method: "GET" | "POST", headers: Record<string, string>, payload?: unknown) =>
      inject(app, { method, url, headers, payload });
    const adminAuth = {
      authorization: "Bearer " + signAccessToken({ sub: admin.id, role: "ADMIN", sv: 0 }),
    };
    const choose = { supplier: "ventebot", externalId: pricey.externalId };
    assert.equal((await call("GET", {})).statusCode, 401);
    assert.equal(
      (
        await call(
          "POST",
          {
            authorization: "Bearer " + signAccessToken({ sub: buyer.id, role: "USER", sv: 0 }),
          },
          choose,
        )
      ).statusCode,
      403,
    );
    assert.equal((await call("POST", { "x-api-key": key.raw }, choose)).statusCode, 403);
    assert.equal((await call("POST", adminAuth, { ...choose, extra: 1 })).statusCode, 400);
    assert.equal(
      (await call("POST", adminAuth, { supplier: "ventebot", externalId: "999" })).statusCode,
      404,
    );
    const listed = await call("GET", adminAuth);
    assert.equal(listed.statusCode, 200);
    assert.match(String(listed.headers["cache-control"]), /no-store/);
    assert.equal(listed.json().sources.length, 2);
    assert.equal(
      listed.json().sources.find((s: { supplier: string }) => s.supplier === "ventebot").gap,
      "0.9",
    );
    const set = await call("POST", adminAuth, choose);
    assert.equal(set.statusCode, 200, set.body);
    assert.deepEqual(set.json().preferred, choose);
    assert.deepEqual(
      await pick(),
      { supplier: "ventebot", price: baseline.price },
      "Preferred source is bought within the gap at the cheapest price",
    );

    // Gap above 1 USD: the preference cannot be set and an old one falls back to cheapest.
    await catalogFor("ventebot", "1.6");
    assert.equal((await call("POST", adminAuth, choose)).statusCode, 409);
    assert.deepEqual(await pick(), baseline, "A preference beyond the gap falls back");
    await catalogFor("ventebot", "1.4");
    assert.equal((await pick()).supplier, "ventebot");
    const cleared = await call("POST", adminAuth, { clear: true });
    assert.equal(cleared.json().preferred, null);
    assert.deepEqual(await pick(), baseline);
    console.log(
      "PASS: admin-preferred supplier within 1 USD, cheapest price kept, fallback and access denial",
    );
  } finally {
    Object.assign(process.env, saved);
  }
}

async function verifyAutomaticLiveWallet() {
  const f = await fixture("canboso2");
  const registry = new Map([["canboso2", walletAdapter("canboso2", true)]] as const);
  await prisma.supplierWalletBudget.update({
    where: { supplier: "canboso2" },
    data: { remainingAmount: "0.16" },
  });
  wallet = "6.38";
  const attempts = await Promise.all([
    processSupplierFulfillment(f.job.id, registry),
    processSupplierFulfillment(f.job.id, registry),
  ]);
  assert(attempts.some((result) => result.state === "DELIVERED"));
  assert.equal(posts, 1, "live balance should fund exactly one purchase despite a lower stored allowance");
  assert.equal((await budget("canboso2")).remainingAmount.toString(), "0.16");
  assert.equal((await budget("canboso2")).activeReference, null);

  const low = await fixture("canboso2");
  const checkout = createSupplierCheckout(registry);
  const quote = await checkout.quote(low.user.id, low.product.plans[0].id);
  await prisma.supplierCheckoutQuote.update({
    where: { id: quote.id },
    data: { orderId: low.order.id },
  });
  wallet = "0.10";
  assert.equal((await processSupplierFulfillment(low.job.id, registry)).state, "AWAITING_FUNDS");
  assert.equal(posts, 0, "a genuinely underfunded wallet must not be charged");
  await prisma.supplierFulfillment.update({
    where: { id: low.job.id },
    data: { updatedAt: new Date(Date.now() - 120_000) },
  });
  wallet = "6.38";
  await checkout.sweep();
  assert.equal((await prisma.supplierFulfillment.findUniqueOrThrow({ where: { id: low.job.id } })).state, "DELIVERED");
  assert.equal(posts, 1, "a paid order should resume after the supplier wallet is funded");
}

async function main() {
  assert.equal(liveSupplierRegistry().size, 0);
  await verifyAutomaticLiveWallet();
  await verifyMarkupMigration();
  await verifyPreferredSupplier();
  await verifyCombinedOrderDelivery();
  await verifyStuckOnlineRefunds();
  for (const supplier of ["canboso", "ventebot"] as const) {
    const f = await fixture(supplier);
    mode = "drift";
    const outcomes = await Promise.all([
      processSupplierFulfillment(f.job.id, f.registry),
      processSupplierFulfillment(f.job.id, f.registry),
    ]);
    assert(outcomes.some((o) => o.state === "DELIVERED"));
    assert.equal(posts, 1);
    assert.equal(
      (await budget(supplier)).remainingAmount.toString(),
      "0.8",
      "Realized debit, including accepted drift, permanently reduces the budget",
    );
    assert.equal((await budget(supplier)).activeReference, null);
    const overCap = await prisma.siteSetting.findUnique({
      where: { key: "supplierAudit.overCap." + f.job.id },
    });
    assert(overCap, "A debit above the line cap must leave reconciliation evidence");
    assert.deepEqual(
      { charged: JSON.parse(overCap.value).charged, cap: JSON.parse(overCap.value).cap },
      { charged: "1.2", cap: "0.5" },
    );
    const stock = await prisma.inventoryItem.findFirstOrThrow({
      where: { orderItem: { orderId: f.order.id } },
    });
    assert(stock.deliveryInstructions?.includes("recovery@example.invalid"));
    const owner = await inject(createApp({ supplierAdapters: f.registry }), {
      method: "GET",
      url: "/orders/" + f.order.id,
      headers: {
        authorization: "Bearer " + signAccessToken({ sub: f.user.id, role: "USER", sv: 0 }),
      },
    });
    assert.equal(owner.statusCode, 200);
    assert(owner.body.includes("recovery@example.invalid"));
    assert.match(String(owner.headers["cache-control"]), /no-store/);
    const outsider = await prisma.user.create({
      data: {
        name: "Synthetic outsider",
        email: randomUUID() + "@example.invalid",
        passwordHash: "unused",
      },
    });
    const denied = await inject(createApp({ supplierAdapters: f.registry }), {
      method: "GET",
      url: "/orders/" + f.order.id,
      headers: {
        authorization: "Bearer " + signAccessToken({ sub: outsider.id, role: "USER", sv: 0 }),
      },
    });
    assert.equal(denied.statusCode, 404);
    assert(!denied.body.includes("recovery@example.invalid"));
    await processSupplierFulfillment(f.job.id, f.registry);
    assert.equal((await budget(supplier)).remainingAmount.toString(), "0.8");
  }
  for (const condition of ["topup", "disabled", "price", "currency"]) {
    const f = await fixture();
    if (condition === "topup") wallet = "2.01";
    if (condition === "disabled")
      await prisma.supplierWalletBudget.update({
        where: { supplier: "canboso" },
        data: { enabled: false },
      });
    if (condition === "price") price = "0.6";
    if (condition === "currency")
      await prisma.supplierWalletBudget.update({
        where: { supplier: "canboso" },
        data: { currency: "USDT" },
      });
    if (["disabled", "currency"].includes(condition))
      await assert.rejects(processSupplierFulfillment(f.job.id, f.registry));
    else {
      assert.equal((await processSupplierFulfillment(f.job.id, f.registry)).state, "NO_CHARGE");
      assert.equal((await budget()).remainingAmount.toString(), "2");
    }
    assert.equal(posts, 0);
  }
  for (const failure of ["timeout", "malformed", "wrong-id", "wrong-currency"]) {
    const f = await fixture();
    mode = failure;
    assert.equal((await processSupplierFulfillment(f.job.id, f.registry)).state, "UNCERTAIN");
    assert.equal((await budget()).remainingAmount.toString(), "0");
    assert.equal((await budget()).activeReference, f.job.reference);
    await reconcileSupplierFulfillment(f.job.id, f.registry);
    await processSupplierFulfillment(f.job.id, f.registry);
    assert.equal(posts, 1, "No second purchase after ambiguous debit");
  }
  const recovery = await fixture("ventebot");
  mode = "timeout";
  assert.equal(
    (await processSupplierFulfillment(recovery.job.id, recovery.registry)).state,
    "UNCERTAIN",
  );
  mode = "complete";
  assert.equal(
    (await reconcileSupplierFulfillment(recovery.job.id, recovery.registry)).state,
    "DELIVERED",
  );
  assert.equal(posts, 1);
  assert.equal((await budget("ventebot")).remainingAmount.toString(), "1.5");
  // Production 2026-12-06: ventebot delivered "email-------password"; the parser knew only
  // ":" and "|", so a charged, completed purchase stayed UNCERTAIN.
  const dashed = await fixture("ventebot");
  mode = "timeout";
  assert.equal(
    (await processSupplierFulfillment(dashed.job.id, dashed.registry)).state,
    "UNCERTAIN",
  );
  mode = "dashed";
  assert.equal(
    (await reconcileSupplierFulfillment(dashed.job.id, dashed.registry)).state,
    "DELIVERED",
  );
  assert.equal(posts, 1, "recovery reads the existing purchase instead of buying again");
  const dashedItem = await prisma.inventoryItem.findFirstOrThrow({
    where: { orderItem: { orderId: dashed.order.id } },
  });
  assert.equal(dashedItem.accountEmail, "dash-fixture@example.invalid");
  assert.equal(dashedItem.accountPassword, "Synth:pa$s-1");
  console.log("PASS: ventebot email-------password delivery recovers an UNCERTAIN purchase");
  const free = await fixture("ventebot");
  mode = "no-charge";
  await processSupplierFulfillment(free.job.id, free.registry);
  assert.equal((await reconcileSupplierFulfillment(free.job.id, free.registry)).state, "NO_CHARGE");
  assert.equal((await budget("ventebot")).remainingAmount.toString(), "2");

  const first = await fixture();
  const checkout = createSupplierCheckout(first.registry);
  const quote = await checkout.quote(first.user.id, first.product.plans[0].id);
  const secondQuote = await checkout.quote(first.user.id, first.product.plans[0].id);
  const a = await checkout.create(first.user.id, quote.id);
  assert.equal((await budget()).remainingAmount.toString(), "0");
  await assert.rejects(checkout.create(first.user.id, secondQuote.id));
  assert.equal(
    await prisma.order.count({
      where: { supplierCheckoutQuotes: { some: { id: secondQuote.id } } },
    }),
    0,
  );
  const pending = await prisma.supplierFulfillment.findFirstOrThrow({
    where: { orderId: a.order.id },
  });
  await prisma.supplierFulfillment.update({
    where: { id: pending.id },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  await checkout.sweep();
  assert.equal((await budget()).remainingAmount.toString(), "2");
  await checkout.sweep();
  assert.equal(
    (await budget()).remainingAmount.toString(),
    "2",
    "Expired unpaid reservation is returned once",
  );
  assert.equal(posts, 0);

  const busy = await fixture();
  await prisma.$transaction((tx) => reserveWallet(tx, busy.job));
  const copyOrder = await prisma.order.create({
    data: { userId: busy.user.id, totalAmount: 65000, currency: "IRR" },
  });
  const copy = await prisma.supplierFulfillment.create({
    data: {
      orderId: copyOrder.id,
      reference: "wallet-fixture-" + randomUUID(),
      supplier: "canboso",
      externalId: "sku-1",
      variantKey: busy.job.variantKey,
      fingerprint: busy.job.fingerprint,
      quoteId: randomUUID(),
      maximumCost: new Prisma.Decimal("0.5"),
      currency: "USD",
      expiresAt: new Date(Date.now() + 60000),
    },
  });
  await assert.rejects(prisma.$transaction((tx) => reserveWallet(tx, copy)));
  const actualQuote = await fixture("ventebot");
  await assert.rejects(
    actualQuote.registry.get("ventebot")!.quote({
      externalId: "101",
      quantity: 1,
      maximumCost: "0.5",
      currency: "USD",
      productType: "ACCOUNT",
      fingerprint: "changed-product-fingerprint",
    }),
    "A freshly changed product definition must not receive a firm checkout quote",
  );
  mode = "quote-drift";
  await assert.rejects(
    actualQuote.registry.get("ventebot")!.quote({
      externalId: "101",
      quantity: 1,
      maximumCost: "0.5",
      currency: "USD",
      productType: "ACCOUNT",
      fingerprint: actualQuote.job.fingerprint,
    }),
    "Vendor's actual quote must be checked, not just the catalog price",
  );
  assert.equal(posts, 0);
  const crashed = await fixture("canboso", "SENDING");
  await prisma.$transaction((tx) => reserveWallet(tx, crashed.job));
  await crashed.registry.get("canboso")!.purchase({
    reference: crashed.job.reference,
    externalId: crashed.job.externalId,
    quantity: 1,
    maximumCost: "0.5",
    quoteId: crashed.job.quoteId,
    currency: "USD",
  });
  const retained = await prisma.supplierFulfillment.findUniqueOrThrow({
    where: { id: crashed.job.id },
  });
  assert(
    retained.result,
    "Retain private supplier response before normalization/application so restart can recover delivery without another POST",
  );
  assert.equal(
    (await reconcileSupplierFulfillment(crashed.job.id, crashed.registry)).state,
    "DELIVERED",
  );
  assert.equal(posts, 1);
  const expiredPaid = await fixture();
  await prisma.$transaction((tx) => reserveWallet(tx, expiredPaid.job));
  await prisma.supplierFulfillment.update({
    where: { id: expiredPaid.job.id },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  assert.equal(
    (await processSupplierFulfillment(expiredPaid.job.id, expiredPaid.registry)).state,
    "REVIEW",
  );
  assert.equal(
    (await budget()).remainingAmount.toString(),
    "2",
    "Expired paid order must release its never-dispatched reservation",
  );
  assert.equal(posts, 0);
  const deposited = await fixture("canboso", "AWAITING_PAYMENT");
  const start = new Date(Date.now() - 180000),
    end = new Date(Date.now() - 60000);
  const invoiceKey = "IR" + "1".repeat(24) + ":65000";
  await prisma.$transaction((tx) => reserveWallet(tx, deposited.job));
  await prisma.order.update({
    where: { id: deposited.order.id },
    data: {
      createdAt: start,
      paidAt: null,
      paymentRefId: null,
      paymentStatus: "PENDING",
      paymentProvider: "CARD_TO_CARD",
      bluInvoiceKey: invoiceKey,
    },
  });
  await prisma.supplierFulfillment.update({
    where: { id: deposited.job.id },
    data: { expiresAt: end },
  });
  await prisma.bluBankObservation.create({
    data: {
      transactionDigest: randomUUID(),
      trackingDigest: randomUUID(),
      invoiceKey,
      occurredAt: new Date(start.getTime() + 30000),
    },
  });
  await createSupplierCheckout(deposited.registry).sweep();
  assert.equal(
    (await budget()).activeReference,
    deposited.job.reference,
    "An observed deposit before receipt upload must retain the payment reservation",
  );
  assert.equal(posts, 0);
  console.log(
    "PASS: real adapter fixtures, accepted price drift, denied top-up/revocation/currency, serialized wallet reservation, uncertain debit hold, read-only recovery, one settlement, unpaid expiry, private owner delivery and no real purchases",
  );
  const initialization = await resetsWelcomeAfterInitializationFailure().catch((error) => error);
  const latePayment = await preservesLateVerifiedSupplierPayment().catch((error) => error);
  const failures = [initialization, latePayment].filter((error) => error instanceof Error);
  if (failures.length)
    throw new AggregateError(failures, "Supplier online payment regressions failed");
  console.log(
    "PASS: failed initialization releases a welcome gift, and late supplier payments require review",
  );
  const single = await onlineWelcomeFixture();
  const weak = await prisma.discountCode.create({ data: { code: "SINGLE5", percent: 5 } });
  await prisma.user.update({ where: { id: single.user.id }, data: { resellerDiscountOverride: 10 } });
  gatewayMode = "unpaid";
  const singleOrder = await single.checkout.create(single.user.id, single.q.id, "online", {
    ...single.cart,
    code: weak.code,
    total: String(single.q.amount - Math.floor(single.q.amount / 100) * 10),
  });
  assert.equal((await prisma.discountCode.findUniqueOrThrow({ where: { id: weak.id } })).usedCount, 0);
  assert.equal(await prisma.discountRedemption.count({ where: { orderId: singleOrder.order.id } }), 0);
  console.log("PASS: single supplier quote preserves weaker code");
  await verifyManualBatmanWallet();
  await verifyCapcutCheckout();
}
main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    globalThis.fetch = originalFetch;
    await prisma.$disconnect();
  });
