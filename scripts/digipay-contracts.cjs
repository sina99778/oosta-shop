/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const http = require("node:http");
require("tsx/cjs");

process.env.DATABASE_URL =
  process.env.DATABASE_URL || "postgresql://oosta:oosta@127.0.0.1:5432/oosta";
process.env.DIGIPAY_ENABLED = "true";
process.env.DIGIPAY_USERNAME = "merchant-user";
process.env.DIGIPAY_PASSWORD = "merchant-pass";
process.env.DIGIPAY_CLIENT_ID = "client-id";
process.env.DIGIPAY_CLIENT_SECRET = "client-secret";

const {
  normalizeIranCellNumber,
  getDigipayToken,
  clearDigipayTokenCache,
  createDigipayTicket,
  verifyDigipayPurchase,
  deliverDigipayPurchase,
} = require("../apps/api/src/modules/payments/digipay.ts");

async function main() {
  // 1. Mobile normalization
  assert.equal(normalizeIranCellNumber("۰۹۱۲۳۴۵۶۷۸۹"), "09123456789");
  assert.equal(normalizeIranCellNumber("+98 912 345 6789"), "09123456789");
  assert.equal(normalizeIranCellNumber("00989999124378"), "09999124378");
  assert.equal(normalizeIranCellNumber("9999124378"), "09999124378");
  assert.equal(normalizeIranCellNumber("12345"), null);
  assert.equal(normalizeIranCellNumber(""), null);

  // 2. Local synthetic DigiPay UPG server (zero external network calls)
  let tokenCalls = 0;
  let revokedFirstToken = false;
  let lastTicketHeaders = null;
  let lastTicketBody = null;
  let lastDeliverBody = null;
  let serverUrl = "";

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString("utf8");
    const url = new URL(req.url, serverUrl);

    if (req.method === "POST" && url.pathname === "/digipay/api/oauth/token") {
      tokenCalls += 1;
      const expectedBasic =
        "Basic " + Buffer.from("client-id:client-secret").toString("base64");
      assert.equal(req.headers.authorization, expectedBasic);
      assert(raw.includes("grant_type") && raw.includes("password"));
      assert(raw.includes("merchant-user") && raw.includes("merchant-pass"));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          access_token: tokenCalls === 1 ? "dp-token-123" : "dp-token-fresh",
          expires_in: 3600,
        }),
      );
      return;
    }

    if (req.method === "POST" && url.pathname === "/digipay/api/tickets/business") {
      assert.equal(url.searchParams.get("type"), "11");
      if (revokedFirstToken && req.headers.authorization === "Bearer dp-token-123") {
        res.writeHead(401).end();
        return;
      }
      lastTicketHeaders = req.headers;
      lastTicketBody = JSON.parse(raw);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          result: { status: 0, message: "success" },
          ticket: "ticket-abc-999",
          redirectUrl: "https://api.mydigipay.com/digipay/pg/start?ticket=ticket-abc-999",
        }),
      );
      return;
    }

    if (req.method === "POST" && url.pathname === "/digipay/api/purchases/verify") {
      assert.equal(url.searchParams.get("type"), "5");
      assert.equal(req.headers.authorization, "Bearer dp-token-123");
      const body = JSON.parse(raw);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          result: { status: 0, message: "verified" },
          providerId: body.providerId,
          trackingCode: body.trackingCode,
          amount: body.trackingCode === "tampered-track" ? 50000 : 19389500,
          rrn: "998877",
        }),
      );
      return;
    }

    if (req.method === "POST" && url.pathname === "/digipay/api/purchases/deliver") {
      assert.equal(url.searchParams.get("type"), "5");
      lastDeliverBody = JSON.parse(raw);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ result: { status: 0, message: "delivered" } }));
      return;
    }

    res.writeHead(404).end();
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  serverUrl = `http://127.0.0.1:${port}`;
  const cfg = {
    baseUrl: `${serverUrl}/digipay/api`,
    username: "merchant-user",
    password: "merchant-pass",
    clientId: "client-id",
    clientSecret: "client-secret",
    isProduction: true,
  };

  try {
    clearDigipayTokenCache();
    assert.equal(await getDigipayToken(cfg), "dp-token-123");
    assert.equal(await getDigipayToken(cfg), "dp-token-123");
    assert.equal(tokenCalls, 1, "OAuth token must be cached in memory");

    const ticket = await createDigipayTicket(
      {
        orderId: "ord_test_12345",
        amountIrr: 19389500,
        cellNumber: "+98 999 912 4378",
        callbackUrl: "https://oostaai.store/api/payments/digipay/callback",
        items: [{ productCode: "plan_1", brand: "ChatGPT Plus", count: 1 }],
      },
      cfg,
    );
    assert.equal(ticket.ticket, "ticket-abc-999");
    assert.equal(
      ticket.redirectUrl,
      "https://api.mydigipay.com/digipay/pg/start?ticket=ticket-abc-999",
    );
    assert.equal(lastTicketHeaders.authorization, "Bearer dp-token-123");
    assert.equal(lastTicketHeaders.agent, "WEB");
    assert(lastTicketHeaders["digipay-version"]);
    assert.equal(lastTicketBody.cellNumber, "09999124378");
    assert.equal(lastTicketBody.amount, 19389500);
    assert.equal(lastTicketBody.basketDetailsDto.items[0].productType, 3);

    const ok = await verifyDigipayPurchase(
      {
        trackingCode: "track-ok",
        providerId: "ord_test_12345",
        type: 5,
        expectedAmountIrr: 19389500,
      },
      cfg,
    );
    assert.equal(ok.verified, true);
    assert.equal(ok.trackingCode, "track-ok");

    const tampered = await verifyDigipayPurchase(
      {
        trackingCode: "tampered-track",
        providerId: "ord_test_12345",
        type: 5,
        expectedAmountIrr: 19389500,
      },
      cfg,
    );
    assert.equal(tampered.verified, false, "Mismatched Rial amount must fail verification");

    const delivered = await deliverDigipayPurchase(
      {
        trackingCode: "track-ok",
        invoiceNumber: "ord_test_12345",
        type: 5,
        products: ["ChatGPT Plus"],
      },
      cfg,
    );
    assert.equal(delivered, true);
    assert.deepEqual(lastDeliverBody.products, ["ChatGPT Plus"]);

    console.log("PASS: DigiPay UPG normalization, OAuth token caching, ticket, verify and deliver");

    // A token revoked before its cached expiry is replaced once, not reused for an hour.
    revokedFirstToken = true;
    const retried = await createDigipayTicket(
      {
        orderId: "ord_test_revoked",
        amountIrr: 19389500,
        cellNumber: "09999124378",
        callbackUrl: "https://oostaai.store/api/payments/digipay/callback",
        items: [{ productCode: "plan_1", brand: "ChatGPT Plus", count: 1 }],
      },
      cfg,
    );
    assert.equal(retried.ticket, "ticket-abc-999");
    assert.equal(tokenCalls, 2, "A 401 refreshes the OAuth token exactly once");
    assert.equal(lastTicketHeaders.authorization, "Bearer dp-token-fresh");
    console.log("PASS: DigiPay drops a revoked OAuth token and retries once");
  } finally {
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
