/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
require("tsx/cjs");

const {
  buildSnappPayCartPayload,
  generateSnappPayTransactionId,
  verifyAndSettleSnappPay,
} = require("../apps/api/src/modules/payments/snapppay.ts");

async function main() {
  // 1. transactionId format: 5..10 chars, includes letters for 10 chars
  for (let i = 0; i < 10; i++) {
    const txId = generateSnappPayTransactionId();
    assert.match(txId, /^[A-Z0-9]{5,10}$/);
    assert(/[A-Z]/.test(txId), "transactionId must contain letters");
  }

  // 2. SnappPay cart formula: single item, multi-item, discount
  const payload = buildSnappPayCartPayload({
    cartId: 7,
    items: [
      { id: 1, name: "ChatGPT Plus", category: "AI Tools", amountIrr: 600_000, count: 1 },
      { id: 2, name: "Midjourney Pro", category: "Design", amountIrr: 200_000, count: 2 },
    ],
    discountAmountIrr: 100_000,
  });
  assert.equal(payload.cartList.length, 1);
  assert.equal(payload.cartList[0].cartId, 7);
  assert.equal(payload.cartList[0].totalAmount, 1_000_000);
  assert.equal(payload.discountAmount, 100_000);
  assert.equal(payload.externalSourceAmount, 0);
  assert.equal(payload.amount, 900_000);
  assert(payload.cartList[0].cartItems.every((item) => item.commissionType === 100));

  assert.throws(() =>
    buildSnappPayCartPayload({
      items: [{ id: 1, name: "Item", amountIrr: 100_000, count: 1 }],
      discountAmountIrr: 100_000,
    }),
  );

  // 3. verify -> timeout -> getSnappPayStatus (VERIFY) -> settle recovery (pages 20-21)
  const originalFetch = globalThis.fetch;
  const calls = [];
  const cfg = {
    baseUrl: "https://snapppay.test.invalid",
    clientId: "cid",
    clientSecret: "csec",
    username: "usr",
    password: "pwd",
  };
  try {
    globalThis.fetch = async (input) => {
      const path = new URL(String(input)).pathname;
      calls.push(path);
      if (path === "/api/online/v1/oauth/token") {
        return Response.json({ access_token: "jwt-1", token_type: "bearer", expires_in: 3600 });
      }
      if (path === "/api/online/payment/v1/verify") {
        const err = new Error("timeout");
        err.name = "TimeoutError";
        throw err;
      }
      if (path === "/api/online/payment/v1/status") {
        return Response.json({
          successful: true,
          response: { status: "VERIFY", transactionId: "OOS1234567", amount: 900_000 },
        });
      }
      if (path === "/api/online/payment/v1/settle") {
        return Response.json({
          successful: true,
          response: { transactionId: "OOS1234567" },
        });
      }
      throw new Error(`Unexpected path: ${path}`);
    };

    const recovered = await verifyAndSettleSnappPay("PT-TIMEOUT-1", cfg);
    assert.equal(recovered.settled, true);
    assert.equal(recovered.status, "SETTLE");
    assert(calls.includes("/api/online/payment/v1/verify"));
    assert(calls.includes("/api/online/payment/v1/status"));
    assert(calls.includes("/api/online/payment/v1/settle"));
  } finally {
    globalThis.fetch = originalFetch;
  }

  console.log("PASS: SnappPay transactionId format, cart/discount math and verify/status/settle recovery");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
