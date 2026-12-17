import assert from "node:assert/strict";
import { inject } from "light-my-request";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import { prisma } from "../src/lib/prisma";
import { signAccessToken } from "../src/lib/jwt";
import { generateApiKey } from "../src/lib/apiKey";
import {
  CART_LIFETIME,
  discountFor,
  discountPercentFor,
  releaseExpiredCart,
} from "../src/modules/orders/cart-state";
import { Prisma } from "@prisma/client";
import { reconcileOnlineCartPayments } from "../src/modules/orders/cart-payment-recovery";
import {
  deliverOrder,
  handleDigipayCallback,
  uploadReceipt,
} from "../src/modules/orders/orders.service";
import { getVisitStats } from "../src/modules/analytics/analytics.service";

async function verifyPaidPendingResolution() {
  const app = createApp();
  const [buyer, admin] = await Promise.all(
    ["USER", "ADMIN"].map((role) =>
      prisma.user.create({
        data: { name: "Pending " + role, passwordHash: "unused", role: role as "USER" | "ADMIN" },
      }),
    ),
  );
  const key = generateApiKey();
  await prisma.apiKey.create({
    data: { userId: admin.id, name: "fixture", prefix: key.prefix, keyHash: key.hash },
  });
  const product = await prisma.product.create({
    data: {
      name: "Pending stock",
      slug: "pending-stock-" + Date.now(),
      description: "Synthetic",
      type: "ACCOUNT",
      category: { create: { name: "Pending", slug: "pending-" + Date.now() } },
      plans: { create: { label: "Month", price: 1000 } },
    },
    include: { plans: true },
  });
  const plan = product.plans[0];
  const paidAt = new Date(Date.now() - 60000);
  const pendingOrder = () =>
    prisma.order.create({
      data: {
        userId: buyer.id,
        totalAmount: 1000,
        currency: "IRT",
        paymentStatus: "PAID_PENDING_FULFILLMENT",
        paymentProvider: "ZARINPAL",
        paymentRefId: "synthetic-ref",
        paidAt,
        items: {
          create: {
            productId: product.id,
            planId: plan.id,
            quantity: 1,
            unitPrice: 1000,
            lineTotal: 1000,
          },
        },
      },
      include: { items: true },
    });
  const admin_ = { authorization: `Bearer ${signAccessToken({ sub: admin.id, role: "ADMIN" })}` };
  const post = (url: string, payload: unknown, headers: Record<string, string> = admin_) =>
    inject(app, { method: "POST", url, headers, payload });
  const order = await pendingOrder();
  const deliverUrl = `/admin/orders/${order.id}/deliver-pending`;
  assert.equal((await post(deliverUrl, {}, {})).statusCode, 401);
  assert.equal(
    (
      await post(
        deliverUrl,
        {},
        { authorization: `Bearer ${signAccessToken({ sub: buyer.id, role: "USER" })}` },
      )
    ).statusCode,
    403,
  );
  assert.equal((await post(deliverUrl, {}, { "x-api-key": key.raw })).statusCode, 403);
  assert.equal((await post(deliverUrl, { extra: true })).statusCode, 400);
  const empty = await post(deliverUrl, {});
  assert.equal(empty.statusCode, 409, empty.body);
  assert.equal(empty.json().error.code, "OUT_OF_STOCK");
  assert.equal(
    (await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).paymentStatus,
    "PAID_PENDING_FULFILLMENT",
  );
  const unit = await prisma.inventoryItem.create({
    data: {
      productId: product.id,
      planId: plan.id,
      type: "ACCOUNT",
      accountEmail: "pending@example.invalid",
    },
  });
  const delivered = await post(deliverUrl, {});
  assert.equal(delivered.statusCode, 200, delivered.body);
  const after = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
  assert.equal(after.paymentStatus, "PAID");
  assert.equal(after.paidAt?.getTime(), paidAt.getTime(), "Original payment time is kept");
  const sold = await prisma.inventoryItem.findUniqueOrThrow({ where: { id: unit.id } });
  assert.equal(sold.status, "SOLD");
  assert.equal(sold.orderItemId, order.items[0].id);
  assert.equal((await post(deliverUrl, {})).statusCode, 409, "Replay is rejected");

  const refundable = await pendingOrder();
  const held = await prisma.inventoryItem.create({
    data: {
      productId: product.id,
      planId: plan.id,
      type: "ACCOUNT",
      status: "RESERVED",
      orderItemId: refundable.items[0].id,
    },
  });
  const refundUrl = `/admin/orders/${refundable.id}/refund-pending`;
  assert.equal((await post(refundUrl, {})).statusCode, 400, "Refund needs a reference");
  assert.equal(
    (await post(refundUrl, { tracking: "REF-1" }, { "x-api-key": key.raw })).statusCode,
    403,
  );
  const refunded = await post(refundUrl, { tracking: "REF-PENDING-1" });
  assert.equal(refunded.statusCode, 200, refunded.body);
  assert.equal(
    (await prisma.order.findUniqueOrThrow({ where: { id: refundable.id } })).paymentStatus,
    "REFUNDED",
  );
  assert.equal(
    (await prisma.inventoryItem.findUniqueOrThrow({ where: { id: held.id } })).status,
    "AVAILABLE",
  );
  assert.equal((await post(refundUrl, { tracking: "REF-PENDING-2" })).statusCode, 409);
  const supplierOrder = await pendingOrder();
  await prisma.supplierFulfillment.create({
    data: {
      orderId: supplierOrder.id,
      reference: "pending-supplier-" + supplierOrder.id,
      supplier: "canboso",
      externalId: "sku",
      variantKey: "v",
      fingerprint: "f",
      quoteId: "q",
      maximumCost: "1",
      currency: "USD",
      expiresAt: new Date(),
      state: "REVIEW",
    },
  });
  assert.equal(
    (await post(`/admin/orders/${supplierOrder.id}/refund-pending`, { tracking: "REF-SUP-1" }))
      .statusCode,
    409,
    "Supplier orders use the debit-aware supplier tools",
  );
  console.log(
    "PASS: admin delivers or refunds paid internal orders awaiting fulfilment; denied and replayed actions are rejected",
  );
}

// Order history is paged newest-first; counts cover all orders, never another buyer's.
async function verifyOrderHistoryPages() {
  const app = createApp();
  const [buyer, other] = await Promise.all(
    ["History buyer", "History other"].map((name) =>
      prisma.user.create({ data: { name, passwordHash: "unused", role: "USER" } }),
    ),
  );
  const tie = new Date(Date.now() - 5 * 60_000);
  const statuses = ["PAID", "PAID", "FAILED", "PENDING", "PAID"] as const;
  const created = [];
  for (const [index, paymentStatus] of statuses.entries())
    created.push(
      await prisma.order.create({
        data: {
          userId: buyer.id,
          totalAmount: 1000 + index,
          currency: "IRR",
          paymentStatus,
          paymentProvider: "ZARINPAL",
          // Two orders share a timestamp so the id tie-break is exercised.
          createdAt: index < 2 ? tie : new Date(tie.getTime() + index * 1000),
        },
      }),
    );
  await prisma.order.create({
    data: { userId: other.id, totalAmount: 1, currency: "IRR", paymentStatus: "PAID", paymentProvider: "ZARINPAL" },
  });
  const auth = { authorization: `Bearer ${signAccessToken({ sub: buyer.id, role: "USER" })}` };
  const get = (url: string, headers: Record<string, string> = auth) =>
    inject(app, { method: "GET", url, headers });
  assert.equal((await get("/orders", {})).statusCode, 401);
  assert.equal((await get("/orders?limit=101")).statusCode, 400);
  assert.equal((await get("/orders?limit=0")).statusCode, 400);
  const badCursor = await get("/orders?cursor=not-a-cursor");
  assert.equal(badCursor.statusCode, 400, badCursor.body);
  assert.equal(badCursor.json().error.code, "INVALID_CURSOR");

  const seen: string[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const page = await get("/orders?limit=2" + (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""));
    assert.equal(page.statusCode, 200, page.body);
    assert.match(String(page.headers["cache-control"]), /no-store/);
    const body = page.json() as {
      orders: { id: string }[];
      nextCursor: string | null;
      statusCounts: Record<string, number>;
    };
    assert.ok(body.orders.length <= 2, "a page never exceeds its limit");
    assert.deepEqual(body.statusCounts, { PAID: 3, FAILED: 1, PENDING: 1 });
    seen.push(...body.orders.map((order) => order.id));
    cursor = body.nextCursor;
    pages += 1;
  } while (cursor && pages < 10);
  assert.equal(pages, 3);
  const expected = [...created]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1))
    .map((order) => order.id);
  assert.deepEqual(seen, expected, "pages are newest first, without gaps or repeats");
  const firstPage = (await get("/orders")).json() as { orders: unknown[]; nextCursor: string | null };
  assert.equal(firstPage.orders.length, 5);
  assert.equal(firstPage.nextCursor, null);
  const plan = await prisma.productPlan.findFirstOrThrow();
  const line = await prisma.cartLine.create({
    data: {
      userId: buyer.id,
      planId: plan.id,
      quantity: 10,
      amount: 1,
      currency: "IRR",
      signature: "synthetic",
      expiresAt: new Date(Date.now() + 60_000),
    },
  });
  await assert.rejects(
    prisma.cartLine.update({ where: { id: line.id }, data: { quantity: 11 } }),
    /cart_lines_quantity_range/,
  );
  await prisma.cartLine.delete({ where: { id: line.id } });
  console.log("PASS: order history is paged with a stable cursor, bounded and owner-scoped");
}

