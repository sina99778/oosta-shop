// Isolated DB regressions for SnappPay eligibility, cart math, callback, timeout recovery, update & cancel.
import assert from "node:assert/strict";
import { inject } from "light-my-request";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import { prisma } from "../src/lib/prisma";
import { signAccessToken } from "../src/lib/jwt";

async function main() {
  const app = createApp();
  const prevEnv = {
    SNAPPPAY_ENABLED: env.SNAPPPAY_ENABLED,
    SNAPPPAY_BASE_URL: env.SNAPPPAY_BASE_URL,
    SNAPPPAY_CLIENT_ID: env.SNAPPPAY_CLIENT_ID,
    SNAPPPAY_CLIENT_SECRET: env.SNAPPPAY_CLIENT_SECRET,
    SNAPPPAY_USERNAME: env.SNAPPPAY_USERNAME,
    SNAPPPAY_PASSWORD: env.SNAPPPAY_PASSWORD,
    OOSTA_DISCOUNT_CODES: process.env.OOSTA_DISCOUNT_CODES,
  };
  const originalFetch = globalThis.fetch;

  env.SNAPPPAY_ENABLED = true;
  env.SNAPPPAY_BASE_URL = "https://snapppay.test.invalid";
  env.SNAPPPAY_CLIENT_ID = "oosta-test";
  env.SNAPPPAY_CLIENT_SECRET = "secret-test";
  env.SNAPPPAY_USERNAME = "oosta-user";
  env.SNAPPPAY_PASSWORD = "oosta-password";
  process.env.OOSTA_DISCOUNT_CODES = "SNAP10:10";

  let eligibleFlag = false;
  const eligibleAmounts: number[] = [];
  let tokenRequestPayload: Record<string, unknown> | null = null;
  let updateRequestPayload: Record<string, unknown> | null = null;
  let cancelCalledWith: string | null = null;
  let verifyCallCount = 0;
  let settleCallCount = 0;
  let simulateVerifyTimeout = false;
  // "applied": SnappPay applies the change but the response is lost (timeout).
  // "rejected": SnappPay refuses and nothing changes.
  let simulateUpdateFailure: "applied" | "rejected" | null = null;
  let simulateCancelFailure: "applied" | "rejected" | null = null;
  // Tokens SnappPay does not know (created but never opened): real API answers 404 / 1007.
  const notFoundTokens = new Set<string>();
  let nextPaymentSeq = 0;
  const gatewayStatusByToken = new Map<string, string>();
  const amountByToken = new Map<string, number>();
  const txIdByToken = new Map<string, string>();

  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const initArgs = init;
    const path = url.pathname;
    if (path === "/api/online/v1/oauth/token") {
      return Response.json({ access_token: "snapp-jwt-1", token_type: "bearer", expires_in: 3600 });
    }
    if (path === "/api/online/offer/v1/eligible") {
      const amount = Number(url.searchParams.get("amount"));
      eligibleAmounts.push(amount);
      return Response.json({
        successful: true,
        response: eligibleFlag
          ? {
              eligible: true,
              title_message: "پرداخت اقساطی اسنپ‌پی",
              description: `۴ قسط ${(amount / 40).toLocaleString("fa-IR")} تومانی بدون کارمزد`,
            }
          : { eligible: false },
      });
    }
    if (path === "/api/online/payment/v1/token") {
      const body = JSON.parse(String(initArgs?.body ?? "{}")) as Record<string, unknown>;
      tokenRequestPayload = body;
      const paymentToken = `SNAPP_PT_${++nextPaymentSeq}`;
      const txId = String(body.transactionId);
      const amt = Number(body.amount);
      gatewayStatusByToken.set(paymentToken, "PENDING");
      amountByToken.set(paymentToken, amt);
      txIdByToken.set(paymentToken, txId);
      return Response.json({
        successful: true,
        response: {
          paymentToken,
          paymentPageUrl: `https://snapppay.test.invalid/pay/${paymentToken}`,
        },
      });
    }
    if (path === "/api/online/payment/v1/verify") {
      verifyCallCount++;
      const body = JSON.parse(String(initArgs?.body ?? "{}")) as { paymentToken: string };
      if (simulateVerifyTimeout) {
        gatewayStatusByToken.set(body.paymentToken, "VERIFY");
        const err = new Error("timeout");
        err.name = "TimeoutError";
        throw err;
      }
      gatewayStatusByToken.set(body.paymentToken, "VERIFY");
      return Response.json({
        successful: true,
        response: { transactionId: txIdByToken.get(body.paymentToken) },
      });
    }
    if (path === "/api/online/payment/v1/settle") {
      settleCallCount++;
      const body = JSON.parse(String(initArgs?.body ?? "{}")) as { paymentToken: string };
      gatewayStatusByToken.set(body.paymentToken, "SETTLE");
      return Response.json({
        successful: true,
        response: { transactionId: txIdByToken.get(body.paymentToken) },
      });
    }
    if (path === "/api/online/payment/v1/status") {
      const pt = url.searchParams.get("paymentToken") ?? "";
      if (notFoundTokens.has(pt)) {
        return Response.json(
          { successful: false, errorData: { errorCode: 1007, message: "اطلاعات مورد نظر پیدا نشد." } },
          { status: 404 },
        );
      }
      return Response.json({
        successful: true,
        response: {
          status: gatewayStatusByToken.get(pt) ?? "PENDING",
          transactionId: txIdByToken.get(pt) ?? null,
          amount: amountByToken.get(pt) ?? 0,
        },
      });
    }
    if (path === "/api/online/payment/v1/update") {
      const body = JSON.parse(String(initArgs?.body ?? "{}")) as Record<string, unknown>;
      updateRequestPayload = body;
      if (simulateUpdateFailure === "applied") {
        amountByToken.set(String(body.paymentToken), Number(body.amount));
        const err = new Error("timeout");
        err.name = "TimeoutError";
        throw err;
      }
      if (simulateUpdateFailure === "rejected") {
        return Response.json(
          { successful: false, errorData: { errorCode: 1, message: "rejected" } },
          { status: 400 },
        );
      }
      amountByToken.set(String(body.paymentToken), Number(body.amount));
      return Response.json({
        successful: true,
        response: { transactionId: txIdByToken.get(String(body.paymentToken)) },
      });
    }
    if (path === "/api/online/payment/v1/cancel") {
      const body = JSON.parse(String(initArgs?.body ?? "{}")) as { paymentToken: string };
      cancelCalledWith = body.paymentToken;
      if (simulateCancelFailure === "rejected") {
        return Response.json(
          { successful: false, errorData: { errorCode: 1, message: "rejected" } },
          { status: 400 },
        );
      }
      gatewayStatusByToken.set(body.paymentToken, "CANCEL");
      if (simulateCancelFailure === "applied") {
        const err = new Error("timeout");
        err.name = "TimeoutError";
        throw err;
      }
      return Response.json({
        successful: true,
        response: { transactionId: txIdByToken.get(body.paymentToken) },
      });
    }
    throw new Error(`Unexpected fetch URL in snapppay regression: ${url.href}`);
  };

  try {
    const [buyer, admin] = await Promise.all([
      prisma.user.create({
        data: {
          name: "Snapp Buyer",
          email: `snapp-buyer-${Date.now()}@example.invalid`,
          phone: "09000000000",
          passwordHash: "unused",
          role: "USER",
        },
      }),
      prisma.user.create({
        data: {
          name: "Snapp Admin",
          email: `snapp-admin-${Date.now()}@example.invalid`,
          passwordHash: "unused",
          role: "ADMIN",
        },
      }),
    ]);

    const buyerHeaders = {
      authorization: "Bearer " + signAccessToken({ sub: buyer.id, role: "USER" }),
      "user-agent": "SyntheticSnappBrowser",
    };
    const adminHeaders = {
      authorization: "Bearer " + signAccessToken({ sub: admin.id, role: "ADMIN" }),
      "user-agent": "SyntheticSnappAdmin",
    };

    const cat = await prisma.category.create({
      data: { name: "AI Tools", slug: `snapp-cat-${Date.now()}` },
    });
    const [prod1, prod2] = await Promise.all([
      prisma.product.create({
        data: {
          name: "Snapp Item One",
          slug: `snapp-p1-${Date.now()}`,
          description: "Item 1",
          type: "LICENSE",
          categoryId: cat.id,
          plans: {
            create: { label: "1 Month", price: "600000.00", currency: "IRR", source: "INTERNAL" },
          },
        },
        include: { plans: true },
      }),
      prisma.product.create({
        data: {
          name: "Snapp Item Two",
          slug: `snapp-p2-${Date.now()}`,
          description: "Item 2",
          type: "LICENSE",
          categoryId: cat.id,
          plans: {
            create: { label: "1 Month", price: "400000.00", currency: "IRR", source: "INTERNAL" },
          },
        },
        include: { plans: true },
      }),
    ]);

    const plan1 = prod1.plans[0].id;
    const plan2 = prod2.plans[0].id;
    for (let i = 0; i < 3; i++) {
      await prisma.inventoryItem.create({
        data: { type: "LICENSE", productId: prod1.id, planId: plan1, licenseKey: `SNAPP-K1-${i}` },
      });
      await prisma.inventoryItem.create({
        data: { type: "LICENSE", productId: prod2.id, planId: plan2, licenseKey: `SNAPP-K2-${i}` },
      });
    }

    const add1 = await inject(app, {
      method: "POST",
      url: "/cart/items",
      headers: buyerHeaders,
      payload: { planId: plan1 },
    });
    const add2 = await inject(app, {
      method: "POST",
      url: "/cart/items",
      headers: buyerHeaders,
      payload: { planId: plan2 },
    });
    assert.equal(add1.statusCode, 201, add1.body);
    assert.equal(add2.statusCode, 201, add2.body);
    const line1Id = add1.json().id as string;
    const line2Id = add2.json().id as string;

    // 1. When eligible=false, SnappPay must be hidden from cart review methods
    eligibleFlag = false;
    const revHidden = await inject(app, {
      method: "POST",
      url: `/cart/items/${line1Id}/review`,
      headers: buyerHeaders,
      payload: { extraIds: [line2Id] },
    });
    assert.equal(revHidden.statusCode, 200, revHidden.body);
    assert.equal(revHidden.json().invoice.methods.snapppay, undefined);
    assert.equal(revHidden.json().invoice.snapppay, undefined);

    // 2. When eligible=true and discount code is applied, eligible is re-called with discounted amount (900,000 IRR)
    eligibleFlag = true;
    eligibleAmounts.length = 0;
    const revOk = await inject(app, {
      method: "POST",
      url: `/cart/items/${line1Id}/review`,
      headers: buyerHeaders,
      payload: { extraIds: [line2Id], code: "SNAP10" },
    });
    assert.equal(revOk.statusCode, 200, revOk.body);
    assert.deepEqual(eligibleAmounts, [900_000]);
    const inv = revOk.json().invoice;
    assert.equal(inv.methods.snapppay, true);
    assert.equal(inv.snapppay.title, "پرداخت اقساطی اسنپ‌پی");

    // 3. Multi-item checkout sends exact SnappPay payload & returnURL
    const payRes = await inject(app, {
      method: "POST",
      url: `/cart/items/${line1Id}/pay`,
      headers: buyerHeaders,
      payload: {
        method: "snapppay",
        extraIds: [line2Id],
        code: "SNAP10",
        subtotal: inv.subtotal,
        total: inv.total,
        revision: inv.revision,
        cellNumber: "09000000000",
      },
    });
    assert.equal(payRes.statusCode, 201, payRes.body);
    const order1Id = payRes.json().order.id as string;
    assert.equal(tokenRequestPayload?.["amount"], 900_000);
    assert.equal(tokenRequestPayload?.["discountAmount"], 100_000);
    assert.equal(tokenRequestPayload?.["externalSourceAmount"], 0);
    // SnappPay token API only accepts "+98" followed by 10 digits.
    assert.equal(tokenRequestPayload?.["mobile"], "+989000000000");
    assert.match(String(tokenRequestPayload?.["returnURL"]), /\/api\/payments\/snapppay\/callback$/);
    const reqTxId = String(tokenRequestPayload?.["transactionId"]);
    assert.match(reqTxId, /^[A-Z0-9]{5,10}$/);
    const cartList = tokenRequestPayload?.["cartList"] as {
      cartItems: { commissionType: number }[];
      totalAmount: number;
    }[];
    assert.equal(cartList[0].totalAmount, 1_000_000);
    assert.equal(cartList[0].cartItems.length, 2);
    assert(cartList[0].cartItems.every((i) => i.commissionType === 100));

    // 4. SnappPay callback verifies & settles ONCE, delivers order, and deduplicates replay
    const cb1 = await inject(app, {
      method: "POST",
      url: "/payments/snapppay/callback",
      payload: { transactionId: reqTxId, state: "OK", amount: "900000" },
    });
    assert.equal(cb1.statusCode, 303, cb1.body);
    assert(String(cb1.headers.location).includes(`/fa/dashboard/orders/${order1Id}`));
    assert.equal(verifyCallCount, 1);
    assert.equal(settleCallCount, 1);

    const cbReplay = await inject(app, {
      method: "POST",
      url: "/payments/snapppay/callback",
      payload: { transactionId: reqTxId, state: "OK", amount: "900000" },
    });
    assert.equal(cbReplay.statusCode, 303);
    assert.equal(verifyCallCount, 1, "Duplicate callback must not re-call verify");

    const order1Detail = await inject(app, {
      method: "GET",
      url: `/orders/${order1Id}`,
      headers: buyerHeaders,
    });
    assert.equal(order1Detail.statusCode, 200);
    assert.equal(order1Detail.json().order.paymentStatus, "PAID");
    assert.equal(order1Detail.json().order.items[0].credentials.length, 1);

    // 5. Admin Update removes item 2 cleanly and writes AuditLog
    const order1Db = await prisma.order.findUniqueOrThrow({
      where: { id: order1Id },
      include: { items: true },
    });
    const removedItem = order1Db.items.find((i) => i.planId === plan2)!;
    const updRes = await inject(app, {
      method: "POST",
      url: `/admin/orders/${order1Id}/snapppay/update`,
      headers: adminHeaders,
      payload: { confirm: true, removeItemIds: [removedItem.id] },
    });
    assert.equal(updRes.statusCode, 200, updRes.body);
    assert.equal(updRes.json().totalAmount, 540_000);
    assert.equal(updateRequestPayload?.["amount"], 540_000);
    const updCart = (updateRequestPayload?.["cartList"] as { cartItems: unknown[]; totalAmount: number }[])[0];
    assert.equal(updCart.cartItems.length, 1, "Removed item must be omitted from SnappPay cartItems");
    assert.equal(updCart.totalAmount, 600_000);
    assert.equal(updateRequestPayload?.["discountAmount"], 60_000);
    assert(
      await prisma.auditLog.findFirst({
        where: { action: "order.snapppay.update", entityId: order1Id, actorId: admin.id },
      }),
    );

    // 6. Admin Cancel cancels settled order in SnappPay, marks REFUNDED, and writes AuditLog
    const canRes = await inject(app, {
      method: "POST",
      url: `/admin/orders/${order1Id}/snapppay/cancel`,
      headers: adminHeaders,
      payload: { confirm: true },
    });
    assert.equal(canRes.statusCode, 200, canRes.body);
    assert.equal(canRes.json().paymentStatus, "REFUNDED");
    assert.equal(cancelCalledWith, order1Db.paymentAuthority);
    assert(
      await prisma.auditLog.findFirst({
        where: { action: "order.snapppay.cancel", entityId: order1Id, actorId: admin.id },
      }),
    );

    // 6b. A callback whose outcome errors for a known order (here: the order is closed)
    // must land on that order's page, never on the cancel page a paid buyer would misread.
    const closedCb = await inject(app, {
      method: "POST",
      url: "/payments/snapppay/callback",
      payload: { transactionId: reqTxId, state: "OK", amount: "900000" },
    });
    assert.equal(closedCb.statusCode, 303);
    assert(String(closedCb.headers.location).includes(`/fa/dashboard/orders/${order1Id}`));
    // An unknown transactionId still goes to the cancel page.
    const unknownCb = await inject(app, {
      method: "POST",
      url: "/payments/snapppay/callback",
      payload: { transactionId: "OOSNOTREAL", state: "OK" },
    });
    assert.equal(unknownCb.statusCode, 303);
    assert(String(unknownCb.headers.location).includes("/fa/checkout/cancel"));

    // 7. Verify timeout recovery: verify times out -> status (VERIFY) -> settle + deliver
    simulateVerifyTimeout = true;
    const add3 = await inject(app, {
      method: "POST",
      url: "/cart/items",
      headers: buyerHeaders,
      payload: { planId: plan1 },
    });
    assert.equal(add3.statusCode, 201, add3.body);
    const l3 = add3.json().id as string;
    const r3 = (
      await inject(app, {
        method: "POST",
        url: `/cart/items/${l3}/review`,
        headers: buyerHeaders,
        payload: {},
      })
    ).json().invoice;
    const p3 = await inject(app, {
      method: "POST",
      url: `/cart/items/${l3}/pay`,
      headers: buyerHeaders,
      payload: {
        method: "snapppay",
        subtotal: r3.subtotal,
        total: r3.total,
        revision: r3.revision,
        cellNumber: "09000000000",
      },
    });
    assert.equal(p3.statusCode, 201, p3.body);
    const order2Id = p3.json().order.id as string;
    const tx2 = String(tokenRequestPayload?.["transactionId"]);

    const cbTimeout = await inject(app, {
      method: "POST",
      url: "/payments/snapppay/callback",
      payload: { transactionId: tx2, state: "OK", amount: "600000" },
    });
    assert.equal(cbTimeout.statusCode, 303);
    assert(String(cbTimeout.headers.location).includes(`/fa/dashboard/orders/${order2Id}`));
    const order2Db = await prisma.order.findUniqueOrThrow({ where: { id: order2Id } });
    assert.equal(order2Db.paymentStatus, "PAID");

    // 8. Repeated partial updates must map each order item to its own SnappPay cart item.
    // Removing the FIRST item and then updating again must keep the surviving item, not
    // shift the positional mapping onto a missing cart entry.
    simulateVerifyTimeout = false;
    const add4 = await inject(app, {
      method: "POST",
      url: "/cart/items",
      headers: buyerHeaders,
      payload: { planId: plan1 },
    });
    const add5 = await inject(app, {
      method: "POST",
      url: "/cart/items",
      headers: buyerHeaders,
      payload: { planId: plan2 },
    });
    assert.equal(add4.statusCode, 201, add4.body);
    assert.equal(add5.statusCode, 201, add5.body);
    const l4 = add4.json().id as string;
    const l5 = add5.json().id as string;
    const r4 = (
      await inject(app, {
        method: "POST",
        url: `/cart/items/${l4}/review`,
        headers: buyerHeaders,
        payload: { extraIds: [l5] },
      })
    ).json().invoice;
    const p4 = await inject(app, {
      method: "POST",
      url: `/cart/items/${l4}/pay`,
      headers: buyerHeaders,
      payload: {
        method: "snapppay",
        extraIds: [l5],
        subtotal: r4.subtotal,
        total: r4.total,
        revision: r4.revision,
        cellNumber: "09000000000",
      },
    });
    assert.equal(p4.statusCode, 201, p4.body);
    const order3Id = p4.json().order.id as string;
    const tx3 = String(tokenRequestPayload?.["transactionId"]);
    const cb3 = await inject(app, {
      method: "POST",
      url: "/payments/snapppay/callback",
      payload: { transactionId: tx3, state: "OK", amount: "1000000" },
    });
    assert.equal(cb3.statusCode, 303, cb3.body);
    const order3Db = await prisma.order.findUniqueOrThrow({
      where: { id: order3Id },
      include: { items: true },
    });
    assert.equal(order3Db.paymentStatus, "PAID");
    const firstItem = order3Db.items.find((i) => i.planId === plan1)!;
    const upd3a = await inject(app, {
      method: "POST",
      url: `/admin/orders/${order3Id}/snapppay/update`,
      headers: adminHeaders,
      payload: { confirm: true, removeItemIds: [firstItem.id] },
    });
    assert.equal(upd3a.statusCode, 200, upd3a.body);
    const cartA = (updateRequestPayload?.["cartList"] as { cartItems: { amount: number }[] }[])[0];
    assert.deepEqual(cartA.cartItems.map((i) => i.amount), [400_000]);
    assert.equal(updateRequestPayload?.["amount"], 400_000);

    const upd3b = await inject(app, {
      method: "POST",
      url: `/admin/orders/${order3Id}/snapppay/update`,
      headers: adminHeaders,
      payload: { confirm: true, additionalDiscountToman: 1000 },
    });
    assert.equal(upd3b.statusCode, 200, upd3b.body);
    const cartB = (updateRequestPayload?.["cartList"] as { cartItems: { amount: number }[] }[])[0];
    assert.deepEqual(cartB.cartItems.map((i) => i.amount), [400_000]);
    assert.equal(updateRequestPayload?.["amount"], 390_000);
    assert.equal(updateRequestPayload?.["discountAmount"], 10_000);

    // Removing an item that was already removed is rejected and the gateway is not called.
    updateRequestPayload = null;
    const upd3c = await inject(app, {
      method: "POST",
      url: `/admin/orders/${order3Id}/snapppay/update`,
      headers: adminHeaders,
      payload: { confirm: true, removeItemIds: [firstItem.id] },
    });
    assert.equal(upd3c.statusCode, 400, upd3c.body);
    assert.equal(updateRequestPayload, null);

    // 9a. Failed SnappPay session must be released cleanly on retry when gateway confirms CANCEL
    await Promise.all([
      prisma.inventoryItem.create({
        data: { type: "LICENSE", productId: prod1.id, planId: plan1, licenseKey: "SNAPP-K1-9A" },
      }),
      prisma.inventoryItem.create({
        data: { type: "LICENSE", productId: prod1.id, planId: plan1, licenseKey: "SNAPP-K1-9B" },
      }),
    ]);
    const add9 = await inject(app, {
      method: "POST",
      url: "/cart/items",
      headers: buyerHeaders,
      payload: { planId: plan1 },
    });
    assert.equal(add9.statusCode, 201, add9.body);
    const l9 = add9.json().id as string;
    const rev9a = (
      await inject(app, {
        method: "POST",
        url: `/cart/items/${l9}/review`,
        headers: buyerHeaders,
        payload: {},
      })
    ).json().invoice;
    const pay9a = await inject(app, {
      method: "POST",
      url: `/cart/items/${l9}/pay`,
      headers: buyerHeaders,
      payload: {
        method: "snapppay",
        subtotal: rev9a.subtotal,
        total: rev9a.total,
        revision: rev9a.revision,
        cellNumber: "09000000000",
      },
    });
    assert.equal(pay9a.statusCode, 201, pay9a.body);
    const failedOrderId = pay9a.json().order.id as string;
    const failedToken = (
      await prisma.order.findUniqueOrThrow({ where: { id: failedOrderId } })
    ).paymentAuthority!;
    const failedTx = String(tokenRequestPayload?.["transactionId"]);
    const cbFail = await inject(app, {
      method: "POST",
      url: "/payments/snapppay/callback",
      payload: { transactionId: failedTx, state: "FAILED" },
    });
    assert.equal(cbFail.statusCode, 303, cbFail.body);
    assert(String(cbFail.headers.location).includes("/fa/checkout/cancel"));
    assert.equal(
      (await prisma.order.findUniqueOrThrow({ where: { id: failedOrderId } })).paymentStatus,
      "FAILED",
    );

    gatewayStatusByToken.set(failedToken, "CANCEL");
    const pay9b = await inject(app, {
      method: "POST",
      url: `/cart/items/${l9}/pay`,
      headers: buyerHeaders,
      payload: {
        method: "snapppay",
        subtotal: rev9a.subtotal,
        total: rev9a.total,
        revision: rev9a.revision,
        cellNumber: "09000000000",
      },
    });
    assert.equal(pay9b.statusCode, 201, pay9b.body);
    assert.equal(
      (await prisma.order.findUniqueOrThrow({ where: { id: failedOrderId } })).paymentStatus,
      "EXPIRED",
    );

    // 9b. Customer cancel on a SnappPay order that is already VERIFY at gateway must settle & deliver instead of cancelling
    const retryOrderId = pay9b.json().order.id as string;
    const retryToken = (
      await prisma.order.findUniqueOrThrow({ where: { id: retryOrderId } })
    ).paymentAuthority!;
    gatewayStatusByToken.set(retryToken, "VERIFY");
    const cancelRes = await inject(app, {
      method: "POST",
      url: `/orders/${retryOrderId}/cancel`,
      headers: buyerHeaders,
    });
    assert.equal(cancelRes.statusCode, 409, cancelRes.body);
    assert.equal(cancelRes.json().error.code, "ORDER_ALREADY_PAID");
    assert.equal(
      (await prisma.order.findUniqueOrThrow({ where: { id: retryOrderId } })).paymentStatus,
      "PAID",
    );

    // 10a. SnappPay Update/Cancel money is recorded as GATEWAY refunds (report, customer view, email)
    const gatewayRefunds = await prisma.orderRefund.findMany({
      where: { orderId: { in: [order1Id, order3Id] }, destination: "GATEWAY" },
      orderBy: { createdAt: "asc" },
    });
    const amountsFor = (orderId: string) =>
      gatewayRefunds.filter((r) => r.orderId === orderId).map((r) => Number(r.amountIrr));
    assert.deepEqual(amountsFor(order1Id), [360_000, 540_000]);
    assert.deepEqual(amountsFor(order3Id), [600_000, 10_000]);
    assert.deepEqual(
      gatewayRefunds.filter((r) => r.orderId === order1Id).map((r) => r.itemIds.length),
      [1, 1],
    );
    const gwReport = await inject(app, {
      method: "GET",
      url: "/admin/refunds?destination=GATEWAY",
      headers: adminHeaders,
    });
    assert.equal(gwReport.statusCode, 200, gwReport.body);
    assert.equal(gwReport.json().totals.gatewayIrr, 1_510_000);
    assert(gwReport.json().items.every((r: { destination: string }) => r.destination === "GATEWAY"));
    const order1View = await inject(app, { method: "GET", url: `/orders/${order1Id}`, headers: buyerHeaders });
    assert.equal(order1View.statusCode, 200, order1View.body);
    assert.deepEqual(
      order1View.json().order.refunds.map((r: { destination: string; amountIrr: number }) => [r.destination, r.amountIrr]),
      [
        ["GATEWAY", 360_000],
        ["GATEWAY", 540_000],
      ],
    );
    assert.equal(
      await prisma.emailOutbox.count({ where: { orderId: order1Id, kind: { startsWith: "ORDER_REFUNDED:" } } }),
      2,
    );

    // 10b. Update whose gateway response is lost: reconcile from Get Payment Status.
    const order3Token = (await prisma.order.findUniqueOrThrow({ where: { id: order3Id } })).paymentAuthority!;
    simulateUpdateFailure = "rejected";
    const updRejected = await inject(app, {
      method: "POST",
      url: `/admin/orders/${order3Id}/snapppay/update`,
      headers: adminHeaders,
      payload: { confirm: true, additionalDiscountToman: 1000 },
    });
    assert.notEqual(updRejected.statusCode, 200, updRejected.body);
    assert.equal(Number((await prisma.order.findUniqueOrThrow({ where: { id: order3Id } })).totalAmount), 390_000);
    simulateUpdateFailure = "applied";
    const updApplied = await inject(app, {
      method: "POST",
      url: `/admin/orders/${order3Id}/snapppay/update`,
      headers: adminHeaders,
      payload: { confirm: true, additionalDiscountToman: 1000 },
    });
    simulateUpdateFailure = null;
    assert.equal(updApplied.statusCode, 200, updApplied.body);
    assert.equal(Number((await prisma.order.findUniqueOrThrow({ where: { id: order3Id } })).totalAmount), 380_000);
    assert.equal(amountByToken.get(order3Token), 380_000);

    // 10c. Cancel refused by the gateway keeps the order; a retry after the gateway already
    // cancelled (DB write lost) reconciles instead of failing forever.
    simulateCancelFailure = "rejected";
    const canRejected = await inject(app, {
      method: "POST",
      url: `/admin/orders/${order3Id}/snapppay/cancel`,
      headers: adminHeaders,
      payload: { confirm: true },
    });
    assert.notEqual(canRejected.statusCode, 200, canRejected.body);
    assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: order3Id } })).paymentStatus, "PAID");
    gatewayStatusByToken.set(order3Token, "CANCEL");
    const canRetry = await inject(app, {
      method: "POST",
      url: `/admin/orders/${order3Id}/snapppay/cancel`,
      headers: adminHeaders,
      payload: { confirm: true },
    });
    assert.equal(canRetry.statusCode, 200, canRetry.body);
    assert.equal(canRetry.json().paymentStatus, "REFUNDED");
    simulateCancelFailure = "applied";
    const canLost = await inject(app, {
      method: "POST",
      url: `/admin/orders/${retryOrderId}/snapppay/cancel`,
      headers: adminHeaders,
      payload: { confirm: true },
    });
    simulateCancelFailure = null;
    assert.equal(canLost.statusCode, 200, canLost.body);
    assert.equal(
      (await prisma.order.findUniqueOrThrow({ where: { id: retryOrderId } })).paymentStatus,
      "REFUNDED",
    );
    assert.equal(await prisma.orderRefund.count({ where: { orderId: retryOrderId, destination: "GATEWAY" } }), 1);

    // 10d. A payment finished after the cart order expired is never verified/settled; a session
    // that is already settled is kept as a late payment for reconciliation.
    const verifiesBefore = verifyCallCount;
    const settlesBefore = settleCallCount;
    gatewayStatusByToken.set(failedToken, "VERIFY");
    const lateVerify = await inject(app, {
      method: "POST",
      url: "/payments/snapppay/callback",
      payload: { transactionId: failedTx, state: "OK" },
    });
    assert.equal(lateVerify.statusCode, 303, lateVerify.body);
    assert(String(lateVerify.headers.location).includes("/fa/checkout/cancel"));
    assert.equal(verifyCallCount, verifiesBefore, "expired order must not be verified");
    assert.equal(settleCallCount, settlesBefore, "expired order must not be settled");
    assert.equal(
      (await prisma.order.findUniqueOrThrow({ where: { id: failedOrderId } })).paymentStatus,
      "EXPIRED",
    );
    gatewayStatusByToken.set(failedToken, "SETTLE");
    const lateSettled = await inject(app, {
      method: "POST",
      url: "/payments/snapppay/callback",
      payload: { transactionId: failedTx, state: "OK" },
    });
    assert.equal(lateSettled.statusCode, 303, lateSettled.body);
    const lateOrder = await prisma.order.findUniqueOrThrow({ where: { id: failedOrderId } });
    assert.equal(lateOrder.paymentStatus, "PAID_PENDING_FULFILLMENT");
    assert.equal((lateOrder.paymentMetadata as Record<string, unknown>).lateCartPayment, true);
    assert(lateOrder.paidAt);

    // 10e. A token SnappPay does not know (404 / 1007: never opened) is not a paid session:
    // the customer can cancel instead of being blocked with PAYMENT_UNCONFIRMED.
    await prisma.inventoryItem.create({
      data: { type: "LICENSE", productId: prod2.id, planId: plan2, licenseKey: "SNAPP-K2-10E" },
    });
    const add10 = await inject(app, {
      method: "POST",
      url: "/cart/items",
      headers: buyerHeaders,
      payload: { planId: plan2 },
    });
    assert.equal(add10.statusCode, 201, add10.body);
    const l10 = add10.json().id as string;
    const rev10 = (
      await inject(app, { method: "POST", url: `/cart/items/${l10}/review`, headers: buyerHeaders, payload: {} })
    ).json().invoice;
    const pay10 = await inject(app, {
      method: "POST",
      url: `/cart/items/${l10}/pay`,
      headers: buyerHeaders,
      payload: {
        method: "snapppay",
        subtotal: rev10.subtotal,
        total: rev10.total,
        revision: rev10.revision,
        cellNumber: "09000000000",
      },
    });
    assert.equal(pay10.statusCode, 201, pay10.body);
    const order10Id = pay10.json().order.id as string;
    notFoundTokens.add((await prisma.order.findUniqueOrThrow({ where: { id: order10Id } })).paymentAuthority!);
    const cancel10 = await inject(app, {
      method: "POST",
      url: `/orders/${order10Id}/cancel`,
      headers: buyerHeaders,
    });
    assert.equal(cancel10.statusCode, 200, cancel10.body);
    assert.equal(
      (await prisma.order.findUniqueOrThrow({ where: { id: order10Id } })).paymentStatus,
      "EXPIRED",
    );

    // 10f. A product sale price reaches SnappPay as list price plus discount, not as a lower item price.
    await prisma.productPlan.update({ where: { id: plan2 }, data: { salePrice: "300000.00" } });
    await prisma.inventoryItem.create({
      data: { type: "LICENSE", productId: prod2.id, planId: plan2, licenseKey: "SNAPP-K2-10F" },
    });
    const add10f = await inject(app, { method: "POST", url: "/cart/items", headers: buyerHeaders, payload: { planId: plan2 } });
    assert.equal(add10f.statusCode, 201, add10f.body);
    const l10f = add10f.json().id as string;
    const rev10f = (
      await inject(app, { method: "POST", url: `/cart/items/${l10f}/review`, headers: buyerHeaders, payload: {} })
    ).json().invoice;
    const pay10f = await inject(app, {
      method: "POST",
      url: `/cart/items/${l10f}/pay`,
      headers: buyerHeaders,
      payload: {
        method: "snapppay",
        subtotal: rev10f.subtotal,
        total: rev10f.total,
        revision: rev10f.revision,
        cellNumber: "09000000000",
      },
    });
    assert.equal(pay10f.statusCode, 201, pay10f.body);
    const cart10f = (tokenRequestPayload?.["cartList"] as { cartItems: { amount: number }[]; totalAmount: number }[])[0];
    assert.deepEqual(cart10f.cartItems.map((i) => i.amount), [400_000]);
    assert.equal(cart10f.totalAmount, 400_000);
    assert.equal(tokenRequestPayload?.["discountAmount"], 100_000);
    assert.equal(tokenRequestPayload?.["amount"], 300_000);
    await prisma.productPlan.update({ where: { id: plan2 }, data: { salePrice: null } });

    console.log("PASS: SnappPay eligibility, multi-item checkout, verify/settle recovery, update, cancel & N2 session guard, gateway refunds, reconcile, late payment, unknown token");
  } finally {
    globalThis.fetch = originalFetch;
    env.SNAPPPAY_ENABLED = prevEnv.SNAPPPAY_ENABLED;
    env.SNAPPPAY_BASE_URL = prevEnv.SNAPPPAY_BASE_URL;
    env.SNAPPPAY_CLIENT_ID = prevEnv.SNAPPPAY_CLIENT_ID;
    env.SNAPPPAY_CLIENT_SECRET = prevEnv.SNAPPPAY_CLIENT_SECRET;
    env.SNAPPPAY_USERNAME = prevEnv.SNAPPPAY_USERNAME;
    env.SNAPPPAY_PASSWORD = prevEnv.SNAPPPAY_PASSWORD;
    if (prevEnv.OOSTA_DISCOUNT_CODES === undefined) {
      delete process.env.OOSTA_DISCOUNT_CODES;
    } else {
      process.env.OOSTA_DISCOUNT_CODES = prevEnv.OOSTA_DISCOUNT_CODES;
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
