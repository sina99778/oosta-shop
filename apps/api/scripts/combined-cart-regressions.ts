import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { inject } from "light-my-request";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import { signAccessToken } from "../src/lib/jwt";
import { prisma } from "../src/lib/prisma";
import { approveReceipt, getStats, rejectReceipt } from "../src/modules/admin/admin.service";
import { autoApproveBluReceipts } from "../src/modules/orders/blu-auto-approval";
import { normalizedReceipt } from "../src/modules/orders/blu-events";
import { releaseExpiredCart } from "../src/modules/orders/cart-state";
import { uploadReceipt } from "../src/modules/orders/orders.service";
import type { SupplierId } from "../src/modules/suppliers/catalog";
import { dispatchManualSupplier, type SupplierAdapter } from "../src/modules/suppliers/fulfillment";
import { refundManualSupplier } from "../src/modules/suppliers/manual-admin";
import { variantKey, variantSchema } from "../src/modules/suppliers/variant";

assert.equal(process.env.ISOLATED_REGRESSION_DB, "1");
assert(!env.TELEGRAM_BOT_TOKEN);

const variant = variantSchema.parse({
  plan: "Pro",
  access: "PERSONAL",
  fulfillment: "ACCOUNT",
  delivery: "AUTOMATIC",
  warranty: { kind: "NONE" },
  region: "GLOBAL",
  quota: "MONTHLY",
});
const signature = variantKey(variant, 30);
const slotVariant = variantSchema.parse({
  plan: "Pro",
  access: "SHARED",
  fulfillment: "INVITE",
  delivery: "MANUAL",
  warranty: { kind: "NONE" },
  region: "GLOBAL",
  quota: "MONTHLY",
});
const slotSignature = variantKey(slotVariant, 30);

function makeCatalog(supplier: SupplierId, externalId: string, cost: string, fingerprint: string) {
  return {
    supplier,
    fetchedAt: new Date().toISOString(),
    rejected: 0,
    offers: [
      {
        supplier,
        externalId,
        name: "Synthetic " + externalId,
        description: "Synthetic fixture",
        cost,
        currency: "USD" as const,
        stock: 10,
        onRequest: false,
        delivery: "AUTOMATIC" as const,
        warranty: { kind: "NONE" as const, days: 0 },
        flags: [],
        fingerprint,
      },
      ...(supplier === "canboso2"
        ? [
            {
              supplier,
              externalId: "canva-slot-sku",
              name: "Slot Canva Pro 1 Month",
              description: "Synthetic invite slot",
              cost,
              currency: "USD" as const,
              stock: 10,
              onRequest: false,
              delivery: "UNVERIFIED" as const,
              requiresCustomerEmail: true,
              warranty: { kind: "NONE" as const, days: 0 },
              flags: [],
              fingerprint: "c".repeat(64),
            },
          ]
        : []),
    ],
  };
}

async function seedPricingAndCatalogs(canvaCost = "8", framerCost = "5") {
  for (const c of [
    makeCatalog("canboso2", "canva-sku", canvaCost, "b".repeat(64)),
    makeCatalog("ventebot", "framer-sku", framerCost, "a".repeat(64)),
    makeCatalog("aitoolify", "ait-sku", "3", "d".repeat(64)),
  ]) {
    await prisma.siteSetting.upsert({
      where: { key: "suppliers.catalog." + c.supplier },
      create: { key: "suppliers.catalog." + c.supplier, value: JSON.stringify(c) },
      update: { value: JSON.stringify(c) },
    });
  }
  const pricing = {
    enabled: true,
    rateSource: "MANUAL",
    rates: { USD: "100000", USDT: "100000" },
    markupPercent: "30",
    minimumProfitIrr: "0",
    fixedCostIrr: "0",
    ttlSeconds: 900,
    updatedAt: new Date().toISOString(),
  };
  await prisma.siteSetting.upsert({
    where: { key: "suppliers.pricing" },
    create: { key: "suppliers.pricing", value: JSON.stringify(pricing) },
    update: { value: JSON.stringify(pricing) },
  });
}