async function main() {
  assert.equal(process.env.ISOLATED_REGRESSION_DB, "1");
  assert(!env.TELEGRAM_BOT_TOKEN);
  env.BLU_STOCK_CHECKOUT_ENABLED = false;
  // Discount caps: large invoices and generous env codes cannot erase the margin.
  delete process.env.OOSTA_DISCOUNT_MAX_IRR;
  delete process.env.OOSTA_DISCOUNT_MAX_PERCENT;
  process.env.OOSTA_DISCOUNT_CODES = "BIG90:90,SMALL10:10";
  const asClient = prisma as unknown as Prisma.TransactionClient;
  assert.equal(await discountPercentFor(asClient, "nobody", "BIG90"), 20, "env codes clamp to 20%");
  assert.equal(await discountPercentFor(asClient, "nobody", "SMALL10"), 10);
  await assert.rejects(discountPercentFor(asClient, "nobody", "big90"));
  const d = (subtotal: string, percent: number, currency?: string) =>
    discountFor(new Prisma.Decimal(subtotal), percent, currency).toString();
  assert.equal(d("1000000", 15), "150000", "small invoices keep the full percent");
  assert.equal(d("200000000", 15), "5000000", "IRR discount is capped at 5,000,000");
  assert.equal(d("20000000", 15, "IRT"), "500000", "IRT cap is the same value in toman");
  // Rial discounts stay whole toman so IRT gateways never get a fractional amount.
  assert.equal(d("500050", 15), "75000", "IRR discount rounds down to a multiple of 10 rial");
  assert.equal(d("500050", 15, "IRT"), "75007", "IRT discount keeps toman precision");
  process.env.OOSTA_DISCOUNT_MAX_IRR = "2000000";
  process.env.OOSTA_DISCOUNT_MAX_PERCENT = "5";
  assert.equal(d("200000000", 15), "2000000");
  assert.equal(await discountPercentFor(asClient, "nobody", "SMALL10"), 5);
  for (const bad of ["0", "-1", "abc", "1.5"]) {
    process.env.OOSTA_DISCOUNT_MAX_IRR = bad;
    process.env.OOSTA_DISCOUNT_MAX_PERCENT = bad;
    assert.equal(d("200000000", 15), "5000000", "invalid cap falls back to the default " + bad);
    assert.equal(await discountPercentFor(asClient, "nobody", "BIG90"), 20);
  }
  delete process.env.OOSTA_DISCOUNT_MAX_IRR;
  delete process.env.OOSTA_DISCOUNT_MAX_PERCENT;
  console.log("PASS: discount percent and amount caps, with safe fallback for invalid config");
  await verifyPaidPendingResolution();
  process.env.OOSTA_DISCOUNT_CODES = "CARTTEST:10";
  for (const [name, value] of Object.entries({
    cardEnabled: "true",
    cardNumber: "1234567890123456",
    cardHolder: "Synthetic",
  })) {
    const key = "pay." + name;
    await prisma.siteSetting.upsert({ where: { key }, update: { value }, create: { key, value } });
  }
  const app = createApp();
  const [buyer, other, admin] = await Promise.all(
    ["USER", "USER", "ADMIN"].map((role, index) =>
      prisma.user.create({
        data: {
          name: "Cart test " + index,
          passwordHash: "unused",
          role: role as "USER" | "ADMIN",
        },
      }),
    ),
  );
  const category = await prisma.category.create({ data: { name: "Cart test", slug: "cart-test" } });
  const product = await prisma.product.create({
    data: {
      name: "Cart test",
      slug: "cart-test",
      description: "Fixture",
      type: "LICENSE",
      categoryId: category.id,
    },
  });
  const plans = await Promise.all(
    [2000000, 3000000, 4000000].map(async (price) => {
      const plan = await prisma.productPlan.create({
        data: { label: "Fixture", price, productId: product.id },
      });
      await prisma.inventoryItem.create({
        data: {
          productId: product.id,
          planId: plan.id,
          type: "LICENSE",
          licenseKey: "CART-PRIVATE-STOCK",
        },
      });
      return plan;
    }),
  );
  const call = (method: "GET" | "POST" | "DELETE", url: string, payload?: unknown, who = buyer) =>
    inject(app, {
      url,
      method,
      payload,
      headers: {
        authorization: "Bearer " + signAccessToken({ sub: who.id, role: who.role }),
        "user-agent": "SyntheticBrowser",
      },
    });
  const add = (planId: string, who = buyer) => call("POST", "/cart/items", { planId }, who);
  const getId = (response: Awaited<ReturnType<typeof add>>) => {
    assert.equal(response.statusCode, 201, response.body);
    return response.json<{ id: string; expiresAt: string }>();
  };

  assert.equal((await inject(app, { method: "GET", url: "/cart" })).statusCode, 401);
  assert.equal((await inject(app, { method: "GET", url: "/cart/count" })).statusCode, 401);
  // A submitted code must not spend a use unless it wins at payment, even on stale clients.
  const member = await prisma.user.create({
    data: { name: "Synthetic member", passwordHash: "unused", resellerDiscountOverride: 10, walletBalanceIrr: 50000000 },
  });
  for (const percent of [5, 10, 20]) {
    const promo = await prisma.discountCode.create({ data: { code: "MEMBER" + percent, percent, maxUses: 1 } });
    const plan = await prisma.productPlan.create({ data: { productId: product.id, label: "Member", price: 10000000 } });
    await prisma.inventoryItem.create({
      data: { productId: product.id, planId: plan.id, type: "LICENSE", licenseKey: "TEST-" + percent },
    });
    const path = "/cart/items/" + getId(await add(plan.id, member)).id;
    const bag = await call("GET", "/cart", undefined, member);
    const review = await call("POST", path + "/review", { code: promo.code }, member);
    assert.equal(review.statusCode, 200, review.body);
    const { invoice } = review.json();
    assert.equal(invoice.total, percent > 10 ? "8000000" : "9000000");
    const paid = await call("POST", path + "/pay", {
      method: "wallet", code: promo.code, revision: invoice.revision,
      subtotal: invoice.subtotal, total: invoice.total,
    }, member);
    assert.equal(paid.statusCode, 201, paid.body);
    const expectedUses = percent > 10 ? 1 : 0;
    assert.equal((await prisma.discountCode.findUniqueOrThrow({ where: { id: promo.id } })).usedCount, expectedUses, "only winning codes consume a use");
    assert.equal(await prisma.discountRedemption.count({ where: { discountCodeId: promo.id } }), expectedUses);
    assert.equal(invoice.codeApplied, percent > 10);
    assert.match(String(bag.headers["cache-control"]), /private.*no-store/);
    assert.deepEqual(bag.json().summary, {
      currency: "IRR", subtotal: "10000000", discount: "1000000", total: "9000000",
      discountSource: "account", resellerDiscountPercent: 10,
    });
  }
  console.log("PASS: member cart estimate, weaker/tied code preserved, winning code redeemed once");
  const hiddenPreviewPlan = await prisma.productPlan.create({
    data: { label: "Private cart fixture", price: 10, productId: product.id, isActive: false },
  });
  const preview = await inject(app, {
    method: "GET",
    url: `/cart/guest-preview?planIds=${plans[0].id},${hiddenPreviewPlan.id},missing`,
  });
  assert.equal(preview.statusCode, 200, preview.body);
  assert.match(String(preview.headers["cache-control"]), /private.*no-store/);
  assert.deepEqual(preview.json().items, [
    {
      planId: plans[0].id,
      productId: product.id,
      product: product.name,
      slug: product.slug,
      image: null,
      hasImage: false,
      label: plans[0].label,
      variant: null,
      durationDays: plans[0].durationDays,
      availability: "LOCAL_STOCK",
      currency: plans[0].currency,
      amount: 2000000,
      indicativePrice: null,
    },
  ]);
  assert.equal(
    (
      await inject(app, {
        method: "GET",
        url:
          "/cart/guest-preview?planIds=" +
          Array.from({ length: 11 }, (_, i) => `plan${i}`).join(","),
      })
    ).statusCode,
    400,
  );
  assert.equal(
    (
      await inject(app, {
        method: "GET",
        url: "/cart/guest-preview?planIds=abc,abc",
      })
    ).statusCode,
    400,
  );
  const wrongSession = await call(
    "POST",
    "/cart/items",
    { planId: plans[0].id, expectedCustomerId: buyer.id },
    other,
  );
  assert.equal(wrongSession.statusCode, 403);
  assert.equal(wrongSession.json().error.code, "CART_SESSION_CHANGED");
  assert.equal((await add(plans[0].id, admin)).statusCode, 403);
  const first = getId(
    await call("POST", "/cart/items", { planId: plans[0].id, expectedCustomerId: buyer.id }),
  );
  const second = getId(await add(plans[1].id));
  const expires = getId(await add(plans[2].id));
  assert(Date.parse(first.expiresAt) - Date.now() > CART_LIFETIME - 30000);
  assert.equal(getId(await add(plans[0].id)).expiresAt, first.expiresAt);
  const path = "/cart/items/" + first.id;
  assert.equal((await call("DELETE", path, undefined, other)).statusCode, 404);
  assert.equal((await call("POST", path + "/review", {}, other)).statusCode, 404);
  assert.equal((await call("GET", "/cart", undefined, other)).json().lines.length, 0);

  const otherFirst = getId(await add(plans[0].id, other));
  const count = await call("GET", "/cart/count");
  assert.deepEqual(count.json(), { count: 3 });
  assert.match(String(count.headers["cache-control"]), /no-store/);
  assert.equal(
    await prisma.inventoryItem.count({ where: { planId: plans[0].id, status: "AVAILABLE" } }),
    1,
    "a saved cart must not hold the only unit",
  );
  assert.equal(
    (await call("DELETE", "/cart/items/" + otherFirst.id, undefined, other)).statusCode,
    204,
  );

  await prisma.cartLine.update({ where: { id: expires.id }, data: { expiresAt: new Date(0) } });
  await releaseExpiredCart();
  const otherItem = getId(await add(plans[2].id, other));
  const breakdown = { extraIds: [second.id], code: "CARTTEST" };
  assert.equal(
    (await call("POST", path + "/review", { extraIds: [otherItem.id] })).statusCode,
    404,
  );
  assert.equal(
    (await call("POST", path + "/review", { code: "WRONG" })).json().error.code,
    "INVALID_DISCOUNT_CODE",
  );
  // Grouped lines are read together: one foreign or expired id fails the whole review.
  assert.equal(
    (await call("POST", path + "/review", { extraIds: [second.id, otherItem.id] })).statusCode,
    404,
  );
  assert.equal(
    (await call("POST", path + "/review", { extraIds: [second.id, expires.id] })).statusCode,
    404,
  );
  const review = await call("POST", path + "/review", breakdown);
  assert.equal(review.statusCode, 200, review.body);
  assert.equal(review.json().invoice.total, "4500000");
  assert.deepEqual(
    review.json().invoice.items.map((item: { id: string }) => item.id),
    [first.id, second.id],
    "invoice lines keep the order the buyer sent",
  );
  const payment = {
    ...breakdown,
    method: "card_to_card",
    subtotal: "5000000",
    total: "4500000",
    revision: review.json().invoice.revision,
  };
  assert.equal((await call("POST", path + "/pay", payment, other)).statusCode, 404);
  assert.equal((await call("POST", path + "/pay", { ...payment, total: "1" })).statusCode, 409);
  // Card-to-card switched off from the admin panel: the review stops offering it and a
  // stale checkout tab cannot still create a card-to-card order.
  await prisma.siteSetting.update({ where: { key: "pay.cardEnabled" }, data: { value: "false" } });
  const cardOffReview = await call("POST", path + "/review", breakdown);
  assert.equal(cardOffReview.statusCode, 200, cardOffReview.body);
  assert.equal(cardOffReview.json().invoice.methods.cardToCard, false);
  const ordersBeforeCardOff = await prisma.order.count();
  const cardOffPay = await call("POST", path + "/pay", {
    ...payment,
    revision: cardOffReview.json().invoice.revision,
  });
  assert.equal(cardOffPay.statusCode, 409, cardOffPay.body);
  assert.equal(cardOffPay.json().error.code, "METHOD_UNAVAILABLE");
  assert.equal(await prisma.order.count(), ordersBeforeCardOff);
  await prisma.siteSetting.update({ where: { key: "pay.cardEnabled" }, data: { value: "true" } });
  console.log("PASS: disabled card-to-card is hidden from review and refused at payment");

  await prisma.productPlan.update({ where: { id: plans[0].id }, data: { price: 3000000 } });
  await prisma.productPlan.update({ where: { id: plans[1].id }, data: { price: 2000000 } });
  const cart = await call("GET", "/cart");
  assert.match(String(cart.headers["cache-control"]), /private.*no-store/);
  assert(!cart.body.includes("CART-PRIVATE-STOCK"));
  assert.equal(
    cart.json().lines.find((line: { id: string }) => line.id === first.id).notice,
    "PRICE_INCREASE",
  );
  assert.equal((await call("POST", path + "/pay", payment)).json().error.code, "CART_CHANGED");
  await prisma.productPlan.update({ where: { id: plans[1].id }, data: { isActive: false } });
  assert.equal((await call("POST", path + "/review", breakdown)).json().error.code, "OUT_OF_STOCK");
  await prisma.productPlan.update({ where: { id: plans[1].id }, data: { isActive: true } });
  const fresh = (await call("POST", path + "/review", breakdown)).json().invoice;
  payment.revision = fresh.revision;
  const rivalLine = getId(await add(plans[0].id, other));
  const rivalPath = "/cart/items/" + rivalLine.id;
  const rivalReview = (await call("POST", rivalPath + "/review", {}, other)).json().invoice;
  const results = await Promise.all([
    call("POST", path + "/pay", payment),
    call("POST", path + "/pay", payment),
  ]);
  for (const result of results) assert.equal(result.statusCode, 201, result.body);
  const id = results[0].json().order.id;
  assert.equal(results[1].json().order.id, id);
  assert.equal(
    (
      await call(
        "POST",
        rivalPath + "/pay",
        {
          method: "card_to_card",
          revision: rivalReview.revision,
          subtotal: rivalReview.subtotal,
          total: rivalReview.total,
        },
        other,
      )
    ).json().error.code,
    "OUT_OF_STOCK",
  );
  const order = await prisma.order.findUniqueOrThrow({
    where: { id },
    include: { items: { include: { fulfilledItems: true } } },
  });
  assert.equal(order.items.length, 2);
  assert(order.items.every((item) => item.fulfilledItems[0]?.status === "RESERVED"));
  assert(order.items[0].lineTotal.add(order.items[1].lineTotal).eq(order.totalAmount));
  const detail = await call("GET", "/orders/" + id);
  assert.equal(detail.json().order.cardToCard.number, "1234567890123456");
  assert.equal((await call("GET", "/orders/" + id, undefined, other)).statusCode, 404);
  const spare = await prisma.inventoryItem.create({
    data: { productId: product.id, planId: plans[0].id, type: "LICENSE" },
  });
  const addWhileOpen = await add(plans[0].id);
  assert.equal(addWhileOpen.statusCode, 409);
  assert.equal(addWhileOpen.json().error.code, "ORDER_IN_PROGRESS");
  assert.equal((await prisma.cartLine.findUniqueOrThrow({ where: { id: first.id } })).orderId, id);
  await prisma.inventoryItem.delete({ where: { id: spare.id } });
  await prisma.cartLine.update({ where: { id: first.id }, data: { expiresAt: new Date(0) } });
  await releaseExpiredCart();
  assert.equal((await call("POST", path + "/pay", payment)).json().order.id, id);
  const proof = { mimetype: "image/png", buffer: Buffer.from("synthetic") };
  await assert.rejects(uploadReceipt(buyer.id, id, proof), { code: "BLU_REFERENCE_REQUIRED" });
  await releaseExpiredCart(new Date(Date.parse(first.expiresAt) + 1000));
  assert.equal((await prisma.order.findUniqueOrThrow({ where: { id } })).paymentStatus, "EXPIRED");
  assert.equal(
    await prisma.inventoryItem.count({
      where: { planId: { in: plans.slice(0, 2).map(({ id }) => id) }, status: "AVAILABLE" },
    }),
    2,
  );
  console.log(
    "PASS: cart ownership, 24-hour cart lifetime, stock claims at checkout, grouped invoices, discounts, stale prices and exactly-once order creation",
  );
  const privatePlan = await prisma.productPlan.create({
    data: { productId: product.id, label: "Private CapCut fixture", price: 10050, isActive: false },
  });
  const privateUnit = await prisma.inventoryItem.create({
    data: {
      productId: product.id,
      planId: privatePlan.id,
      type: "LICENSE",
      licenseKey: "SYNTHETIC-PRIVATE-PILOT",
    },
  });
  await prisma.siteSetting.create({
    data: {
      key: "checkout.privateStock",
      value: JSON.stringify({ planId: privatePlan.id, userId: buyer.id }),
    },
  });
  const publicProduct = await call("GET", "/products/" + product.slug);
  assert(!publicProduct.body.includes(privatePlan.id));
  assert(!(await call("GET", "/site-settings")).body.includes(privatePlan.id));
  assert.equal((await add(privatePlan.id, other)).statusCode, 409);
  const privateItem = getId(await add(privatePlan.id, buyer));
  const privatePath = "/cart/items/" + privateItem.id;
  assert.equal((await call("POST", privatePath + "/review", {}, other)).statusCode, 404);
  assert(!(await call("GET", "/cart")).body.includes("SYNTHETIC-PRIVATE-PILOT"));
  const privateReview = await call("POST", privatePath + "/review", {}, buyer);
  assert.equal(privateReview.statusCode, 200, privateReview.body);
  const privateInvoice = privateReview.json().invoice;
  assert.equal(privateInvoice.total, "10050");
  assert.deepEqual(privateInvoice.methods, { online: false, digipay: false, paystar: false, cardToCard: true });
  const privatePayment = {
    total: privateInvoice.total,
    subtotal: privateInvoice.subtotal,
    revision: privateInvoice.revision,
    method: "card_to_card",
  };
  assert.equal((await call("POST", privatePath + "/pay", privatePayment, other)).statusCode, 404);
  const privatePaid = await call("POST", privatePath + "/pay", privatePayment, buyer);
  assert.equal(privatePaid.statusCode, 201, privatePaid.body);
  const privateOrder = privatePaid.json().order.id;
  const privateReady = await call("GET", "/orders/" + privateOrder);
  assert.equal(privateReady.json().order.paymentStatus, "PENDING");
  assert(!privateReady.body.includes("SYNTHETIC-PRIVATE-PILOT"));
  const privateReceipt = await uploadReceipt(buyer.id, privateOrder, proof, "12345678");
  assert.equal(
    (await call("POST", "/admin/receipts/" + privateReceipt.receiptId + "/approve", {}, admin))
      .statusCode,
    200,
  );
  assert((await call("GET", "/orders/" + privateOrder)).body.includes("SYNTHETIC-PRIVATE-PILOT"));
  assert.equal((await call("GET", "/orders/" + privateOrder, undefined, other)).statusCode, 404);
  assert.equal(
    (await prisma.inventoryItem.findUniqueOrThrow({ where: { id: privateUnit.id } })).status,
    "SOLD",
  );
  assert.equal((await add(privatePlan.id, buyer)).statusCode, 409);
  console.log(
    "PASS: hidden pre-purchased unit through the bound buyer cart, real checkout endpoints and private receipt-to-delivery lifecycle",
  );
  const registration = await inject(app, {
    method: "POST",
    url: "/auth/signup",
    payload: {
      name: "Welcome test",
      email: "welcome-cart@example.invalid",
      password: "Synthetic-1234",
    },
  });
  assert.equal(registration.statusCode, 201, registration.body);
  const { user, token } = registration.json();
  assert(!registration.body.includes("WELCOME-"));
  const inboxCall = () =>
    inject(app, {
      method: "GET",
      url: "/auth/inbox",
      headers: { authorization: "Bearer " + token },
    });
  assert.equal((await inject(app, { method: "GET", url: "/auth/inbox" })).statusCode, 401);
  const inbox = await inboxCall();
  assert.equal(inbox.statusCode, 200, inbox.body);
  assert.match(String(inbox.headers["cache-control"]), /no-store/);
  const gift = inbox.json().welcomeGift;
  assert.match(gift.code, /^WELCOME-[A-F0-9]{24}$/);
  assert.equal(gift.percent, 15);
  const anotherRegistration = await inject(app, {
    method: "POST",
    url: "/auth/signup",
    payload: {
      name: "Second welcome test",
      email: "welcome-second@example.invalid",
      password: "Synthetic-1234",
    },
  });
  assert.equal(anotherRegistration.statusCode, 201, anotherRegistration.body);
  const anotherInbox = await inject(app, {
    method: "GET",
    url: "/auth/inbox",
    headers: { authorization: "Bearer " + anotherRegistration.json().token },
  });
  assert.equal(anotherInbox.statusCode, 200);
  const anotherCode = anotherInbox.json().welcomeGift.code;
  assert.match(anotherCode, /^WELCOME-[A-F0-9]{24}$/);
  assert.notEqual(anotherCode, gift.code);
  assert.equal((await call("GET", "/auth/inbox", undefined, other)).json().welcomeGift, null);
  const firstGiftItem = getId(await add(plans[0].id, user));
  const secondGiftItem = getId(await add(plans[1].id, user));
  const giftPath = (id: string) => "/cart/items/" + id;
  const otherPath = giftPath(getId(await add(plans[2].id, other)).id);
  const onlinePlan = await prisma.productPlan.create({
    data: { productId: product.id, label: "Synthetic online", price: 2000000 },
  });
  const onlineUnit = await prisma.inventoryItem.create({
    data: { productId: product.id, planId: onlinePlan.id, type: "LICENSE" },
  });
  const onlineItem = getId(await add(onlinePlan.id, user));
  const onlinePath = giftPath(onlineItem.id);
  const giftBag = await call("GET", "/cart", undefined, user);
  assert.equal(giftBag.json().summary.discountSource, "welcome");
  assert.equal(giftBag.json().summary.subtotal, "7000000");
  assert.equal(giftBag.json().summary.total, "5950000");
  assert(!giftBag.body.includes(gift.code));
  const realFetch = globalThis.fetch;
  let fetchFailed = false;
  try {
    for (const [key, value] of [
      ["pay.provider", "zarinpal"],
      ["pay.zarinpalMerchantId", "11111111-1111-4111-8111-111111111111"],
    ])
      await prisma.siteSetting.upsert({
        where: { key },
        create: { key, value },
        update: { value },
      });
    globalThis.fetch = async (input) => {
      assert.match(
        String(input),
        /^https:\/\/sandbox\.zarinpal\.com\/pg\/v4\/payment\/request\.json$/,
      );
      fetchFailed = true;
      throw new Error("synthetic timeout after initialization request");
    };
    const { invoice } = (
      await call("POST", onlinePath + "/review", { code: gift.code }, user)
    ).json();
    const failed = await call(
      "POST",
      onlinePath + "/pay",
      {
        method: "online",
        code: gift.code,
        subtotal: invoice.subtotal,
        total: invoice.total,
        revision: invoice.revision,
      },
      user,
    );
    assert.equal(failed.statusCode, 502, failed.body);
    assert(fetchFailed);
    assert.equal((await inboxCall()).json().welcomeGift.state, "AVAILABLE");
    assert.equal(
      (await prisma.inventoryItem.findUniqueOrThrow({ where: { id: onlineUnit.id } })).status,
      "AVAILABLE",
    );
    assert.equal(
      (await prisma.cartLine.findUniqueOrThrow({ where: { id: onlineItem.id } })).orderId,
      null,
    );
    let gatewayState = "IN_BANK";
    let nextSession = 0;
    let inquiries = 0;
    globalThis.fetch = async (input, init) => {
      const path = new URL(String(input)).pathname;
      const body = JSON.parse(String(init?.body));
      assert.equal(body.merchant_id, "11111111-1111-4111-8111-111111111111");
      if (path.endsWith("/request.json"))
        return Response.json({
          data: { code: 100, authority: "A" + String(++nextSession).padStart(35, "0") },
        });
      if (path.endsWith("/inquiry.json")) {
        inquiries++;
        if (gatewayState === "OUTAGE") return new Response("", { status: 503 });
        if (gatewayState === "INVALID")
          return Response.json(
            { errors: { authority: ["Invalid authority.", "-54"] } },
            { status: 400 },
          );
        return Response.json({ data: { code: 100, status: gatewayState } });
      }
      assert(path.endsWith("/verify.json"));
      return Response.json({ data: { code: 100, ref_id: 7788 } });
    };
    const startOnline = async (code?: string) => {
      const { invoice } = (await call("POST", onlinePath + "/review", { code }, user)).json();
      const response = await call(
        "POST",
        onlinePath + "/pay",
        {
          method: "online",
          code,
          subtotal: invoice.subtotal,
          total: invoice.total,
          revision: invoice.revision,
        },
        user,
      );
      assert.equal(response.statusCode, 201, response.body);
      return response.json().order.id as string;
    };
    const expiry = new Date(Date.now() + 31 * 60_000);
    const abandonedOnline = await startOnline(gift.code);
    await reconcileOnlineCartPayments(expiry);
    assert.equal(
      (await prisma.order.findUniqueOrThrow({ where: { id: abandonedOnline } })).paymentStatus,
      "PENDING",
    );
    assert.equal(
      (await prisma.inventoryItem.findUniqueOrThrow({ where: { id: onlineUnit.id } })).status,
      "RESERVED",
    );
    const abandonedSession = await prisma.order.findUniqueOrThrow({
      where: { id: abandonedOnline },
    });
    await call(
      "POST",
      "/payments/verify",
      { authority: abandonedSession.paymentAuthority, status: "NOK" },
      user,
    );
    await reconcileOnlineCartPayments();
    assert.equal(
      (await prisma.order.findUniqueOrThrow({ where: { id: abandonedOnline } })).paymentStatus,
      "FAILED",
      "NOK cannot release an in-bank payment",
    );
    gatewayState = "FAILED";
    await reconcileOnlineCartPayments();
    assert.equal(
      (await prisma.order.findUniqueOrThrow({ where: { id: abandonedOnline } })).paymentStatus,
      "EXPIRED",
    );
    assert.equal((await inboxCall()).json().welcomeGift.state, "AVAILABLE");
    assert.equal(
      (await prisma.cartLine.findUniqueOrThrow({ where: { id: onlineItem.id } })).orderId,
      null,
    );
    const onlineBuyer = await prisma.user.create({
      data: { name: "Synthetic gateway buyer", passwordHash: "unused" },
    });
    const onlinePurchase = getId(await add(onlinePlan.id, onlineBuyer));
    const onlinePurchasePath = giftPath(onlinePurchase.id);
    const paidReview = (await call("POST", onlinePurchasePath + "/review", {}, onlineBuyer)).json()
      .invoice;
    const startPurchase = () =>
      call(
        "POST",
        onlinePurchasePath + "/pay",
        {
          method: "online",
          subtotal: paidReview.subtotal,
          total: paidReview.total,
          revision: paidReview.revision,
        },
        onlineBuyer,
      );
    const late = await startPurchase();
    assert.equal(late.statusCode, 201, late.body);
    await reconcileOnlineCartPayments(expiry);
    const lateOrder = await prisma.order.findUniqueOrThrow({ where: { id: late.json().order.id } });
    assert.equal(lateOrder.paymentStatus, "EXPIRED");
    const willPay = await startPurchase();
    assert.equal(willPay.statusCode, 201, willPay.body);
    gatewayState = "PAID";
    await reconcileOnlineCartPayments(expiry);
    assert.equal(
      (await prisma.order.findUniqueOrThrow({ where: { id: willPay.json().order.id } }))
        .paymentStatus,
      "PAID",
    );
    assert.equal(
      (await prisma.inventoryItem.findUniqueOrThrow({ where: { id: onlineUnit.id } })).status,
      "SOLD",
    );
    assert.equal(await deliverOrder(willPay.json().order.id, "7788"), false);
    const retry = await startPurchase();
    assert.equal(retry.statusCode, 201);
    assert.equal(retry.json().order.paymentStatus, "PAID");
    assert.equal(retry.json().payment, undefined);
    for (let index = 0; index < 2; index++) {
      const response = await call(
        "POST",
        "/payments/verify",
        {
          authority: lateOrder.paymentAuthority,
          status: "OK",
        },
        onlineBuyer,
      );
      assert.deepEqual(response.json(), { status: "pending", orderId: lateOrder.id });
    }
    assert.equal(
      await prisma.inventoryItem.count({ where: { orderItem: { orderId: lateOrder.id } } }),
      0,
    );
    await prisma.inventoryItem.create({
      data: { productId: product.id, planId: onlinePlan.id, type: "LICENSE" },
    });
    const reviewItem = getId(await add(onlinePlan.id, onlineBuyer));
    const reviewPath = giftPath(reviewItem.id);
    const reviewInvoice = (await call("POST", reviewPath + "/review", {}, onlineBuyer)).json()
      .invoice;
    const reviewStart = await call(
      "POST",
      reviewPath + "/pay",
      {
        method: "online",
        subtotal: reviewInvoice.subtotal,
        total: reviewInvoice.total,
        revision: reviewInvoice.revision,
      },
      onlineBuyer,
    );
    assert.equal(reviewStart.statusCode, 201, reviewStart.body);
    const reviewOrder = reviewStart.json().order.id;
    gatewayState = "INVALID";
    const reviewCutoff = new Date(expiry.getTime() + CART_LIFETIME);
    await reconcileOnlineCartPayments(reviewCutoff);
    const needsReview = await prisma.order.findUniqueOrThrow({ where: { id: reviewOrder } });
    assert.equal(needsReview.paymentStatus, "PENDING");
    assert.equal(
      (needsReview.paymentMetadata as { paymentReviewRequired?: boolean }).paymentReviewRequired,
      true,
    );
    const previousInquiries = inquiries;
    await reconcileOnlineCartPayments(reviewCutoff);
    assert.equal(inquiries, previousInquiries, "manual reconciliation must stop automated inquiry");

    // A customer cancel or retry must ask the gateway before releasing a held session.
    const startFor = async () => {
      const buyer = await prisma.user.create({
        data: { name: "Synthetic gateway check buyer", passwordHash: "unused" },
      });
      await prisma.inventoryItem.create({
        data: { productId: product.id, planId: onlinePlan.id, type: "LICENSE" },
      });
      const path = giftPath(getId(await add(onlinePlan.id, buyer)).id);
      const invoice = (await call("POST", path + "/review", {}, buyer)).json().invoice;
      const pay = () =>
        call(
          "POST",
          path + "/pay",
          {
            method: "online",
            subtotal: invoice.subtotal,
            total: invoice.total,
            revision: invoice.revision,
          },
          buyer,
        );
      const first = await pay();
      assert.equal(first.statusCode, 201, first.body);
      const orderId = first.json().order.id as string;
      return {
        buyer,
        orderId,
        pay,
        cancel: (id = orderId) => call("POST", `/orders/${id}/cancel`, {}, buyer),
        status: async (id = orderId) =>
          (await prisma.order.findUniqueOrThrow({ where: { id } })).paymentStatus,
      };
    };
    const paidElsewhere = await startFor();
    gatewayState = "PAID";
    const paidCancel = await paidElsewhere.cancel();
    assert.equal(paidCancel.statusCode, 409, paidCancel.body);
    assert.equal(paidCancel.json().error.code, "ORDER_ALREADY_PAID");
    assert.equal(await paidElsewhere.status(), "PAID", "a paid session is delivered, not expired");
    const inBank = await startFor();
    gatewayState = "IN_BANK";
    const inBankCancel = await inBank.cancel();
    assert.equal(inBankCancel.statusCode, 409, inBankCancel.body);
    assert.equal(inBankCancel.json().error.code, "PAYMENT_IN_PROGRESS");
    assert.equal(await inBank.status(), "PENDING");
    gatewayState = "OUTAGE";
    const outageCancel = await inBank.cancel();
    assert.equal(outageCancel.statusCode, 409, outageCancel.body);
    assert.equal(outageCancel.json().error.code, "PAYMENT_UNCONFIRMED");
    assert.equal(await inBank.status(), "PENDING");
    gatewayState = "FAILED";
    const failedCancel = await inBank.cancel();
    assert.equal(failedCancel.statusCode, 200, failedCancel.body);
    assert.equal(await inBank.status(), "EXPIRED");

    // A gateway cancel (NOK) followed by an immediate retry starts a fresh session.
    const retryAfterNok = await startFor();
    const nokSession = await prisma.order.findUniqueOrThrow({
      where: { id: retryAfterNok.orderId },
    });
    await call(
      "POST",
      "/payments/verify",
      { authority: nokSession.paymentAuthority, status: "NOK" },
      retryAfterNok.buyer,
    );
    assert.equal(await retryAfterNok.status(), "FAILED");
    gatewayState = "IN_BANK";
    const stillInBank = await retryAfterNok.pay();
    assert.equal(stillInBank.statusCode, 409, stillInBank.body);
    assert.equal(stillInBank.json().error.code, "PAYMENT_IN_PROGRESS");
    gatewayState = "FAILED";
    const freshSession = await retryAfterNok.pay();
    assert.equal(freshSession.statusCode, 201, freshSession.body);
    assert.notEqual(freshSession.json().order.id, retryAfterNok.orderId);
    assert.equal(await retryAfterNok.status(), "EXPIRED");
    console.log(
      "PASS: cancel and retry ask the gateway first; paid, in-bank and unknown sessions are kept",
    );
    console.log(
      "PASS: scoped online gateway outage, early confirmed cancellation, stock and gift release, expired session review and recovered payment without a callback",
    );
  } finally {
    globalThis.fetch = realFetch;
    await prisma.siteSetting.deleteMany({
      where: { key: { in: ["pay.provider", "pay.zarinpalMerchantId"] } },
    });
  }
  assert.equal(
    (await call("POST", otherPath + "/review", { code: gift.code }, other)).json().error.code,
    "INVALID_DISCOUNT_CODE",
  );
  const abandoned = await prisma.order.create({
    data: {
      userId: user.id,
      totalAmount: 9999,
      paymentProvider: "CARD_TO_CARD",
      welcomeGift: true,
      paymentMetadata: {
        manualSupplier: true,
        expiresAt: new Date(Date.now() - CART_LIFETIME - 1000).toISOString(),
      },
    },
  });
  assert.equal((await inboxCall()).json().welcomeGift.state, "RESERVED");
  await releaseExpiredCart();
  assert.equal(
    (await prisma.order.findUniqueOrThrow({ where: { id: abandoned.id } })).paymentStatus,
    "EXPIRED",
  );
  assert.equal((await inboxCall()).json().welcomeGift.state, "AVAILABLE");
  const discounts = await Promise.all(
    [firstGiftItem, secondGiftItem].map(async (item) => {
      const result = await call("POST", giftPath(item.id) + "/review", { code: gift.code }, user);
      assert.equal(result.statusCode, 200, result.body);
      const invoice = result.json().invoice;
      assert.equal(Number(invoice.discount), Number(invoice.subtotal) * 0.15);
      return invoice;
    }),
  );
  const giftPayments = await Promise.all(
    discounts.map(({ id, total, subtotal, revision }) =>
      call(
        "POST",
        giftPath(id) + "/pay",
        { method: "card_to_card", code: gift.code, total, subtotal, revision },
        user,
      ),
    ),
  );
  assert.deepEqual(giftPayments.map((r) => r.statusCode).sort(), [201, 409]);
  const winning = giftPayments.find((r) => r.statusCode === 201)!.json().order.id;
  const losing = discounts[giftPayments.findIndex((r) => r.statusCode === 409)].id;
  assert.equal((await inboxCall()).json().welcomeGift.state, "RESERVED");
  const losingPlan = plans[losing === firstGiftItem.id ? 0 : 1].id;
  await prisma.inventoryItem.create({
    data: {
      productId: product.id,
      planId: losingPlan,
      type: "LICENSE",
      licenseKey: "CART-SYNTHETIC-SPARE",
    },
  });
  const pending = await call(
    "POST",
    "/orders",
    { items: [{ planId: losingPlan, quantity: 1 }], method: "card_to_card" },
    user,
  );
  assert.equal(pending.json().error.code, "WELCOME_GIFT_PENDING");
  // The legacy direct-order route cannot start gateway payments (no stock hold, no
  // recovery); online payments go through the cart.
  const ordersBefore = await prisma.order.count();
  for (const method of [undefined, "online", "digipay"]) {
    const legacy = await call(
      "POST",
      "/orders",
      { items: [{ planId: losingPlan, quantity: 1 }], ...(method && { method }) },
      user,
    );
    assert.equal(legacy.statusCode, 410, legacy.body);
    assert.equal(legacy.json().error.code, "USE_CART_CHECKOUT");
  }
  assert.equal(await prisma.order.count(), ordersBefore);
  console.log("PASS: legacy direct online orders are retired in favour of cart checkout");
  const receipt = await uploadReceipt(user.id, winning, proof, "123456");
  const approved = await call(
    "POST",
    "/admin/receipts/" + receipt.receiptId + "/approve",
    {},
    admin,
  );
  assert.equal(approved.statusCode, 200, approved.body);
  const reviewUrl = "/products/" + product.id + "/reviews";
  assert.equal(
    (await inject(app, { method: "POST", url: reviewUrl, payload: {} })).statusCode,
    401,
  );
  const refusedReview = await call("POST", reviewUrl, { rating: 5 }, other);
  assert.equal(refusedReview.statusCode, 403);
  assert.equal(refusedReview.json().error.code, "REVIEW_REQUIRES_PURCHASE");
  const buyerReview = await call(
    "POST",
    reviewUrl,
    { rating: 5, comment: "Synthetic review" },
    user,
  );
  assert.equal(buyerReview.statusCode, 201, buyerReview.body);
  assert.match(String(buyerReview.headers["cache-control"]), /private.*no-store/);
  assert.deepEqual(buyerReview.json(), { ok: true, status: "PENDING" });
  const posted = await prisma.review.findUniqueOrThrow({
    where: { productId_userId: { productId: product.id, userId: user.id } },
  });
  assert.equal(
    (await call("POST", "/admin/reviews/" + posted.id + "/approve", {}, other)).statusCode,
    403,
  );
  assert.equal(
    (await call("POST", "/admin/reviews/" + posted.id + "/approve", {}, admin)).statusCode,
    200,
  );
  assert.equal((await inboxCall()).json().welcomeGift.state, "USED");
  assert.equal((await inboxCall()).json().welcomeGift.redeemed, true);
  assert.equal(
    (await call("POST", giftPath(losing) + "/review", { code: gift.code }, user)).json().error.code,
    "WELCOME_GIFT_USED",
  );
  console.log(
    "PASS: unique signup welcome gifts, 15 percent, owner-only use, concurrent checkout and single redemption",
  );

  const stepCount = async (name: string) => {
    const stats = await getVisitStats();
    return stats.stepsWeek.find(({ step }) => step === name)?.count ?? 0;
  };
  const beforeReview = await stepCount("cart_invoice_reviewed");
  const beforePay = await stepCount("cart_payment_started");
  const metricBuyer = await prisma.user.create({
    data: { name: "Cart metrics test", passwordHash: "unused" },
  });
  await prisma.inventoryItem.create({
    data: {
      productId: product.id,
      planId: plans[0].id,
      type: "LICENSE",
      licenseKey: "CART-METRIC-STOCK",
    },
  });
  const metricLine = getId(await add(plans[0].id, metricBuyer));
  const metricPath = "/cart/items/" + metricLine.id;
  const firstMetricReview = await call("POST", metricPath + "/review", {}, metricBuyer);
  assert.equal(firstMetricReview.statusCode, 200, firstMetricReview.body);
  const secondMetricReview = await call("POST", metricPath + "/review", {}, metricBuyer);
  assert.equal(secondMetricReview.statusCode, 200, secondMetricReview.body);
  assert.equal(await stepCount("cart_invoice_reviewed"), beforeReview + 2);

  const failedMetricReview = await call(
    "POST",
    metricPath + "/review",
    { code: "WRONG" },
    metricBuyer,
  );
  assert.notEqual(failedMetricReview.statusCode, 200);
  assert.equal(await stepCount("cart_invoice_reviewed"), beforeReview + 2);

  const metricInvoice = secondMetricReview.json().invoice;
  const metricPayment = {
    method: "card_to_card",
    subtotal: metricInvoice.subtotal,
    total: metricInvoice.total,
    revision: metricInvoice.revision,
  };
  const failedMetricPay = await call(
    "POST",
    metricPath + "/pay",
    { ...metricPayment, total: "1" },
    metricBuyer,
  );
  assert.equal(failedMetricPay.statusCode, 409);
  assert.equal(await stepCount("cart_payment_started"), beforePay);

  const starts = await Promise.all(
    Array.from({ length: 5 }, () => call("POST", metricPath + "/pay", metricPayment, metricBuyer)),
  );
  for (const start of starts) assert.equal(start.statusCode, 201, start.body);
  const [startedPay] = starts;
  assert.equal(new Set(starts.map((start) => start.json().order.id)).size, 1);
  assert.deepEqual(Object.keys(startedPay.json()), ["order"]);
  assert.equal(await stepCount("cart_payment_started"), beforePay + 1);

  const retryPay = await call("POST", metricPath + "/pay", metricPayment, metricBuyer);
  assert.equal(retryPay.statusCode, 201, retryPay.body);
  assert.equal(retryPay.json().order.id, startedPay.json().order.id);
  assert.equal(await stepCount("cart_payment_started"), beforePay + 1);
  console.log(
    "PASS: cart_invoice_reviewed counts repeated successful reviews and cart_payment_started counts new order starts without double-counting retries",
  );

  // A DigiPay ticket failure must release the held stock and cart line immediately,
  // like a Zarinpal initialization failure, instead of blocking retries for 30 minutes.
  {
    const ticketBuyer = await prisma.user.create({
      data: { name: "Digipay ticket failure", passwordHash: "unused", phone: "09120000000" },
    });
    const ticketPlan = await prisma.productPlan.create({
      data: { productId: product.id, label: "Synthetic digipay ticket", price: 2000000 },
    });
    const ticketUnit = await prisma.inventoryItem.create({
      data: { productId: product.id, planId: ticketPlan.id, type: "LICENSE" },
    });
    const ticketLine = getId(await add(ticketPlan.id, ticketBuyer));
    const ticketPath = "/cart/items/" + ticketLine.id;
    const savedTicketEnv = {
      DIGIPAY_ENABLED: env.DIGIPAY_ENABLED,
      DIGIPAY_USERNAME: env.DIGIPAY_USERNAME,
      DIGIPAY_PASSWORD: env.DIGIPAY_PASSWORD,
      DIGIPAY_CLIENT_ID: env.DIGIPAY_CLIENT_ID,
      DIGIPAY_CLIENT_SECRET: env.DIGIPAY_CLIENT_SECRET,
    };
    Object.assign(env, {
      DIGIPAY_ENABLED: true,
      DIGIPAY_USERNAME: "synthetic",
      DIGIPAY_PASSWORD: "synthetic",
      DIGIPAY_CLIENT_ID: "synthetic-ticket",
      DIGIPAY_CLIENT_SECRET: "synthetic",
    });
    const savedTicketFetch = globalThis.fetch;
    let ticketRequests = 0;
    globalThis.fetch = async (input) => {
      const url = String(input);
      assert(url.startsWith(env.DIGIPAY_BASE_URL), url);
      if (url.endsWith("/oauth/token"))
        return Response.json({ access_token: "synthetic-token", expires_in: 3600 });
      ticketRequests += 1;
      return new Response("", { status: 500 });
    };
    try {
      const ticketReview = await call("POST", ticketPath + "/review", {}, ticketBuyer);
      assert.equal(ticketReview.statusCode, 200, ticketReview.body);
      const ticketInvoice = ticketReview.json().invoice;
      const ticketPay = {
        method: "digipay",
        subtotal: ticketInvoice.subtotal,
        total: ticketInvoice.total,
        revision: ticketInvoice.revision,
      };
      const failedTicket = await call("POST", ticketPath + "/pay", ticketPay, ticketBuyer);
      assert.equal(failedTicket.statusCode, 502, failedTicket.body);
      assert.equal(ticketRequests, 1);
      assert.equal(
        (await prisma.inventoryItem.findUniqueOrThrow({ where: { id: ticketUnit.id } })).status,
        "AVAILABLE",
      );
      assert.equal(
        (await prisma.cartLine.findUniqueOrThrow({ where: { id: ticketLine.id } })).orderId,
        null,
      );
      const retryTicket = await call("POST", ticketPath + "/pay", ticketPay, ticketBuyer);
      assert.equal(retryTicket.statusCode, 502, retryTicket.body);
      assert.notEqual(retryTicket.json().error.code, "PAYMENT_INITIALIZING");
    } finally {
      globalThis.fetch = savedTicketFetch;
      Object.assign(env, savedTicketEnv);
    }
    console.log(
      "PASS: a failed DigiPay ticket request releases stock and the cart line so the buyer can retry at once",
    );
  }

  // DigiPay pending-order cancel + 30-minute abandoned online expiry
  const digipayBuyer = await prisma.user.create({
    data: { name: "Digipay cancel test", passwordHash: "unused" },
  });
  const pendingDigipayOrder = await prisma.order.create({
    data: {
      userId: digipayBuyer.id,
      totalAmount: 2000000,
      currency: "IRR",
      paymentStatus: "PENDING",
      paymentProvider: "DIGIPAY",
      paymentAuthority: "v2:digipay-cancel-test",
    },
  });
  const digipayLine = await prisma.cartLine.create({
    data: {
      userId: digipayBuyer.id,
      planId: plans[0].id,
      amount: 2000000,
      currency: "IRR",
      signature: "sig-digipay-cancel",
      expiresAt: new Date(Date.now() + CART_LIFETIME),
      orderId: pendingDigipayOrder.id,
    },
  });
  const pendingFulfillment = await prisma.supplierFulfillment.create({
    data: {
      orderId: pendingDigipayOrder.id,
      reference: "ref-digipay-cancel-test",
      supplier: "GDT",
      externalId: "ext-1",
      variantKey: "vk-1",
      fingerprint: "fp-1",
      quoteId: "q-1",
      maximumCost: 1,
      currency: "USD",
      expiresAt: new Date(Date.now() + CART_LIFETIME),
      state: "AWAITING_PAYMENT",
    },
  });
  assert.equal(
    (await call("POST", `/orders/${pendingDigipayOrder.id}/cancel`, {}, other)).statusCode,
    404,
  );
  const cancelRes = await call(
    "POST",
    `/orders/${pendingDigipayOrder.id}/cancel`,
    {},
    digipayBuyer,
  );
  assert.equal(cancelRes.statusCode, 200, cancelRes.body);
  assert.equal(cancelRes.json().paymentStatus, "EXPIRED");
  assert.equal(
    (await prisma.order.findUniqueOrThrow({ where: { id: pendingDigipayOrder.id } })).paymentStatus,
    "EXPIRED",
  );
  assert.equal(
    (await prisma.cartLine.findUniqueOrThrow({ where: { id: digipayLine.id } })).orderId,
    null,
  );
  assert.equal(
    (await prisma.supplierFulfillment.findUniqueOrThrow({ where: { id: pendingFulfillment.id } }))
      .state,
    "NO_CHARGE",
  );
  const cancelAgain = await call(
    "POST",
    `/orders/${pendingDigipayOrder.id}/cancel`,
    {},
    digipayBuyer,
  );
  assert.equal(cancelAgain.statusCode, 200, cancelAgain.body);

  const paidDigipayOrder = await prisma.order.create({
    data: {
      userId: digipayBuyer.id,
      totalAmount: 2000000,
      currency: "IRR",
      paymentStatus: "PAID",
      paymentProvider: "DIGIPAY",
      paymentAuthority: "v2:digipay-paid-test",
      paymentRefId: "track-paid",
      paidAt: new Date(),
    },
  });
  const cancelPaidRes = await call(
    "POST",
    `/orders/${paidDigipayOrder.id}/cancel`,
    {},
    digipayBuyer,
  );
  assert.equal(cancelPaidRes.statusCode, 409, cancelPaidRes.body);
  assert.equal(cancelPaidRes.json().error.code, "ORDER_CANNOT_CANCEL");

  const staleDigipayOrder = await prisma.order.create({
    data: {
      userId: digipayBuyer.id,
      totalAmount: 2000000,
      currency: "IRR",
      paymentStatus: "PENDING",
      paymentProvider: "DIGIPAY",
      paymentAuthority: "v2:digipay-stale-test",
    },
  });
  await prisma.cartLine.update({
    where: { id: digipayLine.id },
    data: { orderId: staleDigipayOrder.id },
  });
  await releaseExpiredCart(new Date(Date.now() + 31 * 60_000));
  assert.equal(
    (await prisma.order.findUniqueOrThrow({ where: { id: staleDigipayOrder.id } })).paymentStatus,
    "EXPIRED",
  );
  assert.equal(
    (await prisma.cartLine.findUniqueOrThrow({ where: { id: digipayLine.id } })).orderId,
    null,
  );
  const reviewFlag = async (id: string) =>
    ((await prisma.order.findUniqueOrThrow({ where: { id } })).paymentMetadata as {
      paymentReviewRequired?: boolean;
      digipayTracking?: { trackingCode?: string };
    } | null) ?? {};
  assert.equal(
    (await reviewFlag(staleDigipayOrder.id)).paymentReviewRequired,
    true,
    "an expired DigiPay session with a ticket must be flagged for the admin",
  );
  const ticketless = await prisma.order.create({
    data: {
      userId: digipayBuyer.id,
      totalAmount: 2000000,
      currency: "IRR",
      paymentStatus: "PENDING",
      paymentProvider: "DIGIPAY",
    },
  });
  await releaseExpiredCart(new Date(Date.now() + 31 * 60_000));
  assert.equal(
    (await prisma.order.findUniqueOrThrow({ where: { id: ticketless.id } })).paymentStatus,
    "EXPIRED",
  );
  assert.equal((await reviewFlag(ticketless.id)).paymentReviewRequired, undefined);

  // A non-zero or failed DigiPay verify after a tracking code is not proof of no charge.
  const digipayEnv = {
    DIGIPAY_USERNAME: env.DIGIPAY_USERNAME,
    DIGIPAY_PASSWORD: env.DIGIPAY_PASSWORD,
    DIGIPAY_CLIENT_ID: env.DIGIPAY_CLIENT_ID,
    DIGIPAY_CLIENT_SECRET: env.DIGIPAY_CLIENT_SECRET,
  };
  Object.assign(env, {
    DIGIPAY_USERNAME: "synthetic",
    DIGIPAY_PASSWORD: "synthetic",
    DIGIPAY_CLIENT_ID: "synthetic",
    DIGIPAY_CLIENT_SECRET: "synthetic",
  });
  const savedFetch = globalThis.fetch;
  let verifyMode: "rejected" | "outage" | "ok" = "rejected";
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    assert(url.startsWith(env.DIGIPAY_BASE_URL), url);
    if (url.endsWith("/oauth/token"))
      return Response.json({ access_token: "synthetic-token", expires_in: 3600 });
    if (url.includes("/purchases/deliver"))
      return Response.json({ result: { status: 0, message: "synthetic" } });
    assert.match(url, /\/purchases\/verify\?type=0$/);
    if (verifyMode === "outage") return new Response("", { status: 503 });
    if (verifyMode === "ok") {
      const body = JSON.parse(String(init?.body));
      return Response.json({
        result: { status: 0, message: "synthetic" },
        providerId: body.providerId,
        trackingCode: body.trackingCode,
        amount: 2000000,
      });
    }
    return Response.json({ result: { status: 9011, message: "synthetic" } });
  };
  try {
    const callbackOrder = () =>
      prisma.order.create({
        data: {
          userId: digipayBuyer.id,
          totalAmount: 2000000,
          currency: "IRR",
          paymentStatus: "PENDING",
          paymentProvider: "DIGIPAY",
          paymentAuthority: "v2:digipay-" + Math.random().toString(36).slice(2),
          paymentMetadata: { amountIrr: 2000000 },
        },
      });
    const callback = (id: string, result = "SUCCESS") =>
      handleDigipayCallback({
        providerId: id,
        trackingCode: "trk-" + id.slice(-6),
        type: 0,
        result,
        supplierCheckout: {} as never,
      });
    const rejected = await callbackOrder();
    assert.equal((await callback(rejected.id)).status, "failed");
    assert.equal((await reviewFlag(rejected.id)).paymentReviewRequired, true);
    assert.equal(
      (await reviewFlag(rejected.id)).digipayTracking?.trackingCode,
      "trk-" + rejected.id.slice(-6),
    );
    const cancelUnderReview = await call("POST", `/orders/${rejected.id}/cancel`, {}, digipayBuyer);
    assert.equal(cancelUnderReview.statusCode, 409, cancelUnderReview.body);
    assert.equal(cancelUnderReview.json().error.code, "PAYMENT_UNCONFIRMED");
    verifyMode = "outage";
    const outage = await callbackOrder();
    await assert.rejects(callback(outage.id));
    assert.equal((await reviewFlag(outage.id)).paymentReviewRequired, true);
    const declined = await callbackOrder();
    assert.equal((await callback(declined.id, "FAILURE")).status, "failed");
    assert.equal((await reviewFlag(declined.id)).paymentReviewRequired, undefined);
    // A verified charge on an expired cart order keeps its DigiPay tracking code.
    verifyMode = "ok";
    const late = await prisma.order.create({
      data: {
        userId: digipayBuyer.id,
        totalAmount: 2000000,
        currency: "IRR",
        paymentStatus: "EXPIRED",
        paymentProvider: "DIGIPAY",
        paymentAuthority: "v2:digipay-late-" + Math.random().toString(36).slice(2),
        paymentMetadata: { amountIrr: 2000000, cartStockHeld: true },
      },
    });
    assert.equal((await callback(late.id)).status, "pending");
    const lateOrder = await prisma.order.findUniqueOrThrow({ where: { id: late.id } });
    assert.equal(lateOrder.paymentStatus, "PAID_PENDING_FULFILLMENT");
    const lateMeta = lateOrder.paymentMetadata as {
      lateCartPayment?: boolean;
      digipayTracking?: { trackingCode?: string };
    };
    assert.equal(lateMeta.lateCartPayment, true);
    assert.equal(lateMeta.digipayTracking?.trackingCode, "trk-" + late.id.slice(-6));
  } finally {
    globalThis.fetch = savedFetch;
    Object.assign(env, digipayEnv);
  }
  console.log(
    "PASS: DigiPay pending-order cancel releases cart & fulfillment safely, rejects PAID orders, and auto-expires after 30m",
  );
  console.log(
    "PASS: DigiPay sessions with a ticket or tracking code are flagged for admin review instead of silently expiring",
  );

  // Two independent buyers have valid invoices before either checkout starts.
  const lastPlan = await prisma.productPlan.create({
    data: { productId: product.id, label: "Only unit", price: 2500000, currency: "IRR" },
  });
  const onlyUnit = await prisma.inventoryItem.create({
    data: {
      productId: product.id,
      planId: lastPlan.id,
      type: "LICENSE",
      licenseKey: "SYNTHETIC-LAST-UNIT",
    },
  });
  const contenders = await Promise.all(
    [1, 2].map(async (index) => {
      const owner = await prisma.user.create({
        data: { name: "Synthetic contender " + index, passwordHash: "unused", role: "USER" },
      });
      const line = getId(await add(lastPlan.id, owner));
      const path = "/cart/items/" + line.id;
      const review = await call("POST", path + "/review", {}, owner);
      assert.equal(review.statusCode, 200, review.body);
      const { subtotal, total, revision } = review.json().invoice;
      return () => call("POST", path + "/pay", {
        method: "card_to_card",
        subtotal,
        total,
        revision,
      }, owner);
    }),
  );
  const race = await Promise.all(contenders.map((start) => start()));
  assert.deepEqual(race.map((response) => response.statusCode).sort(), [201, 409]);
  assert.equal(race.find((response) => response.statusCode === 409)!.json().error.code, "OUT_OF_STOCK");
  const winner = race.find((response) => response.statusCode === 201)!.json().order.id;
  const units = await prisma.orderItem.findMany({ where: { planId: lastPlan.id } });
  assert.equal(units.length, 1, "losing checkout must roll back the order item");
  assert.equal(units[0].orderId, winner);
  const reserved = await prisma.inventoryItem.findUniqueOrThrow({ where: { id: onlyUnit.id } });
  assert.equal(reserved.status, "RESERVED");
  assert.equal(reserved.orderItemId, units[0].id);
  console.log("PASS: two buyers race for one unit, one reservation and no losing order item");
  await verifyOrderHistoryPages();
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
