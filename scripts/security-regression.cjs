/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
Object.assign(process.env, {
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://unused:unused@127.0.0.1:1/unused",
  JWT_SECRET: "regression-secret-for-local-testing-only",
  PAYMENT_PROVIDER: "zarinpal",
  ZARINPAL_MERCHANT_ID: "11111111-1111-4111-8111-111111111111",
  ZARINPAL_SANDBOX: "false",
  TELEGRAM_ADMIN_ID: "12345",
  TELEGRAM_BOT_TOKEN: "12345:SYNTHETIC",
  BACKUP_INTERVAL_HOURS: "0",
  BACKUP_AGE_RECIPIENT: "",
  OPENROUTER_API_KEY: "synthetic-not-a-key",
});
require("tsx/cjs");
global.fetch = async () => {
  throw new Error("Unexpected network call blocked");
};
async function main() {
  for (const patch of [
    { JWT_SECRET: "replace-with-a-long-random-secret" },
    { ZARINPAL_SANDBOX: "true" },
  ]) {
    const result = spawnSync(
      process.execPath,
      ["-r", "tsx/cjs", "-e", "require('./apps/api/src/config/env.ts')"],
      {
        cwd: path.resolve(__dirname, ".."),
        env: { ...process.env, ...patch },
        encoding: "utf8",
        timeout: 10000,
      },
    );
    assert.notEqual(result.status, 0);
  }
  const { Telegraf, Telegram } = require("telegraf");
  let bot;
  Telegraf.prototype.launch = async function () {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    bot = this;
  };
  const calls = [];
  Telegram.prototype.callApi = async function (method, payload) {
    calls.push({ method, payload });
    return { message_id: 1, date: 1, chat: { id: payload.chat_id, type: "private" } };
  };
  const { prisma } = require("../apps/api/src/lib/prisma.ts");
  prisma.order.findMany = async () => {
    throw new Error("Group must not read orders");
  };
  require("../apps/api/src/bot.ts").startBot();
  bot.botInfo = { id: 888, is_bot: true, first_name: "Audit", username: "audit_bot" };
  const from = { id: 12345, is_bot: false, first_name: "Admin" };
  await bot.handleUpdate({
    update_id: 1,
    callback_query: {
      id: "test",
      chat_instance: "test",
      from,
      data: "orders",
      message: { message_id: 1, date: 1, chat: { id: -100123, type: "supergroup", title: "Test" } },
    },
  });
  assert(calls.some((c) => c.method === "sendMessage" && c.payload.text.includes("Unauthorized")));
  const chat = async (id, text) => {
    const start = calls.length;
    await bot.handleUpdate({ update_id: 501, message: {
      message_id: 501, date: 1, chat: { id, type: "private" }, from: { ...from, id }, text,
      entities: text.startsWith("/") ? [{ type: "bot_command", offset: 0, length: text.split(" ")[0].length }] : [],
    } });
    return calls.slice(start).map(c => c.payload);
  };
  const raw = prisma.$queryRaw;
  const find = prisma.product.findMany;
  prisma.$queryRaw = async () => [{ id: "p", slug: "chatgpt" }];
  prisma.product.findMany = async ({ where }) => {
    assert.equal(where.isActive, true);
    return [{ name: "ChatGPT", slug: "chatgpt", id: "p" }];
  };
  assert.match(JSON.stringify(await chat(222, "/start")), /oostaai.store\/fa\/products/);
  assert.match(JSON.stringify(await chat(223, "خرید جیپیتی")), /products\/chatgpt/);
  assert.match(JSON.stringify(await chat(12345, "/link ChatGPT")), /products\/chatgpt/);
  assert.doesNotMatch(JSON.stringify(await chat(224, "/orders")), /callback_data|سفارش‌های اخیر/);
  prisma.$queryRaw = async () => { throw new Error("PRIVATE-ERROR"); };
  const failed = JSON.stringify(await chat(225, "Gemini"));
  assert.match(failed, /oostaai.store/);
  assert.doesNotMatch(failed, /PRIVATE-ERROR|callback_data/);
  const tickets = prisma.ticket.count;
  const receipts = prisma.receipt.count;
  prisma.ticket.count = async () => 3;
  prisma.receipt.count = async () => 4;
  assert.match(JSON.stringify(await chat(12345, "/today")), /تیکت باز: ۳/);
  assert.doesNotMatch(JSON.stringify(await chat(226, "/today")), /تیکت باز|callback_data/);
  prisma.ticket.count = tickets;
  prisma.receipt.count = receipts;
  prisma.$queryRaw = raw;
  prisma.product.findMany = find;
  for (const [index, caption] of ["do not restore", "restore"].entries()) {
    await bot.handleUpdate({
      update_id: 2 + index,
      message: {
        message_id: 2 + index,
        date: 1,
        from,
        chat: { id: 12345, type: "private" },
        caption,
        document: {
          file_id: "test",
          file_unique_id: "test",
          file_name: "x/../../target.sql",
          file_size: 10,
        },
      },
    });
  }
  assert(!calls.some((c) => c.method === "getFile"));
  assert(
    !calls.some((c) =>
      c.payload.reply_markup?.inline_keyboard
        ?.flat()
        .some((button) => button.callback_data?.startsWith("restore_confirm_")),
    ),
  );
  const clicked = async (data, updateId) =>
    bot.handleUpdate({
      update_id: updateId,
      callback_query: {
        id: String(updateId),
        chat_instance: "test",
        from,
        data,
        message: { message_id: updateId, date: 1, chat: { id: 12345, type: "private" } },
      },
    });
  await clicked("restore", 4);
  assert(calls.some((c) => c.payload.text?.includes("بازیابی از تلگرام غیرفعال است")));
  await clicked("restore_confirm_abcdefabcdefabcdefabcdef", 6);
  assert(
    calls.some(
      (c) =>
        c.method === "answerCallbackQuery" &&
        c.payload.text?.includes("بازیابی از تلگرام غیرفعال است"),
    ),
  );
  await clicked("backup", 5);
  assert(calls.some((c) => c.payload.text?.includes("کلید عمومی بکاپ تنظیم نشده")));
  assert(!calls.some((c) => ["getFile", "sendDocument"].includes(c.method)));
  console.log("PASS: production guards, private chat and backup fails closed without encryption");
  const settings = new Map();
  prisma.siteSetting.findMany = async () => [...settings].map(([key, value]) => ({ key, value }));
  prisma.siteSetting.upsert = async ({ create }) => {
    settings.set(create.key, create.value);
    return create;
  };
  prisma.$transaction = async (operations) => Promise.all(operations);
  let step = 0;
  global.fetch = async () =>
    Response.json({
      choices: [
        {
          message:
            step++ === 0
              ? {
                  role: "assistant",
                  content: null,
                  tool_calls: [
                    {
                      id: "write",
                      type: "function",
                      function: {
                        name: "update_payment_settings",
                        arguments: '{"cardHolder":"UNAPPROVED"}',
                      },
                    },
                  ],
                }
              : { role: "assistant", content: "Approval required" },
        },
      ],
    });
  const {
    runAgent,
    pendingAgentActions,
    approveAgentAction,
  } = require("../apps/api/src/lib/agent.ts");
  const approvals = new Set();
  await runAgent("Summarize only; do not change settings", { approvals });
  assert.equal(settings.has("pay.cardHolder"), false);
  const [action] = pendingAgentActions(approvals);
  assert(action.description.includes("UNAPPROVED"));
  await approveAgentAction(action.id);
  assert.equal(settings.get("pay.cardHolder"), "UNAPPROVED");
  await assert.rejects(approveAgentAction(action.id));
  await assert.rejects(
    require("../apps/api/src/lib/gatewayConfig.ts").patchGatewayConfig({ zarinpalSandbox: true }),
  );
  console.log("PASS: model mutations require single-use approval; runtime sandbox blocked");
  const { inject } = require("light-my-request");
  const { createApp } = require("../apps/api/src/app.ts");
  const app = createApp();
  for (const url of ["/auth/me", "/orders", "/tickets", "/admin/stats", "/admin/suppliers"]) {
    const response = await inject(app, { method: "GET", url, remoteAddress: "203.0.113.45" });
    assert.equal(response.statusCode, 401);
    assert.match(response.headers["cache-control"] || "", /no-store/, `${url} must not be cached`);
  }
  const malformedQuote = await inject(app, {
    method: "POST",
    url: "/supplier-quotes",
    remoteAddress: "203.0.113.46",
    headers: { "content-type": "application/json" },
    payload: "{",
  });
  assert.equal(malformedQuote.statusCode, 400);
  assert.match(
    malformedQuote.headers["cache-control"] || "",
    /no-store/,
    "Private quote parser errors must never be cached",
  );
  console.log("PASS: authentication, account, order and admin responses are never cached");
  const failure = new Error("Synthetic API key database outage");
  const originalLookup = prisma.apiKey.findUnique;
  prisma.apiKey.findUnique = async () => {
    throw failure;
  };
  try {
    let result;
    await require("../apps/api/src/middleware/auth.ts").authenticate(
      { headers: { authorization: "Bearer oosta_sk_synthetic" } },
      {},
      (error) => {
        result = error;
      },
    );
    assert.equal(
      result,
      failure,
      "API-key infrastructure failures must not be reported as bad credentials",
    );
  } finally {
    prisma.apiKey.findUnique = originalLookup;
  }
  console.log("PASS: API-key database outages preserve the session error contract");

  // C2 + N1: CGNAT login limiter (per IP+identifier, skipSuccessfulRequests) + coarse per-IP failure cap
  const express = require("express");
  const {
    createLoginIpRateLimiter,
    createLoginRateLimiter,
    globalRateLimiter,
  } = require("../apps/api/src/middleware/rateLimit.ts");
  const rlApp = express();
  rlApp.use(express.json());
  rlApp.use(globalRateLimiter);
  rlApp.post("/auth/login", createLoginIpRateLimiter(), createLoginRateLimiter(), (req, res) => {
    if (req.body.ok) res.json({ ok: true });
    else res.status(401).json({ error: { code: "INVALID_CREDENTIALS" } });
  });
  rlApp.get("/products/:id/image", (_req, res) => res.status(200).send("ok"));
  rlApp.get("/auth/session", (_req, res) => res.json({ user: null }));

  for (let i = 0; i < 15; i++) {
    const okLogin = await inject(rlApp, {
      method: "POST",
      url: "/auth/login",
      remoteAddress: "198.51.100.7",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ identifier: `buyer${i}@example.invalid`, ok: true }),
    });
    assert.equal(okLogin.statusCode, 200, `Successful login #${i} from shared IP must not 429`);
  }
  for (let i = 0; i < 10; i++) {
    const badLogin = await inject(rlApp, {
      method: "POST",
      url: "/auth/login",
      remoteAddress: "198.51.100.7",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ identifier: i === 0 ? "Victim@Example.Invalid" : "victim@example.invalid", ok: false }),
    });
    assert.equal(badLogin.statusCode, 401);
  }
  const blockedLogin = await inject(rlApp, {
    method: "POST",
    url: "/auth/login",
    remoteAddress: "198.51.100.7",
    headers: { "content-type": "application/json" },
    payload: JSON.stringify({ identifier: "victim@example.invalid", ok: false }),
  });
  assert.equal(blockedLogin.statusCode, 429, "11th failed login for same IP+identifier must 429");
  const otherBuyer = await inject(rlApp, {
    method: "POST",
    url: "/auth/login",
    remoteAddress: "198.51.100.7",
    headers: { "content-type": "application/json" },
    payload: JSON.stringify({ identifier: "other@example.invalid", ok: false }),
  });
  assert.equal(otherBuyer.statusCode, 401, "CGNAT IP block on one account must not lock other users");

  // Iranian mobile variants (+98 / Persian digits / leading 0) must share one bucket.
  for (let i = 0; i < 5; i++) {
    const faPhone = await inject(rlApp, {
      method: "POST",
      url: "/auth/login",
      remoteAddress: "198.51.100.9",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ identifier: "۰۹۱۲۳۴۵۶۷۸۹", ok: false }),
    });
    assert.equal(faPhone.statusCode, 401);
  }
  for (let i = 0; i < 5; i++) {
    const intlPhone = await inject(rlApp, {
      method: "POST",
      url: "/auth/login",
      remoteAddress: "198.51.100.9",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ identifier: "+989123456789", ok: false }),
    });
    assert.equal(intlPhone.statusCode, 401);
  }
  const blockedPhone = await inject(rlApp, {
    method: "POST",
    url: "/auth/login",
    remoteAddress: "198.51.100.9",
    headers: { "content-type": "application/json" },
    payload: JSON.stringify({ identifier: "09123456789", ok: false }),
  });
  assert.equal(blockedPhone.statusCode, 429, "Equivalent phone variants must share the login limiter bucket");

  // Coarse per-IP cap (100 failures across distinct identifiers from one IP -> 101st returns 429).
  for (let i = 0; i < 100; i++) {
    const spray = await inject(rlApp, {
      method: "POST",
      url: "/auth/login",
      remoteAddress: "198.51.100.10",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ identifier: `spray${i}@example.invalid`, ok: false }),
    });
    assert.equal(spray.statusCode, 401);
  }
  const sprayBlocked = await inject(rlApp, {
    method: "POST",
    url: "/auth/login",
    remoteAddress: "198.51.100.10",
    headers: { "content-type": "application/json" },
    payload: JSON.stringify({ identifier: "spray100@example.invalid", ok: false }),
  });
  assert.equal(sprayBlocked.statusCode, 429, "Coarse per-IP failure cap must stop credential stuffing across accounts");
  for (let i = 0; i < 320; i++) {
    const imgRes = await inject(rlApp, {
      method: "GET",
      url: `/products/p${i}/image?v=1`,
      remoteAddress: "198.51.100.8",
    });
    assert.equal(imgRes.statusCode, 200, "Product image reads must be exempt from global limiter");
  }
  console.log("PASS: CGNAT-safe login rate limiter and exempt image/session reads");

  // C3: versioned product image gets immutable Cache-Control
  const { productImage } = require("../apps/api/src/modules/catalog/catalog.controller.ts");
  const origFindProduct = prisma.product.findUnique;
  prisma.product.findUnique = async () => ({
    imageData: Buffer.from("webp"),
    imageMimeType: "image/webp",
  });
  try {
    const makeRes = () => {
      const headers = {};
      return {
        headers,
        setHeader(k, v) {
          headers[k.toLowerCase()] = v;
        },
        send() {
          return this;
        },
      };
    };
    const versioned = makeRes();
    await productImage({ params: { id: "p1" }, query: { v: "12345" } }, versioned);
    assert.equal(versioned.headers["cache-control"], "public, max-age=31536000, immutable");
    const unversioned = makeRes();
    await productImage({ params: { id: "p1" }, query: {} }, unversioned);
    assert.equal(unversioned.headers["cache-control"], "public, max-age=3600, stale-while-revalidate=86400");
  } finally {
    prisma.product.findUnique = origFindProduct;
  }
  console.log("PASS: versioned product images use immutable Cache-Control");

  // I3: prevent binary blob includes (product: true / receipts: true) across apps/api/src
  const apiSrcRoot = path.resolve(__dirname, "../apps/api/src");
  const walkTs = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? walkTs(full) : entry.name.endsWith(".ts") ? [full] : [];
    });
  for (const file of walkTs(apiSrcRoot)) {
    const src = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(
      src,
      /\b(?:product|receipts)\s*:\s*true\b/,
      `${path.relative(apiSrcRoot, file)} must omit binary blobs instead of product:true/receipts:true`,
    );
  }
  console.log("PASS: no unscoped product:true or receipts:true blob queries in apps/api/src");

  // N5: behavioral catalog cache verification (hits, invalidation, and non-caching of rejections)
  const {
    invalidateCatalogCache,
    listCategories,
  } = require("../apps/api/src/modules/catalog/catalog.service.ts");
  const prevCatalogCache = process.env.CATALOG_CACHE;
  const origCategoryFindMany = prisma.category.findMany;
  const origProductGroupBy = prisma.product.groupBy;
  let dbCatCalls = 0;
  let shouldFailCat = false;
  process.env.CATALOG_CACHE = "on";
  invalidateCatalogCache();
  prisma.category.findMany = async () => {
    dbCatCalls++;
    if (shouldFailCat) throw new Error("transient failure");
    return [{ id: "c1", name: "Cat", slug: "cat" }];
  };
  prisma.product.groupBy = async () => [{ categoryId: "c1", _count: { _all: 2 } }];
  try {
    const first = await listCategories();
    const second = await listCategories();
    assert.equal(first.length, 1);
    assert.equal(second[0].productCount, 2);
    assert.equal(dbCatCalls, 1, "Repeated listCategories() within TTL must hit cache");

    invalidateCatalogCache();
    await listCategories();
    assert.equal(dbCatCalls, 2, "invalidateCatalogCache() must evict cached categories");

    invalidateCatalogCache();
    shouldFailCat = true;
    await assert.rejects(() => listCategories(), /transient failure/);
    shouldFailCat = false;
    await listCategories();
    assert.equal(dbCatCalls, 4, "Rejected loader must not be cached");
  } finally {
    invalidateCatalogCache();
    if (prevCatalogCache === undefined) delete process.env.CATALOG_CACHE;
    else process.env.CATALOG_CACHE = prevCatalogCache;
    prisma.category.findMany = origCategoryFindMany;
    prisma.product.groupBy = origProductGroupBy;
  }
  console.log("PASS: catalog TTL cache hits, invalidation, and rejection non-caching");

  // N7: /health and /health/ready strip operational metadata for public callers
  const { healthRouter } = require("../apps/api/src/routes/health.ts");
  const origQueryRaw = prisma.$queryRaw;
  const origSiteSettingFindMany = prisma.siteSetting.findMany;
  const origSiteSettingFindUnique = prisma.siteSetting.findUnique;
  const origPlanFindMany = prisma.productPlan.findMany;
  prisma.$queryRaw = async () => [{ "?column?": 1 }];
  prisma.siteSetting.findMany = async () => [];
  prisma.siteSetting.findUnique = async () => null;
  prisma.productPlan.findMany = async () => [];
  const healthApp = express();
  healthApp.use("/health", healthRouter);
  try {
    const pubHealth = await inject(healthApp, {
      method: "GET",
      url: "/health",
      remoteAddress: "198.51.100.55",
    });
    assert.equal(pubHealth.statusCode, 200);
    const pubHealthJson = JSON.parse(pubHealth.body);
    assert.equal(pubHealthJson.status, "ok");
    assert.equal("uptime" in pubHealthJson, false, "Public /health must omit uptime");

    const pubReady = await inject(healthApp, {
      method: "GET",
      url: "/health/ready",
      remoteAddress: "198.51.100.55",
    });
    assert.equal(pubReady.statusCode, 200);
    const pubReadyJson = JSON.parse(pubReady.body);
    assert.deepEqual(Object.keys(pubReadyJson), ["status"]);

    const internalReady = await inject(healthApp, {
      method: "GET",
      url: "/health/ready",
      remoteAddress: "127.0.0.1",
    });
    assert.equal(internalReady.statusCode, 200);
    const internalReadyJson = JSON.parse(internalReady.body);
    assert.equal(internalReadyJson.database, "connected");
    assert.equal(typeof internalReadyJson.suppliers.changedMappings, "number");
  } finally {
    prisma.$queryRaw = origQueryRaw;
    prisma.siteSetting.findMany = origSiteSettingFindMany;
    prisma.siteSetting.findUnique = origSiteSettingFindUnique;
    prisma.productPlan.findMany = origPlanFindMany;
  }
  console.log("PASS: health endpoints redact operational metadata for public requests");

  await prisma.$disconnect();
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
