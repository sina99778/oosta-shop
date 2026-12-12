// Isolated DB regressions for signup CAPTCHA, reseller tiers, wallet top-ups, and wallet cart checkout.
import assert from "node:assert/strict";
import { inject } from "light-my-request";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { signAccessToken } from "../src/lib/jwt";
import { reconcileOnlinePayables } from "../src/modules/payments/payable-recovery";

const ONE_BY_ONE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

function multipartReceipt(boundary: string, fileBuf: Buffer, reference: string) {
  const chunks: Buffer[] = [];
  chunks.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="reference"\r\n\r\n${reference}\r\n`,
      "utf8",
    ),
  );
  chunks.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="receipt"; filename="receipt.png"\r\nContent-Type: image/png\r\n\r\n`,
      "utf8",
    ),
  );
  chunks.push(fileBuf);
  chunks.push(Buffer.from(`\r\n--${boundary}--\r\n`, "utf8"));
  return Buffer.concat(chunks);
}

async function main() {
  const fixedAnswer = "482913";
  const app = createApp({
    requireSignupCaptcha: true,
    signupCaptchaAnswer: () => fixedAnswer,
  });

  // 1. Signup CAPTCHA enforcement: missing / wrong / valid / replay
  const capRes = await inject(app, { method: "GET", url: "/auth/signup/captcha" });
  assert.equal(capRes.statusCode, 200);
  assert.equal(capRes.headers["cache-control"], "private, no-store");
  const cap = capRes.json() as { id: string; image: string };
  assert(cap.id && cap.image.length > 50);

  const missingCap = await inject(app, {
    method: "POST",
    url: "/auth/signup",
    payload: { email: `cap1-${Date.now()}@example.invalid`, password: "Password123!" },
  });
  assert.equal(missingCap.statusCode, 400);
  assert.equal(missingCap.json().error.code, "CAPTCHA_INVALID");

  const wrongCap = await inject(app, {
    method: "POST",
    url: "/auth/signup",
    payload: {
      email: `cap2-${Date.now()}@example.invalid`,
      password: "Password123!",
      captchaId: cap.id,
      captchaAnswer: "000000",
    },
  });
  assert.equal(wrongCap.statusCode, 400);
  assert.equal(wrongCap.json().error.code, "CAPTCHA_INVALID");

  // Replaying the consumed challenge id fails even with the right answer
  const replayCap = await inject(app, {
    method: "POST",
    url: "/auth/signup",
    payload: {
      email: `cap3-${Date.now()}@example.invalid`,
      password: "Password123!",
      captchaId: cap.id,
      captchaAnswer: fixedAnswer,
    },
  });
  assert.equal(replayCap.statusCode, 400);

  // Fresh CAPTCHA + Persian digits -> 201
  const cap2 = (await inject(app, { method: "GET", url: "/auth/signup/captcha" })).json() as {
    id: string;
  };
  const buyerEmail = `reseller-${Date.now()}@example.invalid`;
  const signupOk = await inject(app, {
    method: "POST",
    url: "/auth/signup",
    payload: {
      name: "Partner One",
      email: buyerEmail,
      password: "Password123!",
      captchaId: cap2.id,
      captchaAnswer: "۴۸۲۹۱۳",
    },
  });
  assert.equal(signupOk.statusCode, 201, signupOk.body);
  const buyerId = signupOk.json().user.id as string;
  const buyerHeaders = {
    authorization: "Bearer " + signAccessToken({ sub: buyerId, role: "USER" }),
    "user-agent": "SyntheticResellerBrowser",
  };

  const admin = await prisma.user.create({
    data: {
      name: "Admin Reseller",
      email: `admin-reseller-${Date.now()}@example.invalid`,
      passwordHash: "unused",
      role: "ADMIN",
    },
  });
  const adminHeaders = {
    authorization: "Bearer " + signAccessToken({ sub: admin.id, role: "ADMIN" }),
    "user-agent": "SyntheticAdminBrowser",
  };

  // 2. Non-admin cannot access /admin/resellers
  assert.equal(
    (await inject(app, { method: "GET", url: "/admin/resellers", headers: buyerHeaders })).statusCode,
    403,
  );

  // 3. Public reseller program + private /reseller/me cache header
  const progRes = await inject(app, { method: "GET", url: "/reseller/program" });
  assert.equal(progRes.statusCode, 200);
  assert.equal(progRes.json().program.maxDiscountPercent, 15);

  const meRes1 = await inject(app, { method: "GET", url: "/reseller/me", headers: buyerHeaders });
  assert.equal(meRes1.statusCode, 200);
  assert.equal(meRes1.headers["cache-control"], "private, no-store");
  assert.equal(meRes1.json().walletBalanceToman, 0);
  assert.equal(meRes1.json().reseller.discountPercent, 0);

  // 4. Below minimum top-up rejected with 400
  const lowTopup = await inject(app, {
    method: "POST",
    url: "/reseller/topup",
    headers: buyerHeaders,
    payload: { amountToman: 50_000, method: "online" },
  });
  assert.equal(lowTopup.statusCode, 400);
  assert.equal(lowTopup.json().error.code, "MIN_TOPUP_REQUIRED");

  // 5. Online (mock) top-up of 10,000,000 Toman -> unlocks 15% Gold tier
  const topupRes = await inject(app, {
    method: "POST",
    url: "/reseller/topup",
    headers: buyerHeaders,
    payload: { amountToman: 10_000_000, method: "online" },
  });
  assert.equal(topupRes.statusCode, 201, topupRes.body);
  const authority = new URL(topupRes.json().redirectUrl).searchParams.get("Authority");
  assert(authority);

  const verify1 = await inject(app, {
    method: "POST",
    url: "/payments/verify",
    payload: { authority, status: "OK" },
  });
  assert.equal(verify1.statusCode, 200);
  assert.equal(verify1.json().status, "paid");

  // Idempotent re-verify does not double-credit
  const verify2 = await inject(app, {
    method: "POST",
    url: "/payments/verify",
    payload: { authority, status: "OK" },
  });
  assert.equal(verify2.statusCode, 200);

  const meRes2 = await inject(app, { method: "GET", url: "/reseller/me", headers: buyerHeaders });
  assert.equal(meRes2.statusCode, 200);
  assert.equal(meRes2.json().walletBalanceToman, 10_000_000);
  assert.equal(meRes2.json().reseller.discountPercent, 15);
  assert.equal(meRes2.json().reseller.tier.key, "GOLD");

  // 6. Card-to-card top-up receipt upload -> reject -> re-upload -> approve
  const cardTopup = await inject(app, {
    method: "POST",
    url: "/reseller/topup",
    headers: buyerHeaders,
    payload: { amountToman: 200_000, method: "card_to_card" },
  });
  assert.equal(cardTopup.statusCode, 201, cardTopup.body);
  const topupId = cardTopup.json().topupId as string;

  const b1 = "----WalletTopupB1";
  const up1 = await inject(app, {
    method: "POST",
    url: `/reseller/topup/${topupId}/receipt`,
    headers: { ...buyerHeaders, "content-type": `multipart/form-data; boundary=${b1}` },
    payload: multipartReceipt(b1, ONE_BY_ONE_PNG, "TOPUP-111"),
  });
  assert.equal(up1.statusCode, 201, up1.body);

  const rej = await inject(app, {
    method: "POST",
    url: `/admin/resellers/topups/${topupId}/reject`,
    headers: adminHeaders,
    payload: { note: "Blur" },
  });
  assert.equal(rej.statusCode, 200);

  const b2 = "----WalletTopupB2";
  const up2 = await inject(app, {
    method: "POST",
    url: `/reseller/topup/${topupId}/receipt`,
    headers: { ...buyerHeaders, "content-type": `multipart/form-data; boundary=${b2}` },
    payload: multipartReceipt(b2, ONE_BY_ONE_PNG, "TOPUP-222"),
  });
  assert.equal(up2.statusCode, 201);

  const appRes = await inject(app, {
    method: "POST",
    url: `/admin/resellers/topups/${topupId}/approve`,
    headers: adminHeaders,
    payload: { note: "OK" },
  });
  assert.equal(appRes.statusCode, 200);
  assert.equal(appRes.json().topup.status, "PAID");

  // 6b. An unpaid online top-up is not a card receipt: the buyer cannot turn it into one,
  // and the admin approve endpoint cannot credit it without a receipt under review.
  const balanceBefore = (await prisma.user.findUniqueOrThrow({ where: { id: buyerId } }))
    .walletBalanceIrr;
  const unpaidOnline = await inject(app, {
    method: "POST",
    url: "/reseller/topup",
    headers: buyerHeaders,
    payload: { amountToman: 300_000, method: "online" },
  });
  assert.equal(unpaidOnline.statusCode, 201, unpaidOnline.body);
  const unpaidId = unpaidOnline.json().topupId as string;

  const approveUnpaid = await inject(app, {
    method: "POST",
    url: `/admin/resellers/topups/${unpaidId}/approve`,
    headers: adminHeaders,
    payload: {},
  });
  assert.equal(approveUnpaid.statusCode, 409, approveUnpaid.body);
  assert.equal(approveUnpaid.json().error.code, "TOPUP_NOT_REVIEWABLE");

  const b3 = "----WalletTopupB3";
  const receiptOnOnline = await inject(app, {
    method: "POST",
    url: `/reseller/topup/${unpaidId}/receipt`,
    headers: { ...buyerHeaders, "content-type": `multipart/form-data; boundary=${b3}` },
    payload: multipartReceipt(b3, ONE_BY_ONE_PNG, "FAKE-ONLINE"),
  });
  assert.equal(receiptOnOnline.statusCode, 409, receiptOnOnline.body);
  assert.equal(receiptOnOnline.json().error.code, "TOPUP_NOT_CARD");

  const unpaidRow = await prisma.walletTopup.findUniqueOrThrow({ where: { id: unpaidId } });
  assert.equal(unpaidRow.status, "PENDING");
  assert.notEqual(unpaidRow.paymentProvider, "CARD_TO_CARD");
  // A card top-up without an uploaded receipt is not approvable either.
  const noReceipt = await inject(app, {
    method: "POST",
    url: "/reseller/topup",
    headers: buyerHeaders,
    payload: { amountToman: 300_000, method: "card_to_card" },
  });
  assert.equal(noReceipt.statusCode, 201, noReceipt.body);
  const approveNoReceipt = await inject(app, {
    method: "POST",
    url: `/admin/resellers/topups/${noReceipt.json().topupId}/approve`,
    headers: adminHeaders,
    payload: {},
  });
  assert.equal(approveNoReceipt.statusCode, 409, approveNoReceipt.body);
  const balanceAfter = (await prisma.user.findUniqueOrThrow({ where: { id: buyerId } }))
    .walletBalanceIrr;
  assert.equal(balanceAfter.toString(), balanceBefore.toString());

  // 7. Create a product with base price 100,000 Toman (1,000,000 IRR) & salePrice 90,000 Toman (900,000 IRR)
  // Reseller (15% off base -> 85,000 Toman = 850,000 IRR) pays 850,000 IRR via wallet!
  const cat = await prisma.category.create({
    data: { name: "Reseller Cat", slug: `reseller-cat-${Date.now()}` },
  });
  const product = await prisma.product.create({
    data: {
      name: "Reseller Test Plan",
      slug: `reseller-plan-${Date.now()}`,
      description: "Test",
      type: "LICENSE",
      categoryId: cat.id,
      plans: {
        create: {
          label: "1 Month",
          price: "1000000.00",
          salePrice: "900000.00",
          currency: "IRR",
          source: "INTERNAL",
        },
      },
    },
    include: { plans: true },
  });
  const planId = product.plans[0].id;
  await prisma.inventoryItem.create({
    data: {
      type: "LICENSE",
      productId: product.id,
      planId,
      licenseKey: "KEY-RESELLER-1",
    },
  });

  const addCart = await inject(app, {
    method: "POST",
    url: "/cart/items",
    headers: buyerHeaders,
    payload: { planId },
  });
  assert.equal(addCart.statusCode, 201, addCart.body);
  const lineId = addCart.json().id as string;

  const review = await inject(app, {
    method: "POST",
    url: `/cart/items/${lineId}/review`,
    headers: buyerHeaders,
    payload: {},
  });
  assert.equal(review.statusCode, 200, review.body);
  const inv = review.json().invoice;
  assert.equal(inv.resellerDiscountPercent, 15);
  assert.equal(inv.subtotal, "900000");
  assert.equal(inv.discount, "50000");
  assert.equal(inv.total, "850000");
  assert.equal(inv.methods.wallet, true);

  const payWallet = await inject(app, {
    method: "POST",
    url: `/cart/items/${lineId}/pay`,
    headers: buyerHeaders,
    payload: {
      method: "wallet",
      subtotal: inv.subtotal,
      total: inv.total,
      revision: inv.revision,
    },
  });
  assert.equal(payWallet.statusCode, 201, payWallet.body);
  assert.equal(payWallet.json().paidWithWallet, true);
  assert.equal(payWallet.json().order.paymentStatus, "PAID");
  assert.equal(payWallet.json().order.totalAmount, 850_000);

  // Order detail shows delivered license key immediately
  const orderDetail = await inject(app, {
    method: "GET",
    url: `/orders/${payWallet.json().order.id}`,
    headers: buyerHeaders,
  });
  assert.equal(orderDetail.statusCode, 200);
  assert.equal(orderDetail.json().order.items[0].credentials[0].licenseKey, "KEY-RESELLER-1");

  // Wallet balance decreased by 850,000 IRR (from 102,000,000 IRR -> 101,150,000 IRR)
  const meRes3 = await inject(app, { method: "GET", url: "/reseller/me", headers: buyerHeaders });
  assert.equal(meRes3.json().walletBalanceIrr, 101_150_000);
  assert(meRes3.json().transactions.some((tx: { type: string }) => tx.type === "PURCHASE"));

  // 8. I2: Admin wallet adjustment, top-up review & config change audit logs + WalletTransaction.actorId
  const cfgPatch = await inject(app, {
    method: "PATCH",
    url: "/admin/resellers/config",
    headers: adminHeaders,
    payload: { minTopupToman: 120_000 },
  });
  assert.equal(cfgPatch.statusCode, 200, cfgPatch.body);

  const adjustRes = await inject(app, {
    method: "PATCH",
    url: `/admin/resellers/users/${buyerId}`,
    headers: adminHeaders,
    payload: { walletAdjustToman: 50_000, note: "Bonus credit" },
  });
  assert.equal(adjustRes.statusCode, 200, adjustRes.body);
  assert.equal(adjustRes.json().user.walletBalanceToman, 10_165_000);

  const adminTx = await prisma.walletTransaction.findFirst({
    where: { userId: buyerId, type: "ADMIN_CREDIT" },
    orderBy: { createdAt: "desc" },
  });
  assert(adminTx);
  assert.equal(adminTx.actorId, admin.id);

  const approveTx = await prisma.walletTransaction.findFirst({
    where: { userId: buyerId, topupId },
  });
  assert(approveTx);
  assert.equal(approveTx.actorId, admin.id);

  const [cfgAudit, walletAudit, topupApproveAudit, topupRejectAudit] = await Promise.all([
    prisma.auditLog.findFirst({ where: { action: "reseller.config.update", actorId: admin.id } }),
    prisma.auditLog.findFirst({
      where: { action: "wallet.adjust", entityType: "user", entityId: buyerId, actorId: admin.id },
    }),
    prisma.auditLog.findFirst({
      where: { action: "topup.approve", entityType: "wallet_topup", entityId: topupId, actorId: admin.id },
    }),
    prisma.auditLog.findFirst({
      where: { action: "topup.reject", entityType: "wallet_topup", entityId: topupId, actorId: admin.id },
    }),
  ]);
  assert(cfgAudit && walletAudit && topupApproveAudit && topupRejectAudit);

  // 9. I1: Online wallet top-up reconciliation (PAID credits once idempotently; FAILED cancels)
  const prevPaySettings = await prisma.siteSetting.findMany({
    where: { key: { in: ["pay.provider", "pay.zarinpalMerchantId"] } },
  });
  const realFetch = globalThis.fetch;
  try {
    for (const [key, value] of [
      ["pay.provider", "zarinpal"],
      ["pay.zarinpalMerchantId", "11111111-1111-4111-8111-111111111111"],
    ]) {
      await prisma.siteSetting.upsert({
        where: { key },
        create: { key, value },
        update: { value },
      });
    }

    let topSeq = 0;
    let inquiryState: "PAID" | "FAILED" = "PAID";
    globalThis.fetch = async (input) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname.endsWith("/request.json")) {
        return Response.json({
          data: { code: 100, authority: "TOPAUTH" + String(++topSeq).padStart(29, "0") },
        });
      }
      if (pathname.endsWith("/inquiry.json")) {
        return Response.json({ data: { code: 100, status: inquiryState } });
      }
      assert(pathname.endsWith("/verify.json"));
      return Response.json({ data: { code: 100, ref_id: 880000 + topSeq } });
    };

    const recTopupRes = await inject(app, {
      method: "POST",
      url: "/reseller/topup",
      headers: buyerHeaders,
      payload: { amountToman: 250_000, method: "online" },
    });
    assert.equal(recTopupRes.statusCode, 201, recTopupRes.body);
    const recTopupId = recTopupRes.json().topupId as string;

    const balancePreRec = (await prisma.user.findUniqueOrThrow({ where: { id: buyerId } }))
      .walletBalanceIrr;

    // Make sure updatedAt is older than 2 minutes (or pass future `now`)
    const sweepTime = new Date(Date.now() + 5 * 60_000);
    await reconcileOnlinePayables(sweepTime);
    await reconcileOnlinePayables(sweepTime); // idempotent second sweep

    const recTopupRow = await prisma.walletTopup.findUniqueOrThrow({
      where: { id: recTopupId },
      omit: { receiptImageData: true },
    });
    assert.equal(recTopupRow.status, "PAID");
    assert.equal(recTopupRow.paymentRefId, "880001");
    const balancePostRec = (await prisma.user.findUniqueOrThrow({ where: { id: buyerId } }))
      .walletBalanceIrr;
    assert.equal(balancePostRec.sub(balancePreRec).toString(), "2500000");

    // Failed inquiry marks pending topup CANCELLED without crediting
    inquiryState = "FAILED";
    const failTopupRes = await inject(app, {
      method: "POST",
      url: "/reseller/topup",
      headers: buyerHeaders,
      payload: { amountToman: 150_000, method: "online" },
    });
    assert.equal(failTopupRes.statusCode, 201, failTopupRes.body);
    const failTopupId = failTopupRes.json().topupId as string;

    await reconcileOnlinePayables(new Date(Date.now() + 5 * 60_000));
    const failTopupRow = await prisma.walletTopup.findUniqueOrThrow({
      where: { id: failTopupId },
      omit: { receiptImageData: true },
    });
    assert.equal(failTopupRow.status, "CANCELLED");
  } finally {
    globalThis.fetch = realFetch;
    await prisma.siteSetting.deleteMany({
      where: { key: { in: ["pay.provider", "pay.zarinpalMerchantId"] } },
    });
    for (const row of prevPaySettings) {
      await prisma.siteSetting.upsert({
        where: { key: row.key },
        create: { key: row.key, value: row.value },
        update: { value: row.value },
      });
    }
  }

  // 10. I4: DB-backed discount codes with maxUses, perUserLimit, expiry & release on cancel/expiry
  const promoCodeStr = `PROMO_${Date.now()}`;
  const createCodeRes = await inject(app, {
    method: "POST",
    url: "/admin/discount-codes",
    headers: adminHeaders,
    payload: { code: promoCodeStr, percent: 10, maxUses: 1, perUserLimit: 1, note: "Launch 10%" },
  });
  assert.equal(createCodeRes.statusCode, 201, createCodeRes.body);
  const dbPromo = createCodeRes.json().discountCode;
  assert.equal(dbPromo.usedCount, 0);

  const promoAudit = await prisma.auditLog.findFirst({
    where: { action: "discount_code.create", entityType: "discount_code", entityId: dbPromo.id, actorId: admin.id },
  });
  assert(promoAudit);

  const [userA, userB, userC] = await Promise.all(
    ["a", "b", "c"].map((tag) =>
      prisma.user.create({
        data: {
          name: `Promo Buyer ${tag}`,
          email: `promo-${tag}-${Date.now()}@example.invalid`,
          passwordHash: "unused",
          role: "USER",
        },
      }),
    ),
  );
  const authA = { authorization: "Bearer " + signAccessToken({ sub: userA.id, role: "USER" }), "user-agent": "PromoA" };
  const authB = { authorization: "Bearer " + signAccessToken({ sub: userB.id, role: "USER" }), "user-agent": "PromoB" };
  const authC = { authorization: "Bearer " + signAccessToken({ sub: userC.id, role: "USER" }), "user-agent": "PromoC" };

  for (let k = 0; k < 4; k++) {
    await prisma.inventoryItem.create({
      data: { type: "LICENSE", productId: product.id, planId, licenseKey: `KEY-PROMO-${k}` },
    });
  }

  // User A claims the single allowed use of PROMO
  const cartA = await inject(app, { method: "POST", url: "/cart/items", headers: authA, payload: { planId } });
  assert.equal(cartA.statusCode, 201, cartA.body);
  const lineA = cartA.json().id as string;
  const revA = await inject(app, { method: "POST", url: `/cart/items/${lineA}/review`, headers: authA, payload: { code: promoCodeStr } });
  assert.equal(revA.statusCode, 200, revA.body);
  assert.equal(revA.json().invoice.discount, "90000");
  assert.equal(revA.json().invoice.total, "810000");

  const payA = await inject(app, {
    method: "POST",
    url: `/cart/items/${lineA}/pay`,
    headers: authA,
    payload: {
      method: "online",
      code: promoCodeStr,
      subtotal: revA.json().invoice.subtotal,
      total: revA.json().invoice.total,
      revision: revA.json().invoice.revision,
    },
  });
  assert.equal(payA.statusCode, 201, payA.body);
  const orderAId = payA.json().order.id as string;
  assert.equal((await prisma.discountCode.findUniqueOrThrow({ where: { id: dbPromo.id } })).usedCount, 1);

  const orderA = await prisma.order.findUniqueOrThrow({ where: { id: orderAId } });
  const verA = await inject(app, {
    method: "POST",
    url: "/payments/verify",
    payload: { authority: orderA.paymentAuthority, status: "OK" },
  });
  assert.equal(verA.statusCode, 200);
  assert.equal(verA.json().status, "paid");

  // User B is blocked because maxUses (1) is exhausted
  const cartB = await inject(app, { method: "POST", url: "/cart/items", headers: authB, payload: { planId } });
  assert.equal(cartB.statusCode, 201, cartB.body);
  const lineB = cartB.json().id as string;
  const revBExhausted = await inject(app, { method: "POST", url: `/cart/items/${lineB}/review`, headers: authB, payload: { code: promoCodeStr } });
  assert.equal(revBExhausted.statusCode, 400);
  assert.equal(revBExhausted.json().error.code, "DISCOUNT_CODE_EXHAUSTED");

  // Bump maxUses to 2: User A still blocked by perUserLimit=1, User B can claim
  const patchPromo = await inject(app, {
    method: "PATCH",
    url: `/admin/discount-codes/${dbPromo.id}`,
    headers: adminHeaders,
    payload: { maxUses: 2 },
  });
  assert.equal(patchPromo.statusCode, 200, patchPromo.body);

  const cartA2 = await inject(app, { method: "POST", url: "/cart/items", headers: authA, payload: { planId } });
  assert.equal(cartA2.statusCode, 201);
  const revAUsed = await inject(app, {
    method: "POST",
    url: `/cart/items/${cartA2.json().id}/review`,
    headers: authA,
    payload: { code: promoCodeStr },
  });
  assert.equal(revAUsed.statusCode, 400);
  assert.equal(revAUsed.json().error.code, "DISCOUNT_CODE_USED");

  const revB = await inject(app, { method: "POST", url: `/cart/items/${lineB}/review`, headers: authB, payload: { code: promoCodeStr } });
  assert.equal(revB.statusCode, 200);
  const payB = await inject(app, {
    method: "POST",
    url: `/cart/items/${lineB}/pay`,
    headers: authB,
    payload: {
      method: "online",
      code: promoCodeStr,
      subtotal: revB.json().invoice.subtotal,
      total: revB.json().invoice.total,
      revision: revB.json().invoice.revision,
    },
  });
  assert.equal(payB.statusCode, 201, payB.body);
  const orderBId = payB.json().order.id as string;
  assert.equal((await prisma.discountCode.findUniqueOrThrow({ where: { id: dbPromo.id } })).usedCount, 2);

  // User B cancels unpaid order -> redemption released and usedCount drops back to 1 so User C can use it
  const cancelB = await inject(app, {
    method: "POST",
    url: `/orders/${orderBId}/cancel`,
    headers: authB,
    payload: {},
  });
  assert.equal(cancelB.statusCode, 200, cancelB.body);
  assert.equal((await prisma.discountCode.findUniqueOrThrow({ where: { id: dbPromo.id } })).usedCount, 1);
  assert.equal(await prisma.discountRedemption.count({ where: { orderId: orderBId } }), 0);

  const cartC = await inject(app, { method: "POST", url: "/cart/items", headers: authC, payload: { planId } });
  assert.equal(cartC.statusCode, 201);
  const revC = await inject(app, { method: "POST", url: `/cart/items/${cartC.json().id}/review`, headers: authC, payload: { code: promoCodeStr } });
  assert.equal(revC.statusCode, 200);
  assert.equal(revC.json().invoice.total, "810000");

  // Expired code rejected
  const expiredStr = `EXP_${Date.now()}`;
  const expCreate = await inject(app, {
    method: "POST",
    url: "/admin/discount-codes",
    headers: adminHeaders,
    payload: { code: expiredStr, percent: 15, expiresAt: new Date(Date.now() - 60_000).toISOString() },
  });
  assert.equal(expCreate.statusCode, 201);
  const revExpired = await inject(app, {
    method: "POST",
    url: `/cart/items/${cartC.json().id}/review`,
    headers: authC,
    payload: { code: expiredStr },
  });
  assert.equal(revExpired.statusCode, 400);
  assert.equal(revExpired.json().error.code, "INVALID_DISCOUNT_CODE");
  void orderAId;

  // Admin queues, stats extensions & audit-log read endpoints (403 for USER, 200 private no-store for ADMIN)
  const queuesDenied = await inject(app, { method: "GET", url: "/admin/queues", headers: authC });
  assert.equal(queuesDenied.statusCode, 403);
  const queuesOk = await inject(app, { method: "GET", url: "/admin/queues", headers: adminHeaders });
  assert.equal(queuesOk.statusCode, 200, queuesOk.body);
  assert.equal(queuesOk.headers["cache-control"], "private, no-store");
  assert.equal(typeof queuesOk.json().receiptsPending, "number");
  assert.equal(typeof queuesOk.json().invoicesAction, "number");

  const auditDenied = await inject(app, { method: "GET", url: "/admin/audit-logs", headers: authC });
  assert.equal(auditDenied.statusCode, 403);
  const auditOk = await inject(app, {
    method: "GET",
    url: "/admin/audit-logs?entityType=discount_code",
    headers: adminHeaders,
  });
  assert.equal(auditOk.statusCode, 200, auditOk.body);
  assert.equal(auditOk.headers["cache-control"], "private, no-store");
  assert(auditOk.json().items.length >= 1, "Expected discount_code audit log entries");
  assert(auditOk.json().items[0].actor?.email, "Expected resolved admin actor email");

  const statsOk = await inject(app, { method: "GET", url: "/admin/stats", headers: adminHeaders });
  assert.equal(statsOk.statusCode, 200, statsOk.body);
  assert.equal(typeof statsOk.json().actionQueues?.ticketsOpen, "number");
  assert(Array.isArray(statsOk.json().paymentBreakdown30));

  // Admin orders provider & customer filters (keeping strict wildcard rejection on q)
  const walletOrders = await inject(app, {
    method: "GET",
    url: "/admin/orders?provider=WALLET",
    headers: adminHeaders,
  });
  assert.equal(walletOrders.statusCode, 200, walletOrders.body);
  assert(walletOrders.json().items.length >= 1, "Expected WALLET orders");
  assert(
    walletOrders.json().items.every((o: { paymentProvider: string }) => o.paymentProvider === "WALLET"),
  );

  const byCustomer = await inject(app, {
    method: "GET",
    url: `/admin/orders?customer=${encodeURIComponent(buyerEmail)}`,
    headers: adminHeaders,
  });
  assert.equal(byCustomer.statusCode, 200, byCustomer.body);
  assert(byCustomer.json().items.some((o: { id: string }) => o.id === payWallet.json().order.id));

  const badQuery = await inject(app, {
    method: "GET",
    url: "/admin/orders?q=not_a_valid_order",
    headers: adminHeaders,
  });
  assert.equal(badQuery.statusCode, 400);

  console.log("PASS: signup CAPTCHA, reseller tiers, wallet top-ups, wallet checkout, audit logs, reconciliation and DB discount codes");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