async function main() {
  await prisma.discountCode.create({ data: { code: "COMBO10", percent: 10, maxUses: 1 } });
  env.BLU_STOCK_CHECKOUT_ENABLED = false;
  env.BLU_AUTO_APPROVE_ENABLED = false;
  env.SUPPLIER_MANUAL_APPROVAL = true;

  for (const [name, value] of Object.entries({
    cardEnabled: "true",
    cardNumber: "6219861000000001",
    cardHolder: "Oosta Synthetic",
    cardBank: "Blu",
  })) {
    const key = "pay." + name;
    await prisma.siteSetting.upsert({ where: { key }, update: { value }, create: { key, value } });
  }

  let canvaCost = "8";
  const framerCost = "5";
  await seedPricingAndCatalogs(canvaCost, framerCost);

  for (const supplier of ["canboso2", "ventebot"] as const) {
    await prisma.supplierWalletBudget.upsert({
      where: { supplier },
      create: {
        supplier,
        currency: "USD",
        authorizedAmount: "100",
        remainingAmount: "100",
        enabled: true,
      },
      update: {
        currency: "USD",
        authorizedAmount: "100",
        remainingAmount: "100",
        enabled: true,
        activeReference: null,
      },
    });
  }

  let canvaBuys = 0;
  let lastInviteEmail: string | undefined;
  let framerBuys = 0;
  let framerMode: "complete" | "no_charge" = "no_charge";
  const registry = new Map<SupplierId, SupplierAdapter>([
    [
      "canboso2",
      {
        capabilities: { priceCeiling: true, idempotency: true, lookup: true, emailInvite: true },
        quote: async (input) => ({
          quoteId: randomUUID(),
          externalId: input.externalId,
          quantity: 1,
          currency: "USD",
          cost: canvaCost,
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
        }),
        purchase: async (input) => {
          canvaBuys++;
          if (input.customerEmail) lastInviteEmail = input.customerEmail;
          return {
            state: "COMPLETE",
            reference: input.reference,
            externalId: input.externalId,
            quantity: 1,
            currency: "USD",
            amount: canvaCost,
            supplierOrderId: "canva-vendor-" + input.reference,
            credential: {
              type: "ACCOUNT",
              accountEmail: input.customerEmail ?? "canva-delivered@example.invalid",
              accountPassword: input.customerEmail ? "" : "Synthetic-canva-pass",
              ...(input.customerEmail ? { deliveryInstructions: "Invite sent automatically" } : {}),
            },
          };
        },
        lookup: async (input) => ({
          state: "COMPLETE",
          reference: input.reference,
          externalId: input.externalId,
          quantity: 1,
          currency: "USD",
          amount: canvaCost,
          supplierOrderId: "canva-vendor-" + input.reference,
          credential: {
            type: "ACCOUNT",
            accountEmail: "canva-delivered@example.invalid",
            accountPassword: "Synthetic-canva-pass",
          },
        }),
      },
    ],
    [
      "ventebot",
      {
        capabilities: { priceCeiling: true, walletExposure: true, idempotency: true, lookup: true },
        walletBalance: async () => ({ currency: "USD", amount: "50" }),
        quote: async (input) => ({
          quoteId: randomUUID(),
          externalId: input.externalId,
          quantity: 1,
          currency: "USD",
          cost: framerCost,
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
        }),
        purchase: async (input) => {
          framerBuys++;
          if (framerMode === "no_charge") {
            return { state: "NO_CHARGE", reference: input.reference, externalId: input.externalId };
          }
          return {
            state: "COMPLETE",
            reference: input.reference,
            externalId: input.externalId,
            quantity: 1,
            currency: "USD",
            amount: framerCost,
            supplierOrderId: "framer-vendor-" + input.reference,
            credential: {
              type: "ACCOUNT",
              accountEmail: "framer-delivered@example.invalid",
              accountPassword: "Synthetic-framer-pass",
            },
          };
        },
        lookup: async (input) =>
          framerMode === "no_charge"
            ? { state: "NO_CHARGE", reference: input.reference, externalId: input.externalId }
            : {
                state: "COMPLETE",
                reference: input.reference,
                externalId: input.externalId,
                quantity: 1,
                currency: "USD",
                amount: framerCost,
                supplierOrderId: "framer-vendor-" + input.reference,
                credential: {
                  type: "ACCOUNT",
                  accountEmail: "framer-delivered@example.invalid",
                  accountPassword: "Synthetic-framer-pass",
                },
              },
      },
    ],
  ]);

  const app = createApp({ supplierAdapters: registry });
  const [buyer, other, admin] = await Promise.all([
    prisma.user.create({
      data: {
        name: "Combined Buyer",
        email: "combined-buyer@example.invalid",
        passwordHash: "unused",
        role: "USER",
      },
    }),
    prisma.user.create({
      data: {
        name: "Other User",
        email: "combined-other@example.invalid",
        passwordHash: "unused",
        role: "USER",
      },
    }),
    prisma.user.create({
      data: {
        name: "Combined Admin",
        email: "combined-admin@example.invalid",
        passwordHash: "unused",
        role: "ADMIN",
      },
    }),
  ]);

  const category = await prisma.category.create({
    data: { name: "Combined Cat", slug: "combined-cat-" + randomUUID() },
  });

  const canvaProduct = await prisma.product.create({
    data: {
      name: "Canva Pro",
      slug: "canva-" + randomUUID(),
      type: "ACCOUNT",
      description: "Canva fixture",
      categoryId: category.id,
      plans: {
        create: {
          label: "1 Month",
          durationDays: 30,
          price: 1000000,
          currency: "IRR",
          source: "SUPPLIER",
          variant,
          supplierMappings: [
            { supplier: "canboso2", externalId: "canva-sku", fingerprint: "b".repeat(64), variantKey: signature },
          ],
        },
      },
    },
    include: { plans: true },
  });

  const framerProduct = await prisma.product.create({
    data: {
      name: "Framer Pro",
      slug: "framer-" + randomUUID(),
      type: "ACCOUNT",
      description: "Framer fixture",
      categoryId: category.id,
      plans: {
        create: {
          label: "1 Month",
          durationDays: 30,
          price: 700000,
          currency: "IRR",
          source: "SUPPLIER",
          variant,
          supplierMappings: [
            { supplier: "ventebot", externalId: "framer-sku", fingerprint: "a".repeat(64), variantKey: signature },
          ],
        },
      },
    },
    include: { plans: true },
  });

  const inquiryPlan = await prisma.productPlan.create({
    data: {
      productId: framerProduct.id,
      label: "Support-only",
      durationDays: 30,
      price: 500000,
      currency: "IRR",
      source: "SUPPLIER",
      supplierInquiryOnly: true,
      variant,
    },
  });

  const internalProduct = await prisma.product.create({
    data: {
      name: "ChatGPT Internal",
      slug: "chatgpt-int-" + randomUUID(),
      type: "LICENSE",
      description: "Internal IRT fixture",
      categoryId: category.id,
      plans: {
        create: {
          label: "1 Month",
          durationDays: 30,
          price: 100000,
          currency: "IRT",
          source: "INTERNAL",
        },
      },
    },
    include: { plans: true },
  });

  const internalUnit = await prisma.inventoryItem.create({
    data: {
      productId: internalProduct.id,
      planId: internalProduct.plans[0].id,
      type: "LICENSE",
      licenseKey: "INT-KEY-COMBINED-1",
    },
  });

  const call = (
    method: "GET" | "POST" | "DELETE",
    url: string,
    payload?: unknown,
    who: { id: string; role: "USER" | "ADMIN"; sessionVersion: number } = buyer,
  ) =>
    inject(app, {
      method,
      url,
      payload,
      headers: {
        authorization:
          "Bearer " + signAccessToken({ sub: who.id, role: who.role, sv: who.sessionVersion }),
        "user-agent": "SyntheticBrowser",
      },
    });

  const guidePath = "/admin/suppliers/delivery-guides";
  assert.equal((await call("GET",guidePath)).statusCode,403);
  const review = await call("GET",guidePath,undefined,admin);
  assert.equal(review.statusCode,200);
  const entry = review.json().items.find((r:{source:string})=>r.source==="Synthetic fixture");
  assert.ok(entry?.digest);
  const draft = {digest:entry.digest,revision:null,guide:"برای ورود مشخصات را بررسی کنید."};
  assert.equal((await call("POST",guidePath,draft)).statusCode,403);
  assert.equal((await call("POST",guidePath,{...draft,guide:"<script>"},admin)).statusCode,400);
  assert.equal((await call("POST",guidePath,draft,admin)).statusCode,200);
  assert.equal((await call("POST",guidePath,draft,admin)).statusCode,409);
  assert.equal((await call("GET",guidePath,undefined,admin)).json().items.find((r:{digest:string})=>r.digest===entry.digest).guide,draft.guide);
  const baselineStats = await getStats();
  // 1) Two supplier items (Canva + Framer) -> 1 invoice with discount -> 1 receipt -> partial fulfillment + partial refund
  const inquiryAttempt = await call("POST", "/cart/items", { planId: inquiryPlan.id });
  assert.equal(inquiryAttempt.statusCode, 409);
  assert.equal(inquiryAttempt.json().error.code, "SUPPLIER_INQUIRY_ONLY");

  const canvaLine = (await call("POST", "/cart/items", { planId: canvaProduct.plans[0].id })).json<{
    id: string;
  }>();
  const framerLine = (await call("POST", "/cart/items", { planId: framerProduct.plans[0].id })).json<{
    id: string;
  }>();

  const supplierReviewRes = await call("POST", `/cart/items/${canvaLine.id}/review`, {
    extraIds: [framerLine.id],
    code: "COMBO10",
  });
  assert.equal(supplierReviewRes.statusCode, 200, supplierReviewRes.body);
  const supplierInvoice = supplierReviewRes.json().invoice;
  assert.equal(supplierInvoice.currency, "IRR");
  assert.equal(supplierInvoice.items.length, 2);
  assert.equal(supplierInvoice.methods.online, false);
  assert.equal(supplierInvoice.methods.cardToCard, true);
  assert.ok(supplierInvoice.quoteIds[canvaLine.id]);
  assert.ok(supplierInvoice.quoteIds[framerLine.id]);
  assert.equal(
    Number(supplierInvoice.items[0].netAmount) + Number(supplierInvoice.items[1].netAmount),
    Number(supplierInvoice.total),
  );

  // Combined cart must reject online method
  const onlineRejected = await call("POST", `/cart/items/${canvaLine.id}/pay`, {
    method: "online",
    extraIds: [framerLine.id],
    subtotal: supplierInvoice.subtotal,
    total: supplierInvoice.total,
    code: "COMBO10",
    revision: supplierInvoice.revision,
    quoteIds: supplierInvoice.quoteIds,
  });
  assert.equal(onlineRejected.statusCode, 409);
  assert.equal(onlineRejected.json().error.code, "METHOD_UNAVAILABLE");

  // Price change before /pay must block with CART_CHANGED
  canvaCost = "9";
  await seedPricingAndCatalogs(canvaCost, framerCost);
  const stalePricePay = await call("POST", `/cart/items/${canvaLine.id}/pay`, {
    method: "card_to_card",
    extraIds: [framerLine.id],
    subtotal: supplierInvoice.subtotal,
    total: supplierInvoice.total,
    code: "COMBO10",
    revision: supplierInvoice.revision,
    quoteIds: supplierInvoice.quoteIds,
  });
  assert.equal(stalePricePay.statusCode, 409);
  assert.equal(stalePricePay.json().error.code, "CART_CHANGED");
  canvaCost = "8";
  await seedPricingAndCatalogs(canvaCost, framerCost);

  // Expired quote before /pay must block with SUPPLIER_QUOTE_EXPIRED
  await prisma.supplierCheckoutQuote.update({
    where: { id: supplierInvoice.quoteIds[framerLine.id] },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  const expiredPay = await call("POST", `/cart/items/${canvaLine.id}/pay`, {
    method: "card_to_card",
    extraIds: [framerLine.id],
    subtotal: supplierInvoice.subtotal,
    total: supplierInvoice.total,
    code: "COMBO10",
    revision: supplierInvoice.revision,
    quoteIds: supplierInvoice.quoteIds,
  });
  assert.equal(expiredPay.statusCode, 409);
  assert.equal(expiredPay.json().error.code, "SUPPLIER_QUOTE_EXPIRED");

  // Fresh invoice and concurrent pay -> single order
  const freshSupplierInvoice = (
    await call("POST", `/cart/items/${canvaLine.id}/review`, {
      extraIds: [framerLine.id],
      code: "COMBO10",
    })
  ).json().invoice;
  const payPayload = {
    method: "card_to_card",
    extraIds: [framerLine.id],
    subtotal: freshSupplierInvoice.subtotal,
    total: freshSupplierInvoice.total,
    code: "COMBO10",
    revision: freshSupplierInvoice.revision,
    quoteIds: freshSupplierInvoice.quoteIds,
  };
  const concurrentPays = await Promise.all([
    call("POST", `/cart/items/${canvaLine.id}/pay`, payPayload),
    call("POST", `/cart/items/${canvaLine.id}/pay`, payPayload),
  ]);
  assert.equal(concurrentPays[0].statusCode, 201, concurrentPays[0].body);
  assert.equal(concurrentPays[1].statusCode, 201, concurrentPays[1].body);
  const comboOrderId = concurrentPays[0].json().order.id as string;
  assert.equal(concurrentPays[1].json().order.id, comboOrderId);
  assert.equal(await prisma.discountRedemption.count({ where: { orderId: comboOrderId } }), 1);
  assert.equal((await prisma.discountCode.findUniqueOrThrow({ where: { code: "COMBO10" } })).usedCount, 1);

  const comboOrder = await prisma.order.findUniqueOrThrow({
    where: { id: comboOrderId },
    include: {
      items: { include: { supplierFulfillment: true, supplierCheckoutQuote: true } },
      supplierFulfillments: true,
    },
  });
  assert.equal(comboOrder.items.length, 2);
  assert.ok(supplierInvoice.items.every((item: {sellerTerms?:unknown}) => item.sellerTerms));
  for (const item of comboOrder.items) {
    assert.deepEqual(item.planSnapshot, item.supplierCheckoutQuote?.snapshot);
  }
  assert.equal(comboOrder.supplierFulfillments.length, 2);
  assert.ok(comboOrder.items.every((item) => item.supplierFulfillment?.orderItemId === item.id));
  assert.ok(
    comboOrder.items[0].lineTotal.add(comboOrder.items[1].lineTotal).eq(comboOrder.totalAmount),
  );

  const ref = "/orders?reference="+comboOrderId.slice(-8);
  assert.equal((await call("GET",ref)).json().orders[0].id, comboOrderId);
  assert.equal((await call("GET",ref,undefined,other)).json().orders.length,0);
  assert.equal((await call("GET","/orders?reference=invalid")).statusCode,400);
  // Authorization checks on order & receipt
  assert.equal((await call("GET", `/orders/${comboOrderId}`, undefined, other)).statusCode, 404);
  const proof = { mimetype: "image/png", buffer: Buffer.from("synthetic-receipt") };
  await assert.rejects(uploadReceipt(other.id, comboOrderId, proof, "77001122"), {
    code: "NOT_FOUND",
  });
  const receipt = await uploadReceipt(buyer.id, comboOrderId, proof, "77001122");

  // Non-admin approval must fail with 403
  assert.equal(
    (await call("POST", `/admin/receipts/${receipt.receiptId}/approve`, {}, buyer)).statusCode,
    403,
  );

  // Concurrent receipt approvals -> exactly one succeeds
  const approveResults = await Promise.all([
    call("POST", `/admin/receipts/${receipt.receiptId}/approve`, {}, admin),
    call("POST", `/admin/receipts/${receipt.receiptId}/approve`, {}, admin),
  ]);
  assert.deepEqual(
    approveResults.map((r) => r.statusCode).sort(),
    [200, 409],
  );
  assert.equal(canvaBuys, 0);
  assert.equal(framerBuys, 0);

  const canvaJob = comboOrder.items.find((i) => i.planId === canvaProduct.plans[0].id)!
    .supplierFulfillment!;
  const framerJob = comboOrder.items.find((i) => i.planId === framerProduct.plans[0].id)!
    .supplierFulfillment!;

  // Dispatch Canva (succeeds) and Framer (NO_CHARGE -> returns to AWAITING_FUNDS, then partial refund)
  await dispatchManualSupplier(canvaJob.id, admin.id, registry);
  assert.equal(canvaBuys, 1);

  const midOrder = await call("GET", `/orders/${comboOrderId}`);
  assert.equal(midOrder.statusCode, 200);
  assert.equal(midOrder.json().order.paymentStatus, "PAID_PENDING_FULFILLMENT");
  const midCanva = midOrder
    .json()
    .order.items.find((i: { product: { name: string } }) => i.product.name === "Canva Pro");
  const midFramer = midOrder
    .json()
    .order.items.find((i: { product: { name: string } }) => i.product.name === "Framer Pro");
  assert.equal(midCanva.deliveryStatus, "DELIVERED");
  assert.equal(midCanva.credentials.length, 1);
  assert.equal(midCanva.credentials[0].accountEmail, "canva-delivered@example.invalid");
  assert.equal(midFramer.deliveryStatus, "PENDING_FULFILLMENT");
  assert.equal(midFramer.credentials.length, 0);

  await dispatchManualSupplier(framerJob.id, admin.id, registry);
  assert.equal(framerBuys, 1);
  const framerAfterNoCharge = await prisma.supplierFulfillment.findUniqueOrThrow({
    where: { id: framerJob.id },
  });
  assert.equal(framerAfterNoCharge.state, "AWAITING_FUNDS");
  assert.equal(framerAfterNoCharge.walletExposure, null);

  await refundManualSupplier(framerJob.id, admin.id, "REF-FRAMER-1");

  const finalCombo = await prisma.order.findUniqueOrThrow({
    where: { id: comboOrderId },
    include: { items: { include: { supplierFulfillment: true } } },
  });
  assert.equal(finalCombo.paymentStatus, "PAID");
  const canvaFinal = finalCombo.items.find((i) => i.planId === canvaProduct.plans[0].id)!;
  const framerFinal = finalCombo.items.find((i) => i.planId === framerProduct.plans[0].id)!;
  assert.ok(canvaFinal.refundedAmount.eq(0));
  assert.equal(framerFinal.refundedAmount.eq(framerFinal.lineTotal), true);
  assert.equal(framerFinal.supplierFulfillment?.state, "REFUNDED");

  // Revenue report must reflect only delivered share (Canva), excluding refunded share (Framer)
  const statsAfterCombo = await getStats();
  assert.equal(statsAfterCombo.revenueTotal - baselineStats.revenueTotal, Number(canvaFinal.lineTotal));
  assert.equal(statsAfterCombo.revenue30 - baselineStats.revenue30, Number(canvaFinal.lineTotal));

  // Notifications and EmailOutbox recorded once per item event
  assert.equal(
    await prisma.userNotification.count({
      where: { userId: buyer.id, key: `ORDER_DELIVERED:${canvaJob.id}` },
    }),
    1,
  );
  assert.equal(
    await prisma.userNotification.count({
      where: { userId: buyer.id, key: `ORDER_REFUNDED:${framerJob.id}` },
    }),
    1,
  );
  assert.equal(
    await prisma.emailOutbox.count({ where: { orderId: comboOrderId } }),
    2,
  );

  // 2) Mixed cart (internal IRT + supplier IRR) -> rejection releases stock, out-of-stock blocks, expiry releases stock, full delivery & partial refund
  const intLine = (await call("POST", "/cart/items", { planId: internalProduct.plans[0].id })).json<{
    id: string;
  }>();
  const canvaLine2 = (await call("POST", "/cart/items", { planId: canvaProduct.plans[0].id })).json<{
    id: string;
  }>();

  const exhausted = await call("POST", `/cart/items/${intLine.id}/review`, {
    code: "COMBO10",
    extraIds: [canvaLine2.id],
  });
  assert.equal(exhausted.statusCode, 400, exhausted.body);
  assert.equal(exhausted.json().error.code, "DISCOUNT_CODE_EXHAUSTED");
  const mixedReview = await call("POST", `/cart/items/${intLine.id}/review`, {
    extraIds: [canvaLine2.id],
  });
  assert.equal(mixedReview.statusCode, 200, mixedReview.body);
  const mixedInvoice = mixedReview.json().invoice;
  assert.equal(mixedInvoice.currency, "IRR");
  assert.equal(mixedInvoice.items[0].amount, "1000000"); // 100,000 IRT * 10 = 1,000,000 IRR
  assert.equal(mixedInvoice.methods.online, false);

  // Receipt rejection releases reserved internal unit and preserves receipt history
  const rejectOrderRes = await call("POST", `/cart/items/${intLine.id}/pay`, {
    method: "card_to_card",
    extraIds: [canvaLine2.id],
    subtotal: mixedInvoice.subtotal,
    total: mixedInvoice.total,
    revision: mixedInvoice.revision,
    quoteIds: mixedInvoice.quoteIds,
  });
  assert.equal(rejectOrderRes.statusCode, 201, rejectOrderRes.body);
  const rejectOrderId = rejectOrderRes.json().order.id as string;
  assert.equal(
    (await prisma.inventoryItem.findUniqueOrThrow({ where: { id: internalUnit.id } })).status,
    "RESERVED",
  );
  const rejReceipt = await uploadReceipt(buyer.id, rejectOrderId, proof, "88001122");
  await rejectReceipt(rejReceipt.receiptId, { note: "synthetic mismatch" }, admin.id);
  assert.equal(
    (await prisma.inventoryItem.findUniqueOrThrow({ where: { id: internalUnit.id } })).status,
    "AVAILABLE",
  );
  assert.equal(
    (await prisma.receipt.findUniqueOrThrow({ where: { id: rejReceipt.receiptId } })).status,
    "REJECTED",
  );
  await releaseExpiredCart();
  assert.equal(
    await prisma.receipt.count({ where: { orderId: rejectOrderId } }),
    1,
    "Receipt history must be preserved after rejection/expiration",
  );

  // Out-of-stock before /pay blocks with OUT_OF_STOCK
  const freshMixed = (
    await call("POST", `/cart/items/${intLine.id}/review`, { extraIds: [canvaLine2.id] })
  ).json().invoice;
  await prisma.inventoryItem.update({
    where: { id: internalUnit.id },
    data: { status: "SOLD" },
  });
  const oosPay = await call("POST", `/cart/items/${intLine.id}/pay`, {
    method: "card_to_card",
    extraIds: [canvaLine2.id],
    subtotal: freshMixed.subtotal,
    total: freshMixed.total,
    revision: freshMixed.revision,
    quoteIds: freshMixed.quoteIds,
  });
  assert.equal(oosPay.statusCode, 409);
  assert.equal(oosPay.json().error.code, "OUT_OF_STOCK");
  await prisma.inventoryItem.update({
    where: { id: internalUnit.id },
    data: { status: "AVAILABLE" },
  });

  // Expiry releases reservation and marks supplier job NO_CHARGE
  const expReview = (
    await call("POST", `/cart/items/${intLine.id}/review`, { extraIds: [canvaLine2.id] })
  ).json().invoice;
  const expPay = await call("POST", `/cart/items/${intLine.id}/pay`, {
    method: "card_to_card",
    extraIds: [canvaLine2.id],
    subtotal: expReview.subtotal,
    total: expReview.total,
    revision: expReview.revision,
    quoteIds: expReview.quoteIds,
  });
  assert.equal(expPay.statusCode, 201, expPay.body);
  const expOrderId = expPay.json().order.id as string;
  const expOrder = await prisma.order.findUniqueOrThrow({ where: { id: expOrderId } });
  await prisma.order.update({
    where: { id: expOrderId },
    data: {
      paymentMetadata: {
        ...(expOrder.paymentMetadata as Prisma.JsonObject),
        cartExpiresAt: new Date(Date.now() - 1000).toISOString(),
        expiresAt: new Date(Date.now() - 1000).toISOString(),
      },
    },
  });
  await releaseExpiredCart();
  assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: expOrderId } })).paymentStatus, "EXPIRED");
  assert.equal(
    (await prisma.inventoryItem.findUniqueOrThrow({ where: { id: internalUnit.id } })).status,
    "AVAILABLE",
  );
  assert.equal(
    (await prisma.supplierFulfillment.findFirstOrThrow({ where: { orderId: expOrderId } })).state,
    "NO_CHARGE",
  );

  // Full mixed-cart approval immediately delivers internal item while supplier waits
  await prisma.inventoryItem.create({
    data: {
      productId: internalProduct.id,
      planId: internalProduct.plans[0].id,
      type: "LICENSE",
      licenseKey: "INT-KEY-COMBINED-2",
    },
  });
  const increased = await call("POST", "/cart/items", {
    planId: internalProduct.plans[0].id,
    setQuantity: true,
    quantity: 2,
  });
  assert.equal(increased.json().quantity, 2, increased.body);
  const tie = await prisma.discountCode.create({ data: { code: "MIXTIE", percent: 10 } });
  await prisma.user.update({ where: { id: buyer.id }, data: { resellerDiscountOverride: 10 } });
  const finalMixedInv = (
    await call("POST", `/cart/items/${intLine.id}/review`, { extraIds: [canvaLine2.id], code: tie.code })
  ).json().invoice;
  assert.equal(finalMixedInv.codeApplied, false);
  const finalMixedPay = await call("POST", `/cart/items/${intLine.id}/pay`, {
    method: "card_to_card",
    extraIds: [canvaLine2.id],
    code: tie.code,
    subtotal: finalMixedInv.subtotal,
    total: finalMixedInv.total,
    revision: finalMixedInv.revision,
    quoteIds: finalMixedInv.quoteIds,
  });
  assert.equal(finalMixedPay.statusCode, 201, finalMixedPay.body);
  const mixedOrderId = finalMixedPay.json().order.id as string;
  assert.equal((await prisma.discountCode.findUniqueOrThrow({ where: { id: tie.id } })).usedCount, 0);
  assert.equal(await prisma.discountRedemption.count({ where: { orderId: mixedOrderId } }), 0);
  await prisma.user.update({ where: { id: buyer.id }, data: { resellerDiscountOverride: null } });
  const mixedReceipt = await uploadReceipt(buyer.id, mixedOrderId, proof, "99001122");
  await approveReceipt(mixedReceipt.receiptId, {}, false, admin.id);

  const mixedDetail = await call("GET", `/orders/${mixedOrderId}`);
  const intDetailItem = mixedDetail
    .json()
    .order.items.find((i: { product: { name: string } }) => i.product.name === "ChatGPT Internal");
  assert.equal(intDetailItem.deliveryStatus, "DELIVERED");
  assert.equal(intDetailItem.quantity, 2);
  assert.deepEqual(
    intDetailItem.credentials.map((item: { licenseKey: string }) => item.licenseKey).sort(),
    ["INT-KEY-COMBINED-1", "INT-KEY-COMBINED-2"],
  );
  assert.equal(
    await prisma.emailOutbox.count({ where: { orderId: mixedOrderId, kind: `ORDER_DELIVERED:${mixedOrderId}:internal` } }),
    1,
  );

  const mixedCanvaJob = await prisma.supplierFulfillment.findFirstOrThrow({
    where: { orderId: mixedOrderId },
  });
  await dispatchManualSupplier(mixedCanvaJob.id, admin.id, registry);
  assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: mixedOrderId } })).paymentStatus, "PAID");

  // 3) Blu auto-approval combined cart (internal + 2 supplier items sharing same supplier wallet)
  const { publicKey } = generateKeyPairSync("ed25519");
  env.BLU_EVENT_PUBLIC_KEY = publicKey
    .export({ type: "spki", format: "der" })
    .toString("base64");
  env.BLU_TRACKING_HMAC_KEY = Buffer.alloc(32, 7).toString("base64");
  env.BLU_INVOICE_IBAN = "IR111111111111111111111111";
  env.BLU_INVOICE_CARD_NUMBER = "6219861000000001";
  env.BLU_AUTO_APPROVE_ENABLED = true;
  env.BLU_STOCK_CHECKOUT_ENABLED = true;
  env.SUPPLIER_MANUAL_APPROVAL = false;
  framerMode = "complete";

  await prisma.inventoryItem.create({
    data: {
      productId: internalProduct.id,
      planId: internalProduct.plans[0].id,
      type: "LICENSE",
      licenseKey: "INT-KEY-BLU-2",
    },
  });
  const canva2Plan = await prisma.productPlan.create({
    data: {
      productId: canvaProduct.id,
      label: "Team",
      durationDays: 30,
      price: 700000,
      currency: "IRR",
      source: "SUPPLIER",
      variant,
      supplierMappings: [
        { supplier: "ventebot", externalId: "framer-sku", fingerprint: "a".repeat(64), variantKey: signature },
      ],
    },
  });
  await prisma.supplierWalletBudget.update({
    where: { supplier: "ventebot" },
    data: { authorizedAmount: "20", remainingAmount: "20", activeReference: null },
  });
  const bluApp = createApp({ supplierAdapters: registry });
  const bluInt = (
    await inject(bluApp, {
      method: "POST",
      url: "/cart/items",
      payload: { planId: internalProduct.plans[0].id },
      headers: {
        authorization: "Bearer " + signAccessToken({ sub: buyer.id, role: "USER", sv: buyer.sessionVersion }),
      },
    })
  ).json<{ id: string }>();
  const bluSup1 = (
    await inject(bluApp, {
      method: "POST",
      url: "/cart/items",
      payload: { planId: framerProduct.plans[0].id },
      headers: {
        authorization: "Bearer " + signAccessToken({ sub: buyer.id, role: "USER", sv: buyer.sessionVersion }),
      },
    })
  ).json<{ id: string }>();
  const bluSup2 = (
    await inject(bluApp, {
      method: "POST",
      url: "/cart/items",
      payload: { planId: canva2Plan.id },
      headers: {
        authorization: "Bearer " + signAccessToken({ sub: buyer.id, role: "USER", sv: buyer.sessionVersion }),
      },
    })
  ).json<{ id: string }>();

  const bluReview = (
    await inject(bluApp, {
      method: "POST",
      url: `/cart/items/${bluInt.id}/review`,
      payload: { extraIds: [bluSup1.id, bluSup2.id] },
      headers: {
        authorization: "Bearer " + signAccessToken({ sub: buyer.id, role: "USER", sv: buyer.sessionVersion }),
      },
    })
  ).json().invoice;
  const bluPay = await inject(bluApp, {
    method: "POST",
    url: `/cart/items/${bluInt.id}/pay`,
    payload: {
      method: "card_to_card",
      extraIds: [bluSup1.id, bluSup2.id],
      subtotal: bluReview.subtotal,
      total: bluReview.total,
      revision: bluReview.revision,
      quoteIds: bluReview.quoteIds,
    },
    headers: {
      authorization: "Bearer " + signAccessToken({ sub: buyer.id, role: "USER", sv: buyer.sessionVersion }),
    },
  });
  assert.equal(bluPay.statusCode, 201, bluPay.body);
  const bluOrderId = bluPay.json().order.id as string;
  const bluOrder = await prisma.order.findUniqueOrThrow({ where: { id: bluOrderId } });
  const tracking = "55443322";
  await uploadReceipt(buyer.id, bluOrderId, proof, tracking);
  const trackingDigest = normalizedReceipt(
    tracking,
    Buffer.from(env.BLU_TRACKING_HMAC_KEY, "base64"),
    "TRACKING",
  )!;
  await prisma.bluBankObservation.create({
    data: {
      transactionDigest: createHash("sha256").update("blu-" + bluOrderId).digest("hex"),
      invoiceKey: bluOrder.bluInvoiceKey!,
      trackingDigest,
      occurredAt: new Date(),
      matchedOrderId: bluOrderId,
    },
  });
  assert.equal(await autoApproveBluReceipts(bluOrderId), 1);
  assert.equal(await autoApproveBluReceipts(bluOrderId), 0);
  await bluApp.locals.supplierCheckout.sweep();
  assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: bluOrderId } })).paymentStatus, "PAID");
  assert.equal(
    (await prisma.supplierWalletBudget.findUniqueOrThrow({ where: { supplier: "ventebot" } }))
      .remainingAmount.toString(),
    "10",
  );

  // 4) Full refund of a multi-item order sets paymentStatus -> REFUNDED and contributes 0 revenue
  env.SUPPLIER_MANUAL_APPROVAL = true;
  env.BLU_AUTO_APPROVE_ENABLED = false;
  env.BLU_STOCK_CHECKOUT_ENABLED = false;
  const beforeAllRefundStats = await getStats();
  const c1 = (await call("POST", "/cart/items", { planId: canvaProduct.plans[0].id })).json<{ id: string }>();
  const f1 = (await call("POST", "/cart/items", { planId: framerProduct.plans[0].id })).json<{ id: string }>();
  const refundCode = "REFUND10";
  await prisma.discountCode.create({ data: { code: refundCode, percent: 10, maxUses: 1 } });
  const r1 = (await call("POST", `/cart/items/${c1.id}/review`, {
    extraIds: [f1.id],
    code: refundCode,
  })).json().invoice;
  const p1 = (
    await call("POST", `/cart/items/${c1.id}/pay`, {
      method: "card_to_card",
      extraIds: [f1.id],
      code: refundCode,
      subtotal: r1.subtotal,
      total: r1.total,
      revision: r1.revision,
      quoteIds: r1.quoteIds,
    })
  ).json();
  const allRefundRec = await uploadReceipt(buyer.id, p1.order.id, proof, "66554433");
  const refundUses = async () =>
    (await prisma.discountCode.findUniqueOrThrow({ where: { code: refundCode } })).usedCount;
  assert.equal(await refundUses(), 1);
  await approveReceipt(allRefundRec.receiptId, {}, false, admin.id);
  const allRefundJobs = await prisma.supplierFulfillment.findMany({ where: { orderId: p1.order.id } });
  for (const job of allRefundJobs) {
    await refundManualSupplier(job.id, admin.id, "REF-ALL-" + job.id.slice(-4));
  }
  assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: p1.order.id } })).paymentStatus, "REFUNDED");
  assert.equal(await refundUses(), 0);
  assert.equal(await prisma.discountRedemption.count({ where: { orderId: p1.order.id } }), 0);
  assert.equal((await getStats()).revenueTotal, beforeAllRefundStats.revenueTotal);

  // 5) Unsupported manual/no-adapter plan blocked at add-to-cart; email-only slot invite requires email and dispatches automatically
  const unsupportedPlan = await prisma.productPlan.create({
    data: {
      productId: framerProduct.id,
      label: "No-adapter plan",
      durationDays: 30,
      price: 300000,
      currency: "IRR",
      source: "SUPPLIER",
      variant,
      supplierMappings: [
        { supplier: "aitoolify", externalId: "ait-sku", fingerprint: "d".repeat(64), variantKey: signature },
      ],
    },
  });
  assert.equal(
    (await call("POST", "/cart/items", { planId: unsupportedPlan.id })).statusCode,
    409,
  );

  const slotInvitePlan = await prisma.productPlan.create({
    data: {
      productId: canvaProduct.id,
      label: "Canva Slot Invite",
      durationDays: 30,
      price: 1000000,
      currency: "IRR",
      source: "SUPPLIER",
      variant: slotVariant,
      supplierMappings: [
        {
          supplier: "canboso2",
          externalId: "canva-slot-sku",
          fingerprint: "c".repeat(64),
          variantKey: slotSignature,
        },
      ],
    },
  });
  assert.equal((await call("POST", "/cart/items", { planId: slotInvitePlan.id })).statusCode, 400);
  const slotCartRes = await call("POST", "/cart/items", {
    planId: slotInvitePlan.id,
    customerEmail: "Slot-Buyer@Example.com",
  });
  assert.equal(slotCartRes.statusCode, 201, slotCartRes.body);
  const slotCartId = slotCartRes.json().id as string;
  const framerCart2 = (await call("POST", "/cart/items", { planId: framerProduct.plans[0].id })).json<{
    id: string;
  }>();
  const slotReview = await call("POST", `/cart/items/${slotCartId}/review`, {
    extraIds: [framerCart2.id],
  });
  assert.equal(slotReview.statusCode, 200, slotReview.body);
  const slotInvoice = slotReview.json().invoice;
  assert.equal(slotInvoice.items[0].customerEmail, "slot-buyer@example.com");
  const slotPay = await call("POST", `/cart/items/${slotCartId}/pay`, {
    method: "card_to_card",
    extraIds: [framerCart2.id],
    subtotal: slotInvoice.subtotal,
    total: slotInvoice.total,
    revision: slotInvoice.revision,
    quoteIds: slotInvoice.quoteIds,
  });
  assert.equal(slotPay.statusCode, 201, slotPay.body);
  const slotOrderId = slotPay.json().order.id as string;
  const slotRec = await uploadReceipt(buyer.id, slotOrderId, proof, "99112233");
  await approveReceipt(slotRec.receiptId, {}, false, admin.id);
  framerMode = "complete";
  const slotJobs = await prisma.supplierFulfillment.findMany({ where: { orderId: slotOrderId } });
  for (const job of slotJobs) {
    await dispatchManualSupplier(job.id, admin.id, registry);
  }
  assert.equal(lastInviteEmail, "slot-buyer@example.com");
  const slotOrderView = (await call("GET", `/orders/${slotOrderId}`)).json().order;
  assert.equal(slotOrderView.paymentStatus, "PAID");
  assert.equal(slotOrderView.items[0].customerEmail, "slot-buyer@example.com");
  assert.equal(slotOrderView.items[0].credentials[0].accountEmail, "slot-buyer@example.com");
  assert.equal(slotOrderView.items[0].credentials[0].accountPassword, "");

  // 6) Single-item supplier cart review omits quoteIds so 1-item /pay succeeds
  const singleLine = (
    await call("POST", "/cart/items", { planId: framerProduct.plans[0].id })
  ).json<{ id: string }>();
  const singleReviewRes = await call("POST", `/cart/items/${singleLine.id}/review`, {
    extraIds: [],
  });
  assert.equal(singleReviewRes.statusCode, 200, singleReviewRes.body);
  const singleInvoice = singleReviewRes.json().invoice;
  assert.ok(singleInvoice.quoteId);
  assert.equal(singleInvoice.quoteIds, undefined);
  assert.equal(singleInvoice.revision, undefined);
  const singlePayRes = await call("POST", `/cart/items/${singleLine.id}/pay`, {
    method: "card_to_card",
    subtotal: singleInvoice.subtotal,
    total: singleInvoice.total,
    quoteId: singleInvoice.quoteId,
    extraIds: [],
  });
  assert.equal(singlePayRes.statusCode, 201, singlePayRes.body);

  console.log(
    "PASS: combined cart checkout (multi-supplier & mixed IRT/IRR), price/stock/expiry guards, email-only invite flow, single-item review/pay, single receipt, partial fulfillment/refund revenue, Blu auto-approval, and idempotency",
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
