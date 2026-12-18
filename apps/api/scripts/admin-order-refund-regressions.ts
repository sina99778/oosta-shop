// Isolated DB regressions for admin refunds of delivered orders: per-line refunds to the
// customer's wallet or a recorded card transfer, idempotency, concurrency, eligibility,
// customer visibility and the refund report. No gateway, bank or notification is contacted.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { inject } from "light-my-request";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { signAccessToken } from "../src/lib/jwt";

async function main() {
  const app = createApp();
  const stamp = Date.now();
  const startedAt = new Date(stamp - 1000).toISOString();

  const [buyer, admin] = await Promise.all([
    prisma.user.create({
      data: {
        name: "Refund Buyer",
        email: `refund-buyer-${stamp}@example.invalid`,
        passwordHash: "unused",
        role: "USER",
      },
    }),
    prisma.user.create({
      data: {
        name: "Refund Admin",
        email: `refund-admin-${stamp}@example.invalid`,
        passwordHash: "unused",
        role: "ADMIN",
      },
    }),
  ]);
  const buyerHeaders = {
    authorization: "Bearer " + signAccessToken({ sub: buyer.id, role: "USER" }),
    "user-agent": "SyntheticRefundBuyer",
  };
  const adminHeaders = {
    authorization: "Bearer " + signAccessToken({ sub: admin.id, role: "ADMIN" }),
    "user-agent": "SyntheticRefundAdmin",
  };

  const category = await prisma.category.create({
    data: { name: "Refunds", slug: `refunds-${stamp}` },
  });
  const product = await prisma.product.create({
    data: {
      name: "Refund License",
      slug: `refund-license-${stamp}`,
      description: "Synthetic",
      type: "LICENSE",
      categoryId: category.id,
      plans: {
        create: { label: "1 Month", price: "300000.00", currency: "IRR", source: "INTERNAL" },
      },
    },
    include: { plans: true },
  });
  const planId = product.plans[0].id;

  let keySeq = 0;
  async function paidOrder(
    lines: number[],
    overrides: { paymentStatus?: "PAID" | "PENDING"; paymentProvider?: "ZARINPAL" | "SNAPPPAY" } = {},
  ) {
    const status = overrides.paymentStatus ?? "PAID";
    const order = await prisma.order.create({
      data: {
        userId: buyer.id,
        totalAmount: lines.reduce((sum, value) => sum + value, 0),
        paymentStatus: status,
        paymentProvider: overrides.paymentProvider ?? "ZARINPAL",
        paymentRefId: status === "PAID" ? `REF-${stamp}-${++keySeq}` : null,
        paidAt: status === "PAID" ? new Date() : null,
        items: {
          create: lines.map((amount) => ({
            productId: product.id,
            planId,
            quantity: 1,
            unitPrice: amount,
            lineTotal: amount,
          })),
        },
      },
      include: { items: { orderBy: { lineTotal: "desc" } } },
    });
    if (status === "PAID") {
      for (const item of order.items) {
        await prisma.inventoryItem.create({
          data: {
            type: "LICENSE",
            productId: product.id,
            planId,
            licenseKey: `REFUND-KEY-${stamp}-${++keySeq}`,
            status: "SOLD",
            soldAt: new Date(),
            orderItemId: item.id,
          },
        });
      }
    }
    return order;
  }
  const balance = async () =>
    Number(
      (await prisma.user.findUniqueOrThrow({ where: { id: buyer.id } })).walletBalanceIrr,
    );
  const refund = (orderId: string, payload: Record<string, unknown>, headers = adminHeaders) =>
    inject(app, { method: "POST", url: `/admin/orders/${orderId}/refund`, headers, payload });

  // Order A: two delivered lines, 300,000 + 200,000 IRR.
  const orderA = await paidOrder([300000, 200000]);
  const [lineA1, lineA2] = orderA.items;

  // 1. Customers cannot refund or read the refund report.
  const denied = await refund(
    orderA.id,
    { itemIds: [lineA1.id], destination: "WALLET", reason: "customer tries", idempotencyKey: randomUUID() },
    buyerHeaders,
  );
  assert.equal(denied.statusCode, 403, denied.body);
  const deniedReport = await inject(app, {
    method: "GET",
    url: "/admin/refunds",
    headers: buyerHeaders,
  });
  assert.equal(deniedReport.statusCode, 403, deniedReport.body);

  // 2. Validation: reason, idempotency key, item list and the card reference rule.
  for (const payload of [
    { itemIds: [lineA1.id], destination: "WALLET", idempotencyKey: randomUUID() },
    { itemIds: [lineA1.id], destination: "WALLET", reason: "defective", idempotencyKey: "not-a-uuid" },
    { itemIds: [], destination: "WALLET", reason: "defective", idempotencyKey: randomUUID() },
    { itemIds: [lineA1.id], destination: "CARD", reason: "defective", idempotencyKey: randomUUID() },
    {
      itemIds: [lineA1.id],
      destination: "WALLET",
      reference: "BANK-1234",
      reason: "defective",
      idempotencyKey: randomUUID(),
    },
    { itemIds: [lineA1.id], destination: "CASH", reason: "defective", idempotencyKey: randomUUID() },
  ]) {
    const bad = await refund(orderA.id, payload);
    assert.equal(bad.statusCode, 400, `${JSON.stringify(payload)} → ${bad.body}`);
  }
  assert.equal(await balance(), 0, "rejected requests must not move money");

  // 3. Unpaid orders and SnappPay orders are not refundable here.
  const unpaid = await paidOrder([150000], { paymentStatus: "PENDING" });
  const unpaidRes = await refund(unpaid.id, {
    itemIds: [unpaid.items[0].id],
    destination: "WALLET",
    reason: "not delivered",
    idempotencyKey: randomUUID(),
  });
  assert.equal(unpaidRes.statusCode, 409, unpaidRes.body);
  assert.equal(unpaidRes.json().error.code, "ORDER_NOT_REFUNDABLE");
  const snapp = await paidOrder([150000], { paymentProvider: "SNAPPPAY" });
  const snappRes = await refund(snapp.id, {
    itemIds: [snapp.items[0].id],
    destination: "WALLET",
    reason: "installment order",
    idempotencyKey: randomUUID(),
  });
  assert.equal(snappRes.statusCode, 409, snappRes.body);
  assert.equal(snappRes.json().error.code, "USE_SNAPPPAY_ACTIONS");

  // 4. A line from another order is not found.
  const foreign = await refund(orderA.id, {
    itemIds: [unpaid.items[0].id],
    destination: "WALLET",
    reason: "wrong order",
    idempotencyKey: randomUUID(),
  });
  assert.equal(foreign.statusCode, 404, foreign.body);

  // 5. Refund line 1 to the wallet.
  const walletKey = randomUUID();
  const walletPayload = {
    itemIds: [lineA1.id],
    destination: "WALLET",
    reason: "license was revoked",
    idempotencyKey: walletKey,
  };
  const first = await refund(orderA.id, walletPayload);
  assert.equal(first.statusCode, 200, first.body);
  assert.match(String(first.headers["cache-control"]), /no-store/);
  assert.equal(first.json().amountIrr, 300000);
  assert.equal(first.json().paymentStatus, "PAID");
  assert.equal(first.json().replayed, false);
  assert.equal(await balance(), 300000);
  const ledger = await prisma.walletTransaction.findMany({ where: { userId: buyer.id } });
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0].type, "REFUND");
  assert.equal(ledger[0].orderId, orderA.id);
  assert.equal(ledger[0].actorId, admin.id);
  assert.equal(Number(ledger[0].amountIrr), 300000);
  const lineAfter = await prisma.orderItem.findUniqueOrThrow({ where: { id: lineA1.id } });
  assert.equal(Number(lineAfter.refundedAmount), 300000);
  assert.ok(lineAfter.refundedAt);
  // The delivered unit stays SOLD: its credentials were already shown, so it is never resold.
  assert.equal(
    await prisma.inventoryItem.count({ where: { orderItemId: lineA1.id, status: "SOLD" } }),
    1,
  );

  // 6. Replaying the same request does not pay twice; reusing the key for another request fails.
  const replay = await refund(orderA.id, walletPayload);
  assert.equal(replay.statusCode, 200, replay.body);
  assert.equal(replay.json().replayed, true);
  assert.equal(replay.json().id, first.json().id);
  assert.equal(await balance(), 300000);
  const reused = await refund(orderA.id, { ...walletPayload, itemIds: [lineA2.id] });
  assert.equal(reused.statusCode, 409, reused.body);
  assert.equal(reused.json().error.code, "IDEMPOTENCY_KEY_REUSED");

  // 7. A refunded line cannot be refunded again.
  const again = await refund(orderA.id, { ...walletPayload, idempotencyKey: randomUUID() });
  assert.equal(again.statusCode, 409, again.body);
  assert.equal(again.json().error.code, "ITEM_ALREADY_REFUNDED");
  assert.equal(await balance(), 300000);

  // 7b. A refunded line cannot get a replacement unit: the customer would keep both
  // the refund and a working credential.
  const spare = await prisma.inventoryItem.create({
    data: { type: "LICENSE", productId: product.id, planId, licenseKey: `REFUND-SPARE-${stamp}` },
  });
  const replaceRefunded = await inject(app, {
    method: "POST",
    url: `/admin/orders/${orderA.id}/items/${lineA1.id}/replace`,
    headers: adminHeaders,
    payload: { inventoryItemId: (await prisma.inventoryItem.findFirstOrThrow({ where: { orderItemId: lineA1.id } })).id, reason: "defective after refund" },
  });
  assert.equal(replaceRefunded.statusCode, 409, replaceRefunded.body);
  assert.equal(replaceRefunded.json().error.code, "ITEM_ALREADY_REFUNDED");
  assert.equal(
    (await prisma.inventoryItem.findUniqueOrThrow({ where: { id: spare.id } })).status,
    "AVAILABLE",
  );
  await prisma.inventoryItem.delete({ where: { id: spare.id } });

  // 8. The customer sees line 1 refunded without its credentials; line 2 stays delivered.
  const customerView = await inject(app, {
    method: "GET",
    url: `/orders/${orderA.id}`,
    headers: buyerHeaders,
  });
  assert.equal(customerView.statusCode, 200, customerView.body);
  const viewItems = customerView.json().order.items as {
    id: string;
    deliveryStatus: string;
    credentials: unknown[];
  }[];
  const view1 = viewItems.find((item) => item.id === lineA1.id)!;
  const view2 = viewItems.find((item) => item.id === lineA2.id)!;
  assert.equal(view1.deliveryStatus, "REFUNDED");
  assert.equal(view1.credentials.length, 0);
  assert.equal(view2.deliveryStatus, "DELIVERED");
  assert.equal(view2.credentials.length, 1);
  const customerRefunds = customerView.json().order.refunds as Record<string, unknown>[];
  assert.equal(customerRefunds.length, 1);
  assert.equal(customerRefunds[0].amountIrr, 300000);
  assert.equal(customerRefunds[0].destination, "WALLET");
  assert.equal(customerRefunds[0].reason, undefined, "the internal reason stays private");

  // 9. Refund line 2 as a recorded card transfer: no wallet movement, order fully refunded.
  const card = await refund(orderA.id, {
    itemIds: [lineA2.id],
    destination: "CARD",
    reference: "PAYA-778899",
    reason: "customer asked for bank transfer",
    idempotencyKey: randomUUID(),
  });
  assert.equal(card.statusCode, 200, card.body);
  assert.equal(card.json().amountIrr, 200000);
  assert.equal(card.json().paymentStatus, "REFUNDED");
  assert.equal(await balance(), 300000);
  const orderAfter = await prisma.order.findUniqueOrThrow({ where: { id: orderA.id } });
  assert.equal(orderAfter.paymentStatus, "REFUNDED");
  const fullyRefunded = await refund(orderA.id, {
    itemIds: [lineA1.id],
    destination: "WALLET",
    reason: "late retry",
    idempotencyKey: randomUUID(),
  });
  assert.equal(fullyRefunded.statusCode, 409, fullyRefunded.body);
  assert.equal(fullyRefunded.json().error.code, "ORDER_NOT_REFUNDABLE");

  // 10. Concurrent refunds of the same line credit the wallet exactly once.
  const orderB = await paidOrder([120000]);
  const racers = await Promise.all(
    Array.from({ length: 5 }, () =>
      refund(orderB.id, {
        itemIds: [orderB.items[0].id],
        destination: "WALLET",
        reason: "double click race",
        idempotencyKey: randomUUID(),
      }),
    ),
  );
  assert.equal(racers.filter((res) => res.statusCode === 200).length, 1, racers.map((r) => r.body).join("\n"));
  assert.ok(racers.every((res) => res.statusCode === 200 || res.statusCode === 409));
  assert.equal(await balance(), 420000);

  // 11. Admin order detail lists the refunds with the internal reason and actor.
  const detail = await inject(app, {
    method: "GET",
    url: `/admin/orders/${orderA.id}`,
    headers: adminHeaders,
  });
  assert.equal(detail.statusCode, 200, detail.body);
  const detailRefunds = detail.json().order.refunds as Record<string, unknown>[];
  assert.equal(detailRefunds.length, 2);
  assert.ok(detailRefunds.some((row) => row.destination === "CARD" && row.reference === "PAYA-778899"));
  assert.ok(detailRefunds.every((row) => (row.actor as { name: string }).name === "Refund Admin"));
  const activity = await inject(app, {
    method: "GET",
    url: `/admin/orders/${orderA.id}/activity`,
    headers: adminHeaders,
  });
  assert.equal(
    (activity.json().items as { action: string }[]).filter((row) => row.action === "order.refund").length,
    2,
  );

  // 12. The refund report filters and totals.
  const report = await inject(app, {
    method: "GET",
    url: `/admin/refunds?from=${encodeURIComponent(startedAt)}`,
    headers: adminHeaders,
  });
  assert.equal(report.statusCode, 200, report.body);
  assert.match(String(report.headers["cache-control"]), /no-store/);
  const body = report.json();
  assert.equal(body.pagination.total, 3);
  assert.equal(body.totals.walletIrr, 420000);
  assert.equal(body.totals.cardIrr, 200000);
  assert.equal(body.items[0].order.id, orderB.id, "newest first");
  assert.equal(body.items[0].user.name, "Refund Buyer");
  const cardOnly = await inject(app, {
    method: "GET",
    url: `/admin/refunds?from=${encodeURIComponent(startedAt)}&destination=CARD`,
    headers: adminHeaders,
  });
  assert.equal(cardOnly.json().pagination.total, 1);
  assert.equal(cardOnly.json().totals.cardIrr, 200000);
  assert.equal(cardOnly.json().totals.walletIrr, 0);
  const badFilter = await inject(app, {
    method: "GET",
    url: "/admin/refunds?destination=CASH",
    headers: adminHeaders,
  });
  assert.equal(badFilter.statusCode, 400, badFilter.body);

  console.log(
    "PASS: admin refunds — wallet and recorded card refunds per line, idempotency, concurrency, eligibility, customer view and report",
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
