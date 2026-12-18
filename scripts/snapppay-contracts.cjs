/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
require("tsx/cjs");

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "postgresql://oosta:oosta@127.0.0.1:5432/oosta";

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

  // 3b. SnappPay mobile format: "+98" followed by 10 digits (token API pattern \+98\d{10}).
  const { toSnappPayMobile } = require("../apps/api/src/modules/payments/snapppay.ts");
  for (const [raw, want] of [
    ["09000000000", "+989000000000"],
    ["09121234567", "+989121234567"],
    ["+989121234567", "+989121234567"],
    ["00989121234567", "+989121234567"],
    ["9121234567", "+989121234567"],
    ["۰۹۱۲۱۲۳۴۵۶۷", "+989121234567"],
    ["0912 123 4567", "+989121234567"],
  ]) {
    assert.equal(toSnappPayMobile(raw), want, raw);
    assert.match(toSnappPayMobile(raw), /^\+98\d{10}$/);
  }
  for (const bad of ["", "0212345678", "+1 555 0100", "0912123456", null]) {
    assert.equal(toSnappPayMobile(bad), null, String(bad));
  }

  await relayContracts();
  console.log("PASS: SnappPay relay address parsing, TLS name, routing, timeout and fail-closed config");
}

// 4. SNAPPPAY_CONNECT_ADDRESS relay: the API opens TCP to a local SSH forward, but TLS SNI,
//    certificate check and Host header stay on the real SnappPay hostname.
async function relayContracts() {
  const http = require("node:http");
  const { env } = require("../apps/api/src/config/env.ts");
  const {
    getSnappPayToken,
    parseSnappPayConnectAddress,
    snappPayRelayFetch,
  } = require("../apps/api/src/modules/payments/snapppay.ts");

  assert.deepEqual(parseSnappPayConnectAddress("172.30.0.1:44300"), { host: "172.30.0.1", port: 44300 });
  assert.deepEqual(parseSnappPayConnectAddress("relay.internal:443"), { host: "relay.internal", port: 443 });
  for (const bad of ["", "172.30.0.1", "host:0", "host:70000", "https://host:443", "a b:1", "host:44300/x", ":443"]) {
    assert.throws(() => parseSnappPayConnectAddress(bad), /SNAPPPAY_CONNECT_ADDRESS/, `must reject ${JSON.stringify(bad)}`);
  }

  const seen = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, host: req.headers.host, auth: req.headers.authorization, body });
      if (req.url.startsWith("/hang")) return; // never answers: exercises timeout
      if (req.url.startsWith("/blocked")) {
        res.writeHead(403, { "Content-Type": "text/html" });
        return res.end("<html>blocked</html>");
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ access_token: "relay-jwt", expires_in: 3600 }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;

  const transportOptions = [];
  const transport = {
    request(options, callback) {
      transportOptions.push(options);
      // Plain HTTP stands in for TLS in this test; the TLS-specific options are asserted below.
      return http.request({ ...options, agent: false }, callback);
    },
  };

  try {
    const ok = await snappPayRelayFetch(
      "https://api.snapppay.dev/api/online/v1/oauth/token?probe=1",
      {
        method: "POST",
        headers: { Authorization: "Basic Y2lkOmNzZWM=", "Content-Type": "application/x-www-form-urlencoded" },
        body: "grant_type=password",
        signal: AbortSignal.timeout(5_000),
      },
      { host: "127.0.0.1", port },
      transport,
    );
    assert.equal(ok.status, 200);
    assert.equal(ok.ok, true);
    assert.equal((await ok.json()).access_token, "relay-jwt");
    assert.deepEqual(seen.at(-1), {
      method: "POST",
      url: "/api/online/v1/oauth/token?probe=1",
      host: "api.snapppay.dev",
      auth: "Basic Y2lkOmNzZWM=",
      body: "grant_type=password",
    });
    const opts = transportOptions.at(-1);
    assert.equal(opts.host, "127.0.0.1");
    assert.equal(opts.port, port);
    assert.equal(opts.servername, "api.snapppay.dev", "TLS SNI/cert check must use the real SnappPay host");
    assert.notEqual(opts.rejectUnauthorized, false, "certificate verification must stay on");

    const blocked = await snappPayRelayFetch(
      "https://api.snapppay.dev/blocked",
      { method: "GET", signal: AbortSignal.timeout(5_000) },
      { host: "127.0.0.1", port },
      transport,
    );
    assert.equal(blocked.status, 403);
    assert.equal(blocked.ok, false);
    assert.equal(await blocked.json().catch(() => null), null);

    await assert.rejects(
      snappPayRelayFetch(
        "https://api.snapppay.dev/hang",
        { method: "GET", signal: AbortSignal.timeout(150) },
        { host: "127.0.0.1", port },
        transport,
      ),
      (error) => error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name),
    );

    // Env routing: with a relay configured, global fetch must not be used at all.
    const savedFetch = globalThis.fetch;
    const savedRelay = env.SNAPPPAY_CONNECT_ADDRESS;
    let fetchCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls += 1;
      throw new Error("global fetch must not be used when a relay is configured");
    };
    const relayCfg = { baseUrl: "https://api.snapppay.dev", clientId: "c", clientSecret: "s", username: "u", password: "p" };
    try {
      const closed = http.createServer();
      await new Promise((resolve) => closed.listen(0, "127.0.0.1", resolve));
      const closedPort = closed.address().port;
      await new Promise((resolve) => closed.close(resolve));

      env.SNAPPPAY_CONNECT_ADDRESS = `127.0.0.1:${closedPort}`;
      await assert.rejects(getSnappPayToken(relayCfg), (error) => error.code === "PAYMENT_GATEWAY_ERROR");
      assert.equal(fetchCalls, 0);

      // A relay never carries plain HTTP: misconfiguration fails closed instead of leaking credentials.
      await assert.rejects(
        getSnappPayToken({ ...relayCfg, baseUrl: "http://api.snapppay.dev" }),
        (error) => error.code === "SNAPPPAY_NOT_CONFIGURED",
      );
      assert.equal(fetchCalls, 0);

      env.SNAPPPAY_CONNECT_ADDRESS = undefined;
      globalThis.fetch = async () => {
        fetchCalls += 1;
        return Response.json({ access_token: "direct-jwt" });
      };
      assert.equal(await getSnappPayToken(relayCfg), "direct-jwt");
      assert.equal(fetchCalls, 1);
    } finally {
      globalThis.fetch = savedFetch;
      env.SNAPPPAY_CONNECT_ADDRESS = savedRelay;
    }
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
