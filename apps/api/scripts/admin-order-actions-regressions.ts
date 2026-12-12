// Isolated DB regressions for admin order actions: gateway-checked cancel, gateway-verified
// payment confirmation, defective unit replacement, internal order notes and activity.
// Zarinpal is a synthetic fetch stub; no real gateway is contacted.
import assert from "node:assert/strict";
import { inject } from "light-my-request";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { signAccessToken } from "../src/lib/jwt";

async function main() {
  const app = createApp();
  const stamp = Date.now();
  const settingKeys = ["pay.provider", "pay.zarinpalMerchantId"];
  const prevSettings = await prisma.siteSetting.findMany({ where: { key: { in: settingKeys } } });
  const realFetch = globalThis.fetch;

  let seq = 0;
  let inquiryState = "PENDING";
  let verifyCalls = 0;
  globalThis.fetch = async (input) => {
    const pathname = new URL(String(input)).pathname;
    if (pathname.endsWith("/request.json")) {
      return Response.json({
        data: { code: 100, authority: "A" + String(stamp).slice(-6) + String(++seq).padStart(29, "0") },
      });
    }
    if (pathname.endsWith("/inquiry.json")) {
      return Response.json({ data: { code: 100, status: inquiryState } });
    }
    if (pathname.endsWith("/verify.json")) {
      verifyCalls += 1;
      return Response.json({ data: { code: 100, ref_id: 770000 + verifyCalls } });
    }
    throw new Error(`Unexpected fetch in admin order regression: ${String(input)}`);
  };

  try {
    for (const [key, value] of [
      ["pay.provider", "zarinpal"],
      ["pay.zarinpalMerchantId", "11111111-1111-4111-8111-111111111111"],
    ]) {
      await prisma.siteSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
    }

    const [buyer, admin] = await Promise.all([
      prisma.user.create({
        data: {
          name: "Order Buyer",
          email: `order-buyer-${stamp}@example.invalid`,
          passwordHash: "unused",
          role: "USER",
        },
      }),
      prisma.user.create({
        data: {
          name: "Order Admin",
          email: `order-admin-${stamp}@example.invalid`,
          passwordHash: "unused",
          role: "ADMIN",
        },
      }),
    ]);
    const buyerHeaders = {
      authorization: "Bearer " + signAccessToken({ sub: buyer.id, role: "USER" }),
      "user-agent": "SyntheticBuyer",
    };
    const adminHeaders = {
      authorization: "Bearer " + signAccessToken({ sub: admin.id, role: "ADMIN" }),
      "user-agent": "SyntheticOrderAdmin",
    };

    const category = await prisma.category.create({
      data: { name: "Order Actions", slug: `order-actions-${stamp}` },
    });
    const product = await prisma.product.create({
      data: {
        name: "Order Action License",
        slug: `order-action-${stamp}`,
        description: "Synthetic",
        type: "LICENSE",
        categoryId: category.id,
        plans: {
          create: { label: "1 Month", price: "500000.00", currency: "IRR", source: "INTERNAL" },
        },
      },
      include: { plans: true },
    });
    const planId = product.plans[0].id;
    for (let i = 0; i < 3; i++) {
      await prisma.inventoryItem.create({
        data: { type: "LICENSE", productId: product.id, planId, licenseKey: `ORD-KEY-${stamp}-${i}` },
      });
    }
    const available = () =>
      prisma.inventoryItem.count({ where: { planId, status: "AVAILABLE" } });

    async function startOnlineOrder() {
      const add = await inject(app, {
        method: "POST",
        url: "/cart/items",
        headers: buyerHeaders,
        payload: { planId },
      });
      assert.equal(add.statusCode, 201, add.body);
      const lineId = add.json().id as string;
      const review = await inject(app, {
        method: "POST",
        url: `/cart/items/${lineId}/review`,
        headers: buyerHeaders,
        payload: {},
      });
      assert.equal(review.statusCode, 200, review.body);
      const invoice = review.json().invoice;
      const pay = await inject(app, {
        method: "POST",
        url: `/cart/items/${lineId}/pay`,
        headers: buyerHeaders,
        payload: {
          method: "online",
          subtotal: invoice.subtotal,
          total: invoice.total,
          revision: invoice.revision,
        },
      });
      assert.equal(pay.statusCode, 201, pay.body);
      return pay.json().order.id as string;
    }

    const post = (url: string, payload: unknown, headers = adminHeaders) =>
      inject(app, { method: "POST", url, headers, payload: payload as Record<string, unknown> });

    // ── Order A: paid at the gateway but the browser never came back ──────────
    const orderA = await startOnlineOrder();
    assert.equal(await available(), 2);

    // 1. Customers cannot use admin order actions.
    for (const [url, payload] of [
      [`/admin/orders/${orderA}/cancel`, { reason: "customer tries" }],
      [`/admin/orders/${orderA}/check-payment`, {}],
    ] as const) {
      const res = await post(url, payload, buyerHeaders);
      assert.equal(res.statusCode, 403, `${url} ${res.body}`);
    }
    const noteDenied = await inject(app, {
      method: "PATCH",
      url: `/admin/orders/${orderA}/note`,
      headers: buyerHeaders,
      payload: { note: "x" },
    });
    assert.equal(noteDenied.statusCode, 403, noteDenied.body);

    // 2. Cancel needs a reason.
    const noReason = await post(`/admin/orders/${orderA}/cancel`, {});
    assert.equal(noReason.statusCode, 400, noReason.body);

    // 3. Cancel is refused when the gateway reports the payment as paid.
    inquiryState = "PAID";
    const paidCancel = await post(`/admin/orders/${orderA}/cancel`, { reason: "مشتری انصراف داد" });
    assert.equal(paidCancel.statusCode, 409, paidCancel.body);
    assert.equal(paidCancel.json().error.code, "ORDER_PAID_AT_GATEWAY");
    // 4. ...and when the gateway cannot confirm the outcome.
    inquiryState = "IN_BANK";
    const unknownCancel = await post(`/admin/orders/${orderA}/cancel`, { reason: "مشتری انصراف داد" });
    assert.equal(unknownCancel.statusCode, 409, unknownCancel.body);
    assert.equal(unknownCancel.json().error.code, "PAYMENT_UNCONFIRMED");
    let rowA = await prisma.order.findUniqueOrThrow({ where: { id: orderA } });
    assert.equal(rowA.paymentStatus, "PENDING");
    assert.equal(await available(), 2);

    // 5. Check-payment while the gateway has no paid outcome leaves the order untouched.
    const notYet = await post(`/admin/orders/${orderA}/check-payment`, {});
    assert.equal(notYet.statusCode, 200, notYet.body);
    assert.equal(notYet.json().result, "not_paid");
    assert.equal(notYet.json().gatewayStatus, "IN_BANK");
    assert.equal(verifyCalls, 0);

    // 6. Check-payment confirms through the gateway's own verify and delivers.
    inquiryState = "PAID";
    const confirm = await post(`/admin/orders/${orderA}/check-payment`, {});
    assert.equal(confirm.statusCode, 200, confirm.body);
    assert.equal(confirm.json().result, "paid");
    assert.equal(verifyCalls, 1);
    rowA = await prisma.order.findUniqueOrThrow({ where: { id: orderA } });
    assert.equal(rowA.paymentStatus, "PAID");
    assert.equal(rowA.paymentRefId, "770001");
    assert(
      await prisma.auditLog.findFirst({
        where: { action: "order.payment_check", entityId: orderA, actorId: admin.id },
      }),
    );
    // A second check on a paid order is refused and never re-verifies.
    const again = await post(`/admin/orders/${orderA}/check-payment`, {});
    assert.equal(again.statusCode, 409, again.body);
    assert.equal(again.json().error.code, "ORDER_NOT_PENDING");
    assert.equal(verifyCalls, 1);
    // A paid order cannot be cancelled here.
    const cancelPaid = await post(`/admin/orders/${orderA}/cancel`, { reason: "too late" });
    assert.equal(cancelPaid.statusCode, 409, cancelPaid.body);
    assert.equal(cancelPaid.json().error.code, "ORDER_CANNOT_CANCEL");

    // ── Order B: abandoned at the gateway ─────────────────────────────────────
    const orderB = await startOnlineOrder();
    assert.equal(await available(), 1);
    inquiryState = "FAILED";
    const cancelB = await post(`/admin/orders/${orderB}/cancel`, { reason: "پرداخت ناموفق بود" });
    assert.equal(cancelB.statusCode, 200, cancelB.body);
    assert.equal(cancelB.json().paymentStatus, "EXPIRED");
    const rowB = await prisma.order.findUniqueOrThrow({ where: { id: orderB } });
    assert.equal(rowB.paymentStatus, "EXPIRED");
    const metaB = rowB.paymentMetadata as Record<string, unknown>;
    assert.equal((metaB.adminCancel as Record<string, unknown>).reason, "پرداخت ناموفق بود");
    assert.equal(await available(), 2, "Cancelled order must release its reserved unit");
    assert(
      await prisma.auditLog.findFirst({
        where: { action: "order.admin_cancel", entityId: orderB, actorId: admin.id },
      }),
    );
    const cancelTwice = await post(`/admin/orders/${orderB}/cancel`, { reason: "again" });
    assert.equal(cancelTwice.statusCode, 409, cancelTwice.body);

    // ── Replace a defective delivered unit on order A ─────────────────────────
    const itemA = await prisma.orderItem.findFirstOrThrow({
      where: { orderId: orderA },
      include: { fulfilledItems: true },
    });
    const oldUnit = itemA.fulfilledItems[0];
    assert.equal(oldUnit.status, "SOLD");
    const replaceUrl = `/admin/orders/${orderA}/items/${itemA.id}/replace`;

    const replaceDenied = await post(
      replaceUrl,
      { inventoryItemId: oldUnit.id, reason: "اکانت کار نمی‌کند" },
      buyerHeaders,
    );
    assert.equal(replaceDenied.statusCode, 403, replaceDenied.body);
    const replaceNoReason = await post(replaceUrl, { inventoryItemId: oldUnit.id });
    assert.equal(replaceNoReason.statusCode, 400, replaceNoReason.body);
    // A unit that does not belong to this item is refused.
    const foreign = await prisma.inventoryItem.findFirstOrThrow({
      where: { planId, status: "AVAILABLE" },
    });
    const wrongUnit = await post(replaceUrl, { inventoryItemId: foreign.id, reason: "wrong unit" });
    assert.equal(wrongUnit.statusCode, 404, wrongUnit.body);
    // A replacement on an unpaid order is refused.
    const unpaidReplace = await post(
      `/admin/orders/${orderB}/items/${(await prisma.orderItem.findFirstOrThrow({ where: { orderId: orderB } })).id}/replace`,
      { inventoryItemId: oldUnit.id, reason: "unpaid" },
    );
    assert.equal(unpaidReplace.statusCode, 409, unpaidReplace.body);

    const replaced = await post(replaceUrl, { inventoryItemId: oldUnit.id, reason: "اکانت کار نمی‌کند" });
    assert.equal(replaced.statusCode, 200, replaced.body);
    const oldAfter = await prisma.inventoryItem.findUniqueOrThrow({ where: { id: oldUnit.id } });
    assert.equal(oldAfter.orderItemId, null, "Defective unit is detached from the order");
    assert.equal(oldAfter.status, "SOLD", "Defective unit is never resold");
    const newUnits = await prisma.inventoryItem.findMany({ where: { orderItemId: itemA.id } });
    assert.equal(newUnits.length, 1);
    assert.notEqual(newUnits[0].id, oldUnit.id);
    assert.equal(newUnits[0].status, "SOLD");
    assert.equal(await available(), 1);
    // The customer's vault now shows only the replacement credential.
    const vault = await inject(app, { method: "GET", url: `/orders/${orderA}`, headers: buyerHeaders });
    assert.equal(vault.statusCode, 200, vault.body);
    const vaultText = JSON.stringify(vault.json());
    assert(vaultText.includes(newUnits[0].licenseKey!));
    assert(!vaultText.includes(oldUnit.licenseKey!));
    assert(
      await prisma.auditLog.findFirst({
        where: { action: "order.item_replace", entityId: orderA, actorId: admin.id },
      }),
    );
    // The detached unit cannot be "replaced" again.
    const replaceOld = await post(replaceUrl, { inventoryItemId: oldUnit.id, reason: "again" });
    assert.equal(replaceOld.statusCode, 404, replaceOld.body);

    // Out of stock: the current unit stays attached and nothing changes.
    await prisma.inventoryItem.updateMany({
      where: { planId, status: "AVAILABLE" },
      data: { status: "SOLD" },
    });
    const noStock = await post(replaceUrl, { inventoryItemId: newUnits[0].id, reason: "no stock" });
    assert.equal(noStock.statusCode, 409, noStock.body);
    assert.equal(noStock.json().error.code, "OUT_OF_STOCK");
    const stillAttached = await prisma.inventoryItem.findUniqueOrThrow({
      where: { id: newUnits[0].id },
    });
    assert.equal(stillAttached.orderItemId, itemA.id);

    // ── Internal note and activity ─────────────────────────────────────────────
    const note = await inject(app, {
      method: "PATCH",
      url: `/admin/orders/${orderA}/note`,
      headers: adminHeaders,
      payload: { note: "اکانت یک بار تعویض شد؛ در صورت تکرار به تأمین‌کننده اطلاع داده شود." },
    });
    assert.equal(note.statusCode, 200, note.body);
    const tooLong = await inject(app, {
      method: "PATCH",
      url: `/admin/orders/${orderA}/note`,
      headers: adminHeaders,
      payload: { note: "x".repeat(2001) },
    });
    assert.equal(tooLong.statusCode, 400, tooLong.body);
    const detail = await inject(app, { method: "GET", url: `/admin/orders/${orderA}`, headers: adminHeaders });
    assert.equal(detail.statusCode, 200, detail.body);
    assert.equal(
      detail.json().order.adminNote,
      "اکانت یک بار تعویض شد؛ در صورت تکرار به تأمین‌کننده اطلاع داده شود.",
    );
    const deliveredUnits = detail.json().order.items[0].units as { id: string; status: string }[];
    assert.deepEqual(deliveredUnits.map((u) => u.id), [newUnits[0].id]);
    assert.equal(JSON.stringify(detail.json()).includes(newUnits[0].licenseKey!), false);
    // The customer never sees the internal note.
    const buyerView = await inject(app, { method: "GET", url: `/orders/${orderA}`, headers: buyerHeaders });
    assert.equal(JSON.stringify(buyerView.json()).includes("تأمین‌کننده اطلاع"), false);

    const activity = await inject(app, {
      method: "GET",
      url: `/admin/orders/${orderA}/activity`,
      headers: adminHeaders,
    });
    assert.equal(activity.statusCode, 200, activity.body);
    const actions = (activity.json().items as { action: string }[]).map((item) => item.action);
    assert.equal(actions[0], "order.note.update");
    assert(actions.includes("order.item_replace"));
    assert(actions.includes("order.payment_check"));
    assert.equal(activity.json().items[0].actor.name, "Order Admin");

    console.log(
      "PASS: admin order actions — gateway-checked cancel, verified payment check, unit replacement, notes and activity",
    );
  } finally {
    globalThis.fetch = realFetch;
    await prisma.siteSetting.deleteMany({ where: { key: { in: settingKeys } } });
    for (const row of prevSettings) {
      await prisma.siteSetting.upsert({
        where: { key: row.key },
        create: { key: row.key, value: row.value },
        update: { value: row.value },
      });
    }
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
