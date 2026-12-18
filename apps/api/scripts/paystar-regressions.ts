// PayStar gateway regressions on a disposable database with a synthetic gateway.
// No request leaves the process: globalThis.fetch is replaced for every PayStar call.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { inject } from "light-my-request";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import { prisma } from "../src/lib/prisma";
import { signAccessToken } from "../src/lib/jwt";
import { reconcileOnlineCartPayments } from "../src/modules/orders/cart-payment-recovery";
import { inquirePaystarPayment, paystarSign } from "../src/modules/payments/paystar";

const GATEWAY_ID = "fixturegw01";
const SIGN_KEY = "fixture-sign-key-0123456789abcdef";
const hmac = (parts: (string | number)[]) =>
  createHmac("sha512", SIGN_KEY).update(parts.join("#"), "utf8").digest("hex");

type Fake = {
  createStatus?: number;
  verify?: (body: Record<string, unknown>) => Response | Promise<Response>;
  inquiry?: (body: Record<string, unknown>) => Response | Promise<Response>;
};

async function main() {
  const app = createApp();
  const realFetch = globalThis.fetch;
  const [buyer, other, admin] = await Promise.all(
    ["USER", "USER", "ADMIN"].map((role, i) =>
      prisma.user.create({
        data: {
          name: "PayStar " + i,
          email: `paystar-${i}-${Date.now()}@example.invalid`,
          passwordHash: "unused",
          role: role as "USER" | "ADMIN",
        },
      }),
    ),
  );
  const auth = (user: { id: string; role: string }) => ({
    authorization: "Bearer " + signAccessToken({ sub: user.id, role: user.role as "USER" }),
    "user-agent": "SyntheticBrowser",
  });
  const call = (method: "GET" | "POST" | "PATCH", url: string, payload?: unknown, who = buyer) =>
    inject(app, { method, url, payload: payload as object, headers: auth(who) });

  // --- Admin settings: secrets are write-only and PayStar needs both values -----------
  const settingsUrl = "/admin/settings/payments";
  assert.equal(
    (await call("PATCH", settingsUrl, { provider: "paystar" })).statusCode,
    403,
    "buyers cannot change gateways",
  );
  const missing = await call("PATCH", settingsUrl, { provider: "paystar" }, admin);
  assert.equal(missing.statusCode, 400, missing.body);
  assert.equal(missing.json().error.code, "PAYSTAR_CREDENTIALS_REQUIRED");
  const halfSet = await call(
    "PATCH",
    settingsUrl,
    { provider: "paystar", paystarGatewayId: GATEWAY_ID },
    admin,
  );
  assert.equal(halfSet.statusCode, 400, "a gateway id alone cannot enable PayStar");
  const badKey = await call("PATCH", settingsUrl, { paystarSignKey: "short key" }, admin);
  assert.equal(badKey.statusCode, 400, "a malformed signing key is refused");
  // Browser autofill can put a saved login in these fields: refused, naming the field.
  const autofilled = await call(
    "PATCH",
    settingsUrl,
    { paystarGatewayId: "someone@example.invalid" },
    admin,
  );
  assert.equal(autofilled.statusCode, 400);
  assert.equal(autofilled.json().error.details[0].path, "paystarGatewayId");
  // Values copied from the PayStar panel may carry spaces, line breaks or invisible marks.
  const zeroWidth = String.fromCharCode(0x200b);
  const saved = await call(
    "PATCH",
    settingsUrl,
    {
      provider: "paystar",
      paystarGatewayId: " " + GATEWAY_ID + zeroWidth,
      paystarSignKey: SIGN_KEY.slice(0, 10) + String.fromCharCode(10) + SIGN_KEY.slice(10) + " ",
    },
    admin,
  );
  assert.equal(saved.statusCode, 200, saved.body);
  assert.equal(saved.json().payments.provider, "paystar");
  assert.equal(saved.json().payments.paystarGatewayIdSet, true);
  assert.equal(saved.json().payments.paystarSignKeySet, true);
  const read = await call("GET", settingsUrl, undefined, admin);
  for (const body of [saved.body, read.body]) {
    assert(!body.includes(SIGN_KEY), "the signing key is never returned");
    assert(!body.includes(GATEWAY_ID), "the gateway id is never returned");
  }
  assert.equal(read.headers["cache-control"], "private, no-store");
  const publicConfig = await inject(app, { method: "GET", url: "/payments/config" });
  assert.equal(publicConfig.json().online, true);
  assert(!publicConfig.body.includes(GATEWAY_ID));
  console.log("PASS: PayStar credentials are admin-only, write-only and required before enabling");

  // --- Fixtures ---------------------------------------------------------------------
  const category = await prisma.category.create({
    data: { name: "PayStar", slug: "paystar-" + Date.now() },
  });
  const product = await prisma.product.create({
    data: {
      name: "PayStar fixture",
      slug: "paystar-fixture-" + Date.now(),
      description: "Synthetic",
      type: "LICENSE",
      categoryId: category.id,
    },
  });
  const newPlan = async (price: number, units = 1) => {
    const plan = await prisma.productPlan.create({
      data: { label: "Fixture " + price, price, productId: product.id },
    });
    for (let i = 0; i < units; i++)
      await prisma.inventoryItem.create({
        data: {
          productId: product.id,
          planId: plan.id,
          type: "LICENSE",
          licenseKey: `PAYSTAR-${price}-${i}`,
        },
      });
    return plan;
  };

  let refCounter = 0;
  const created: { ref: string; orderId: string; amount: number }[] = [];
  const fake: Fake = {};
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, new URL(env.PAYSTAR_BASE_URL).origin, "only PayStar is called");
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("authorization"), "Bearer " + GATEWAY_ID);
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    if (url.pathname.endsWith("/create")) {
      const callback = `${env.WEB_BASE_URL.replace(/\/$/, "")}/api/payments/paystar/callback`;
      assert.equal(body.callback, callback);
      assert.equal(body.sign, hmac([Number(body.amount), String(body.order_id), callback]));
      if (fake.createStatus !== undefined)
        return Response.json({ status: fake.createStatus, message: "fixture", data: null });
      const ref = "REF" + String(++refCounter).padStart(6, "0");
      created.push({ ref, orderId: String(body.order_id), amount: Number(body.amount) });
      return Response.json({
        status: 1,
        message: "ok",
        data: {
          token: "tok-" + ref,
          ref_num: ref,
          order_id: body.order_id,
          payment_amount: Number(body.amount) + 1500,
        },
      });
    }
    if (url.pathname.endsWith("/verify")) {
      assert(fake.verify, "unexpected verify call");
      return fake.verify(body);
    }
    if (url.pathname.endsWith("/inquiry")) {
      assert(fake.inquiry, "unexpected inquiry call");
      return fake.inquiry(body);
    }
    throw new Error("unexpected PayStar path " + url.pathname);
  };

  let lastMethods: Record<string, boolean> = {};
  const startCheckout = async (planId: string, who = buyer, method = "online") => {
    const added = await call("POST", "/cart/items", { planId }, who);
    assert.equal(added.statusCode, 201, added.body);
    const line = added.json().id as string;
    const review = await call("POST", `/cart/items/${line}/review`, {}, who);
    assert.equal(review.statusCode, 200, review.body);
    const { invoice } = review.json();
    lastMethods = invoice.methods;
    return call(
      "POST",
      `/cart/items/${line}/pay`,
      {
        method,
        subtotal: invoice.subtotal,
        total: invoice.total,
        revision: invoice.revision,
      },
      who,
    );
  };
  const callback = (fields: Record<string, string>, method: "POST" | "GET" = "POST") =>
    method === "POST"
      ? inject(app, {
          method: "POST",
          url: "/payments/paystar/callback",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          payload: new URLSearchParams(fields).toString(),
        })
      : inject(app, {
          method: "GET",
          url: "/payments/paystar/callback?" + new URLSearchParams(fields).toString(),
        });
  const web = env.WEB_BASE_URL.replace(/\/$/, "");
  const order = (id: string) => prisma.order.findUniqueOrThrow({ where: { id } });

  try {
    // --- Happy path: create -> callback -> signed verify -> delivery, once ------------
    const plan = await newPlan(2_000_000);
    const started = await startCheckout(plan.id);
    assert.equal(started.statusCode, 201, started.body);
    const session = created.at(-1)!;
    assert.equal(session.amount, 2_000_000, "IRR plan amounts go to PayStar unchanged");
    const redirect = new URL(started.json().payment.redirectUrl);
    assert.equal(redirect.origin + redirect.pathname, env.PAYSTAR_PAYMENT_BASE_URL + "/payment");
    assert.equal(redirect.searchParams.get("token"), "tok-" + session.ref);
    const pending = await order(session.orderId);
    assert.equal(pending.paymentProvider, "PAYSTAR");
    assert.equal(pending.paymentAuthority, session.ref);

    const forged = await callback({
      status: "1",
      ref_num: session.ref,
      order_id: "someone-else",
      card_number: "603799******1234",
      tracking_code: "TRK-FORGED",
    });
    assert.equal(forged.statusCode, 303);
    assert.equal(forged.headers.location, `${web}/fa/checkout/cancel`);
    assert.equal(
      ((await order(session.orderId)).paymentMetadata as Record<string, unknown>).paystarReturn,
      undefined,
      "a return naming another order changes nothing",
    );
    assert.equal(
      (await callback({ status: "1", ref_num: "REF-UNKNOWN" })).headers.location,
      `${web}/fa/checkout/cancel`,
    );

    let verifyCalls = 0;
    fake.verify = (body) => {
      verifyCalls++;
      assert.equal(body.ref_num, session.ref);
      assert.equal(body.amount, 2_000_000);
      assert.equal(body.sign, hmac([2_000_000, session.ref, "603799******1234", "TRK-1"]));
      return Response.json({
        status: 1,
        message: "ok",
        data: { price: 2_000_000, ref_num: session.ref, card_number: "603799******1234" },
      });
    };
    const fields = {
      status: "1",
      ref_num: session.ref,
      order_id: session.orderId,
      transaction_id: "77",
      card_number: "603799******1234",
      tracking_code: "TRK-1",
    };
    const returned = await callback(fields);
    assert.equal(returned.statusCode, 303, returned.body);
    assert.equal(returned.headers.location, `${web}/fa/dashboard/orders/${session.orderId}`);
    assert.equal(returned.headers["cache-control"], "private, no-store");
    const paid = await order(session.orderId);
    assert.equal(paid.paymentStatus, "PAID");
    assert.equal(paid.paymentRefId, "TRK-1");
    assert.equal(verifyCalls, 1);
    const delivered = await prisma.inventoryItem.count({
      where: { planId: plan.id, status: "SOLD" },
    });
    assert.equal(delivered, 1);
    // Replays (GET or POST) neither verify again nor deliver twice.
    assert.equal((await callback(fields, "GET")).headers.location, returned.headers.location);
    assert.equal((await callback(fields)).statusCode, 303);
    assert.equal(verifyCalls, 1);
    assert.equal(
      await prisma.inventoryItem.count({ where: { planId: plan.id, status: "SOLD" } }),
      1,
    );
    console.log("PASS: PayStar create, signed return verification and one-time delivery");

    // --- Wrong amount from the gateway is not accepted ------------------------------
    const plan2 = await newPlan(3_000_000);
    assert.equal((await startCheckout(plan2.id)).statusCode, 201);
    const s2 = created.at(-1)!;
    fake.verify = () =>
      Response.json({ status: 1, data: { price: 1_000, ref_num: s2.ref, card_number: "x" } });
    const wrong = await callback({
      status: "1",
      ref_num: s2.ref,
      order_id: s2.orderId,
      card_number: "603799******1234",
      tracking_code: "TRK-2",
    });
    assert.equal(wrong.headers.location, `${web}/fa/checkout/cancel`);
    const notPaid = await order(s2.orderId);
    assert.equal(notPaid.paidAt, null);
    assert.notEqual(notPaid.paymentStatus, "PAID");
    console.log("PASS: a verify answer for a different amount does not complete the order");

    // --- Lost verify answer: order stays open, recovery settles it via inquiry ------
    const plan3 = await newPlan(4_000_000);
    assert.equal((await startCheckout(plan3.id, other)).statusCode, 201);
    const s3 = created.at(-1)!;
    fake.verify = () => {
      throw new Error("synthetic network failure");
    };
    const lost = await callback({
      status: "1",
      ref_num: s3.ref,
      order_id: s3.orderId,
      card_number: "603799******9999",
      tracking_code: "TRK-3",
    });
    assert.equal(lost.headers.location, `${web}/fa/dashboard/orders/${s3.orderId}`);
    assert.equal((await order(s3.orderId)).paymentStatus, "PENDING", "unknown is not failure");
    let inquiryState = "SUCCEED";
    fake.verify = () => Response.json({ status: -6, message: "retryVerification", data: null });
    fake.inquiry = (body) => {
      assert.equal(body.ref_num, s3.ref);
      return Response.json({
        status: 1,
        data: {
          ref_num: s3.ref,
          order_id: s3.orderId,
          status: inquiryState,
          payment_amount: 4_001_500,
          tracking_code: "TRK-3",
        },
      });
    };
    const later = new Date(Date.now() + 31 * 60_000);
    await reconcileOnlineCartPayments(later);
    const recovered = await order(s3.orderId);
    assert.equal(recovered.paymentStatus, "PAID", "already-verified payment is delivered once");
    assert.equal(recovered.paymentRefId, "TRK-3");

    // Inquiry vocabulary used by the recovery job and the cancel check.
    for (const [state, expected] of [
      ["INIT", "IN_BANK"],
      ["VERIFY_PENDING", "PAID"],
      ["SUCCEED", "VERIFIED"],
      ["FAILED", "FAILED"],
      ["CANCELED", "FAILED"],
      ["UNVERIFIED", "FAILED"],
      ["REVERSED", "REVERSED"],
    ] as const) {
      inquiryState = state;
      assert.equal(await inquirePaystarPayment(s3.ref), expected, state);
    }
    fake.inquiry = () => Response.json({ status: -5, message: "invalidRefNum", data: null });
    assert.equal(await inquirePaystarPayment(s3.ref), "INVALID_AUTHORITY");
    console.log("PASS: a lost verify answer stays open and is settled by inquiry, without failure");

    // --- Paid but unverifiable without return data: kept open, not failed -----------
    const plan4 = await newPlan(2_500_000);
    assert.equal((await startCheckout(plan4.id, other)).statusCode, 201);
    const s4 = created.at(-1)!;
    fake.inquiry = () =>
      Response.json({
        status: 1,
        data: { ref_num: s4.ref, order_id: s4.orderId, status: "VERIFY_PENDING" },
      });
    const direct = await inject(app, {
      method: "POST",
      url: "/payments/verify",
      payload: { authority: s4.ref, status: "OK" },
    });
    assert.equal(direct.statusCode, 409, direct.body);
    assert.equal((await order(s4.orderId)).paymentStatus, "PENDING");
    // A cancelled return marks the session failed; the gateway's FAILED state then releases it.
    fake.inquiry = () =>
      Response.json({
        status: 1,
        data: { ref_num: s4.ref, order_id: s4.orderId, status: "CANCELED" },
      });
    const cancelled = await callback({ status: "0", ref_num: s4.ref, order_id: s4.orderId });
    assert.equal(cancelled.headers.location, `${web}/fa/checkout/cancel`);
    assert.equal((await order(s4.orderId)).paymentStatus, "FAILED");
    await reconcileOnlineCartPayments(later);
    assert.equal((await order(s4.orderId)).paymentStatus, "EXPIRED");
    const unit4 = await prisma.inventoryItem.findFirstOrThrow({ where: { planId: plan4.id } });
    assert.equal(unit4.status, "AVAILABLE", "stock returns after a confirmed cancel");
    console.log("PASS: unconfirmed PayStar payments stay open; cancelled ones release stock");

    // --- Gateway refusal and amount limits ------------------------------------------
    fake.createStatus = -2;
    const plan5 = await newPlan(2_200_000);
    const refused = await startCheckout(plan5.id);
    assert.equal(refused.statusCode, 502, refused.body);
    assert.equal(
      (await prisma.inventoryItem.findFirstOrThrow({ where: { planId: plan5.id } })).status,
      "AVAILABLE",
      "a refused create releases the held stock",
    );
    fake.createStatus = undefined;
    const tiny = await newPlan(50_000);
    const below = await startCheckout(tiny.id);
    assert.equal(below.statusCode, 400, below.body);
    assert.equal(below.json().error.code, "INVALID_PAYMENT_AMOUNT");
    console.log(
      "PASS: refused or out-of-range PayStar sessions release stock and redirect nowhere",
    );

    // --- PayStar next to the main gateway: each order uses the gateway the buyer chose --
    const sideBySide = await call(
      "PATCH",
      settingsUrl,
      { provider: "mock", paystarEnabled: true },
      admin,
    );
    assert.equal(sideBySide.statusCode, 200, sideBySide.body);
    const both = (await inject(app, { method: "GET", url: "/payments/config" })).json();
    assert.equal(both.online, true);
    assert.equal(both.paystar, true);
    const plan6 = await newPlan(2_600_000, 2);
    const viaPaystar = await startCheckout(plan6.id, buyer, "paystar");
    assert.equal(viaPaystar.statusCode, 201, viaPaystar.body);
    assert.equal(lastMethods.online, true);
    assert.equal(lastMethods.paystar, true);
    const s6 = created.at(-1)!;
    assert.equal((await order(s6.orderId)).paymentProvider, "PAYSTAR");
    assert.equal(s6.orderId, viaPaystar.json().order.id);
    const createsBefore = created.length;
    const viaMain = await startCheckout(plan6.id, other, "online");
    assert.equal(viaMain.statusCode, 201, viaMain.body);
    assert.equal(created.length, createsBefore, "the main gateway order does not call PayStar");
    assert.equal((await order(viaMain.json().order.id)).paymentProvider, "MANUAL");
    const turnedOff = await call("PATCH", settingsUrl, { paystarEnabled: false }, admin);
    assert.equal(turnedOff.statusCode, 200, turnedOff.body);
    assert.equal(
      (await inject(app, { method: "GET", url: "/payments/config" })).json().paystar,
      false,
    );
    const plan7 = await newPlan(2_700_000);
    const refusedMethod = await startCheckout(plan7.id, buyer, "paystar");
    assert.equal(refusedMethod.statusCode, 409, refusedMethod.body);
    assert.equal(lastMethods.paystar, false);
    assert.equal(
      (await prisma.inventoryItem.findFirstOrThrow({ where: { planId: plan7.id } })).status,
      "AVAILABLE",
    );
    console.log("PASS: PayStar can sit next to the main gateway and is refused when switched off");

    // --- Credentials removed: online checkout is withdrawn, not attempted -----------
    await call("PATCH", settingsUrl, { provider: "paystar" }, admin);
    await prisma.siteSetting.deleteMany({ where: { key: "pay.paystarSignKey" } });
    const savedKey = env.PAYSTAR_SIGN_KEY;
    env.PAYSTAR_SIGN_KEY = undefined;
    assert.equal(
      (await inject(app, { method: "GET", url: "/payments/config" })).json().online,
      false,
    );
    env.PAYSTAR_SIGN_KEY = savedKey;
    assert.equal(
      paystarSign("k", [1, "a", "b"]),
      createHmac("sha512", "k").update("1#a#b").digest("hex"),
    );
    console.log("PASS: PayStar without a signing key offers no online payment");
  } finally {
    globalThis.fetch = realFetch;
    await prisma.siteSetting.deleteMany({
      where: { key: { in: ["pay.provider", "pay.paystarGatewayId", "pay.paystarSignKey"] } },
    });
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
