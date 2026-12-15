// Isolated DB regressions for custom invoices, FX rate endpoint, and multi-gateway settlement.
import assert from "node:assert/strict";
import { inject } from "light-my-request";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { signAccessToken } from "../src/lib/jwt";
import { reconcileOnlinePayables } from "../src/modules/payments/payable-recovery";
import { FX_SETTING_KEY } from "../src/modules/suppliers/fx.service";

const ONE_BY_ONE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

function multipartReceipt(boundary: string, fileBuf: Buffer, reference: string, token?: string) {
  const chunks: Buffer[] = [];
  const addField = (name: string, val: string) => {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${val}\r\n`,
        "utf8",
      ),
    );
  };
  addField("reference", reference);
  if (token) addField("token", token);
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
  const app = createApp();
  const [customer, otherCustomer, admin] = await Promise.all(
    ["USER", "USER", "ADMIN"].map((role, i) =>
      prisma.user.create({
        data: {
          name: `FX User ${i}`,
          email: `fx-inv-${i}-${Date.now()}@example.invalid`,
          passwordHash: "unused",
          role: role as "USER" | "ADMIN",
        },
      }),
    ),
  );

  const auth = (user: { id: string; role: string }) => ({
    authorization: "Bearer " + signAccessToken({ sub: user.id, role: user.role as "USER" }),
    "user-agent": "SyntheticTestBrowser",
  });

  // 1. Seed synthetic live Navasan state (USD + EUR) and verify public /currency-payment/rates
  const nowIso = new Date().toISOString();
  await prisma.siteSetting.upsert({
    where: { key: FX_SETTING_KEY },
    create: {
      key: FX_SETTING_KEY,
      value: JSON.stringify({
        createdAt: nowIso,
        expiresAt: new Date(Date.now() + 30 * 86400_000).toISOString(),
        attempts: [nowIso],
        blocked: false,
        lastError: null,
        snapshot: {
          fetchedAt: nowIso,
          rates: {
            USD: { irr: "1000000", updatedAt: nowIso },
            EUR: { irr: "1100000", updatedAt: nowIso },
          },
        },
      }),
    },
    update: {
      value: JSON.stringify({
        createdAt: nowIso,
        expiresAt: new Date(Date.now() + 30 * 86400_000).toISOString(),
        attempts: [nowIso],
        blocked: false,
        lastError: null,
        snapshot: {
          fetchedAt: nowIso,
          rates: {
            USD: { irr: "1000000", updatedAt: nowIso },
            EUR: { irr: "1100000", updatedAt: nowIso },
          },
        },
      }),
    },
  });

  const ratesRes = await inject(app, { method: "GET", url: "/currency-payment/rates" });
  assert.equal(ratesRes.statusCode, 200);
  assert.equal(ratesRes.json().available, true);
  assert.equal(ratesRes.json().currencies.USD.toman, 100_000);
  assert.equal(ratesRes.json().currencies.EUR.toman, 110_000);

  // 2. Non-admin cannot issue invoices
  const forbiddenCreate = await inject(app, {
    method: "POST",
    url: "/admin/invoices",
    headers: auth(customer),
    payload: { title: "Unauthorized", amountToman: 50000 },
  });
  assert.equal(forbiddenCreate.statusCode, 403);

  for (const [amount, foreign, status] of [[2200001,20,409],[2200000,20.001,400]] as const) {
    const bad = await inject(app, {method:"POST",url:"/admin/invoices",headers:auth(admin),
      payload:{title:"Invalid FX quote",amountToman:amount,foreignCurrency:"USD",foreignAmount:foreign}});
    assert.equal(bad.statusCode,status);
  }

  // 3. Admin issues an FX invoice; verify token & ownership access control
  const createRes = await inject(app, {
    method: "POST",
    url: "/admin/invoices",
    headers: auth(admin),
    payload: {
      title: "Hetzner Cloud Payment",
      amountToman: 2_200_000,
      foreignCurrency: "USD",
      foreignAmount: 20,
      targetSiteUrl: "https://console.hetzner.cloud",
      customerName: "Ali",
      expiresInHours: 24,
    },
  });
  assert.equal(createRes.statusCode, 201, createRes.body);
  const inv1 = createRes.json().invoice;
  assert(inv1.code.startsWith("INV-"));
  assert(inv1.accessToken);
  assert.equal(inv1.feeForeign, 2);

  // Unauthenticated without token -> 404
  assert.equal(
    (await inject(app, { method: "GET", url: `/invoices/${inv1.code}` })).statusCode,
    404,
  );
  // Wrong token -> 404
  assert.equal(
    (await inject(app, { method: "GET", url: `/invoices/${inv1.code}?t=wrong` })).statusCode,
    404,
  );
  // Unrelated logged-in user without token -> 404
  assert.equal(
    (
      await inject(app, {
        method: "GET",
        url: `/invoices/${inv1.code}`,
        headers: auth(otherCustomer),
      })
    ).statusCode,
    404,
  );
  // Valid token access -> 200 with private, no-store cache header and no accessToken leak
  const validFetch = await inject(app, {
    method: "GET",
    url: `/invoices/${inv1.code}?t=${inv1.accessToken}`,
  });
  assert.equal(validFetch.statusCode, 200);
  assert.equal(validFetch.headers["cache-control"], "private, no-store");
  assert.equal(validFetch.json().invoice.accessToken, undefined);

  // 4. Online (mock) payment -> verify -> PAID -> double-pay blocked -> admin completes
  const payOnline = await inject(app, {
    method: "POST",
    url: `/invoices/${inv1.code}/pay`,
    payload: { method: "online", token: inv1.accessToken },
  });
  assert.equal(payOnline.statusCode, 200, payOnline.body);
  const redirectUrl = new URL(payOnline.json().redirectUrl);
  const authority = redirectUrl.searchParams.get("Authority");
  assert(authority);

  const verify1 = await inject(app, {
    method: "POST",
    url: "/payments/verify",
    payload: { authority, status: "OK" },
  });
  assert.equal(verify1.statusCode, 200);
  assert.equal(verify1.json().status, "paid");
  assert.equal(verify1.json().invoiceCode, inv1.code);

  // Idempotent re-verify
  const verify2 = await inject(app, {
    method: "POST",
    url: "/payments/verify",
    payload: { authority, status: "OK" },
  });
  assert.equal(verify2.statusCode, 200);
  assert.equal(verify2.json().status, "paid");

  // Double-pay blocked
  const payAgain = await inject(app, {
    method: "POST",
    url: `/invoices/${inv1.code}/pay`,
    payload: { method: "online", token: inv1.accessToken },
  });
  assert.equal(payAgain.statusCode, 409);

  // Admin marks FX completed
  const completeRes = await inject(app, {
    method: "POST",
    url: `/admin/invoices/${inv1.id}/complete`,
    headers: auth(admin),
    payload: { fulfillmentNote: "Paid via Visa #4821" },
  });
  assert.equal(completeRes.statusCode, 200);
  assert.equal(completeRes.json().invoice.status, "COMPLETED");
  assert.equal(completeRes.json().invoice.fulfillmentNote, "Paid via Visa #4821");

  // 5. Card-to-card receipt upload -> reject -> re-upload -> approve -> cancel guard
  const inv2Res = await inject(app, {
    method: "POST",
    url: "/admin/invoices",
    headers: auth(admin),
    payload: {
      title: "Custom Toman Invoice",
      amountToman: 500_000,
      userId: customer.id,
    },
  });
  assert.equal(inv2Res.statusCode, 201);
  const inv2 = inv2Res.json().invoice;

  // Linked user can list their own invoices
  const myInvRes = await inject(app, {
    method: "GET",
    url: "/invoices/my",
    headers: auth(customer),
  });
  assert.equal(myInvRes.statusCode, 200);
  assert(myInvRes.json().invoices.some((row: { code: string }) => row.code === inv2.code));

  // The list applies the same lazy expiry as the single-invoice view.
  const staleInv = (
    await inject(app, {
      method: "POST",
      url: "/admin/invoices",
      headers: auth(admin),
      payload: { title: "Stale linked invoice", amountToman: 120_000, userId: customer.id },
    })
  ).json().invoice;
  await prisma.customInvoice.update({
    where: { id: staleInv.id },
    data: { expiresAt: new Date(Date.now() - 60_000) },
  });
  const myAfterExpiry = await inject(app, {
    method: "GET",
    url: "/invoices/my",
    headers: auth(customer),
  });
  const staleRow = myAfterExpiry
    .json()
    .invoices.find((row: { code: string }) => row.code === staleInv.code);
  assert.equal(staleRow?.status, "EXPIRED");
  assert.equal(
    (await prisma.customInvoice.findUniqueOrThrow({ where: { id: staleInv.id } })).status,
    "EXPIRED",
  );

  const boundary1 = "----OostaInvBoundary1";
  const upload1 = await inject(app, {
    method: "POST",
    url: `/invoices/${inv2.code}/receipt`,
    headers: {
      ...auth(customer),
      "content-type": `multipart/form-data; boundary=${boundary1}`,
    },
    payload: multipartReceipt(boundary1, ONE_BY_ONE_PNG, "REF111"),
  });
  assert.equal(upload1.statusCode, 201, upload1.body);
  const r1Id = upload1.json().receiptId;

  // Admin can fetch receipt image and reject it
  const imgRes = await inject(app, {
    method: "GET",
    url: `/admin/invoices/${inv2.id}/receipts/${r1Id}/image`,
    headers: auth(admin),
  });
  assert.equal(imgRes.statusCode, 200);
  assert.equal(imgRes.headers["content-type"], "image/png");

  const rejectRes = await inject(app, {
    method: "POST",
    url: `/admin/invoices/${inv2.id}/receipts/${r1Id}/reject`,
    headers: auth(admin),
    payload: { note: "Blurry screenshot" },
  });
  assert.equal(rejectRes.statusCode, 200);
  assert.equal(rejectRes.json().invoice.status, "PENDING");

  // Re-upload and approve -> PAID
  const boundary2 = "----OostaInvBoundary2";
  const upload2 = await inject(app, {
    method: "POST",
    url: `/invoices/${inv2.code}/receipt`,
    headers: {
      ...auth(customer),
      "content-type": `multipart/form-data; boundary=${boundary2}`,
    },
    payload: multipartReceipt(boundary2, ONE_BY_ONE_PNG, "REF222"),
  });
  assert.equal(upload2.statusCode, 201);
  const r2Id = upload2.json().receiptId;

  const approveRes = await inject(app, {
    method: "POST",
    url: `/admin/invoices/${inv2.id}/receipts/${r2Id}/approve`,
    headers: auth(admin),
    payload: { note: "Verified" },
  });
  assert.equal(approveRes.statusCode, 200);
  assert.equal(approveRes.json().invoice.status, "PAID");

  // Paid invoice cannot be cancelled
  assert.equal(
    (
      await inject(app, {
        method: "POST",
        url: `/admin/invoices/${inv2.id}/cancel`,
        headers: auth(admin),
      })
    ).statusCode,
    409,
  );

  // 6. Cancel a pending invoice and verify payment is blocked
  const inv3 = (
    await inject(app, {
      method: "POST",
      url: "/admin/invoices",
      headers: auth(admin),
      payload: { title: "Cancelled Invoice", amountToman: 100_000 },
    })
  ).json().invoice;
  const cancelRes = await inject(app, {
    method: "POST",
    url: `/admin/invoices/${inv3.id}/cancel`,
    headers: auth(admin),
  });
  assert.equal(cancelRes.statusCode, 200);
  assert.equal(cancelRes.json().invoice.status, "CANCELLED");
  assert.equal(
    (
      await inject(app, {
        method: "POST",
        url: `/invoices/${inv3.code}/pay`,
        payload: { method: "online", token: inv3.accessToken },
      })
    ).statusCode,
    409,
  );

  // 7. I2: Audit logs must attribute invoice admin mutations with actorId and actorType
  const invAuditRows = await prisma.auditLog.findMany({
    where: { entityType: "custom_invoice", entityId: { in: [inv1.id, inv2.id, inv3.id] } },
    orderBy: { createdAt: "asc" },
  });
  for (const [entityId, expectedAction] of [
    [inv1.id, "invoice.create"],
    [inv1.id, "invoice.complete"],
    [inv2.id, "invoice.receipt.reject"],
    [inv2.id, "invoice.receipt.approve"],
    [inv3.id, "invoice.cancel"],
  ] as const) {
    const match = invAuditRows.find(
      (row) => row.entityId === entityId && row.action === expectedAction,
    );
    assert(match, `Missing audit log ${expectedAction} for invoice ${entityId}`);
    assert.equal(match.actorId, admin.id);
    assert.equal(match.actorType, "ADMIN");
  }

  // 8. I1: Online payment reconciliation for abandoned/closed browser invoices & late-paid expired invoices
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

    let invSeq = 0;
    const inquiryState = "PAID";
    globalThis.fetch = async (input) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname.endsWith("/request.json")) {
        return Response.json({
          data: { code: 100, authority: "INVAUTH" + String(++invSeq).padStart(29, "0") },
        });
      }
      if (pathname.endsWith("/inquiry.json")) {
        return Response.json({ data: { code: 100, status: inquiryState } });
      }
      assert(pathname.endsWith("/verify.json"));
      return Response.json({ data: { code: 100, ref_id: 990000 + invSeq } });
    };

    const invRec = (
      await inject(app, {
        method: "POST",
        url: "/admin/invoices",
        headers: auth(admin),
        payload: { title: "Reconcile FX Invoice", amountToman: 120_000 },
      })
    ).json().invoice;
    const payRec = await inject(app, {
      method: "POST",
      url: `/invoices/${invRec.code}/pay`,
      payload: { method: "online", token: invRec.accessToken },
    });
    assert.equal(payRec.statusCode, 200, payRec.body);

    const reconcileNow = new Date(Date.now() + 5 * 60_000);
    await reconcileOnlinePayables(reconcileNow);

    const invRecAfter = await prisma.customInvoice.findUniqueOrThrow({ where: { id: invRec.id } });
    assert.equal(invRecAfter.status, "PAID");
    assert.equal(invRecAfter.paymentRefId, "990001");

    // Late-paid expired invoice is verified & flagged for admin review with audit log
    const invLate = (
      await inject(app, {
        method: "POST",
        url: "/admin/invoices",
        headers: auth(admin),
        payload: { title: "Expired Late FX Invoice", amountToman: 150_000 },
      })
    ).json().invoice;
    const payLate = await inject(app, {
      method: "POST",
      url: `/invoices/${invLate.code}/pay`,
      payload: { method: "online", token: invLate.accessToken },
    });
    assert.equal(payLate.statusCode, 200, payLate.body);

    await prisma.customInvoice.update({
      where: { id: invLate.id },
      data: { status: "EXPIRED", updatedAt: new Date(Date.now() - 10 * 60_000) },
    });

    await reconcileOnlinePayables(reconcileNow);

    const invLateAfter = await prisma.customInvoice.findUniqueOrThrow({
      where: { id: invLate.id },
    });
    assert.equal(invLateAfter.status, "EXPIRED");
    assert.equal(invLateAfter.paymentRefId, "990002");
    assert.ok(invLateAfter.paidAt);
    assert.equal(
      (invLateAfter.paymentMetadata as Record<string, unknown> | null)?.latePaymentReviewRequired,
      true,
    );
    const lateAudit = await prisma.auditLog.findFirst({
      where: { entityType: "custom_invoice", entityId: invLate.id, action: "invoice.late_payment" },
    });
    assert(lateAudit, "Expected invoice.late_payment audit log entry");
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

  console.log("PASS: custom invoices, FX rates, access control, gateways, audit logs and reconciliation");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
