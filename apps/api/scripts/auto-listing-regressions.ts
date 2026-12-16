import { sellerTerms } from "../src/modules/suppliers/seller-terms";
import assert from "node:assert/strict";
import { inject } from "light-my-request";
import { prisma } from "../src/lib/prisma";
import { createApp } from "../src/app";
import { signAccessToken } from "../src/lib/jwt";
import { generateApiKey } from "../src/lib/apiKey";
import { normalizeCatalog, type Offer } from "../src/modules/suppliers/catalog";
import { catalogs, matchingOffers, mappingReview } from "../src/modules/suppliers/suppliers.service";
import { readMappings, readVariant } from "../src/modules/suppliers/variant";
import {
  classifyOffer,
  defaultAutoListingSettings,
  parseOfferDuration,
  safeDrift,
} from "../src/modules/suppliers/auto-listing-rules";
import { runAutoListing, __test } from "../src/modules/suppliers/auto-listing";

const offer = (name: string, extra: Partial<Offer> = {}): Offer => ({
  supplier: "canboso2",
  externalId: name,
  name,
  description: "",
  cost: "1",
  currency: "USD",
  stock: 5,
  onRequest: false,
  delivery: "AUTOMATIC",
  warranty: { kind: "NONE", days: 0 },
  flags: [],
  fingerprint: "f".repeat(64),
  ...extra,
} as Offer);

function rules() {
  const s = defaultAutoListingSettings;
  const products = new Set(["chatgpt", "wispr-flow", "veo"]);
  const kind = (name: string, extra?: Partial<Offer>) => classifyOffer(offer(name, extra), s, products);
  for (const name of [
    "Gmail USA new login phone",
    "[CDK] Rent LinkedIn OTP Number 30 Days",
    "Buff 1000 Members Channel/Telegram Group 1 year",
    "Unlock FACEBOOK suspended for 180 Days",
    "Sales API test",
  ])
    assert.deepEqual(kind(name), { kind: "EXCLUDE", reason: "EXCLUDED_PATTERN" }, name);
  assert.equal(kind("ChatGPT Plus 1M", { flags: ["DIFFERENT_PRODUCT_REVIEW"] }).kind, "EXCLUDE");
  const wispr = kind("Wispr Flow Pro 12M");
  assert.equal(wispr.kind, "LIST");
  assert.equal(wispr.kind === "LIST" && wispr.slug, "wispr-flow", "Wispr Flow is not Veo Flow");
  assert.equal(kind("Google Flow - 45K CREDITS 1M (25DW)").kind === "LIST", true);
  assert.equal(parseOfferDuration("Claude Pro Official Upgrade 1 Month - 7 Days Warranty").days, 30);
  assert.equal(parseOfferDuration("CAPCUT PRO PERSONAL 30 Days full warranty").days, 30);
  assert.equal(parseOfferDuration("Heygen Creater Plan (25DW)").certain, false);
  const timed = offer("ChatGPT Plus 30 Days warranty 24H");
  assert.equal(sellerTerms([timed]).hours,24);
  assert.equal(sellerTerms([timed]).duration?.days,30);
  assert.equal(sellerTerms([offer("Veo (W25D)")]).duration,null);
  assert.equal(sellerTerms([offer("1M 12HW")]).hours,12);
  assert.equal(sellerTerms([offer("12M FW")]).hours,null);
  assert.equal(sellerTerms([timed,offer("1M NW")]).hours,null);
  assert.equal(sellerTerms([offer("30D (NW)")]).warranty.en,"Oosta AI initial sign-in guarantee");
  for (const offers of [[offer("30D (NW)")], [offer("Basic")], [timed, offer("1M NW")], []]) {
    const terms = sellerTerms(offers);
    assert.equal(terms.warranty.fa, "ضمانت لاگین اوستا ای آی");
    assert.equal(terms.hours, null);
    assert.equal(terms.full, false);
  }
  for (const list of [[timed], [offer("12M FW")], [offer("30D (NW)")], [timed, offer("1M NW")], []]) {
    assert.doesNotMatch(JSON.stringify(sellerTerms(list)), /فروشنده|تأمین‌کننده|استعلام|seller|supplier/i);
  }
  assert.equal(sellerTerms([offer("Grok 14-24 days 24-hour warranty")]).duration?.en,"14–24 days");
  assert.equal(sellerTerms([offer("1M 24H warranty",{description:"Warranty 7 days"})]).hours,null);
  assert.equal(sellerTerms([]).duration,null);
  assert.equal(parseOfferDuration("Plus 1 tháng warranty 15D").days, 30);
  assert.equal(parseOfferDuration("Plus 24-hour warranty").days, null);
  assert.equal(parseOfferDuration("Plus 7-day warranty").days, null);
  assert.equal(parseOfferDuration("Plus 30 Days warranty 24H").days, 30);
  assert.equal(parseOfferDuration("Notion Plus 12M").days, 365);
  assert.equal(parseOfferDuration("Grok Plus 1-3 months (24H warranty)").certain, false);
  assert.equal(kind("Grok Plus 1-3 months").kind, "QUEUE");
  const unknown = kind("Mystery Tool Pro 1M");
  assert.equal(unknown.kind === "QUEUE" && unknown.reason, "UNKNOWN_BRAND");
  const noProduct = kind("Midjourney Standard 1 Month (FW)");
  assert.equal(noProduct.kind === "QUEUE" && noProduct.reason, "UNKNOWN_PRODUCT");
  const plus = kind("ChatGpt Plus 1M Non Warrnaty");
  assert.equal(plus.kind === "LIST" && plus.variant.warranty.kind, "NONE");
  const plan = { label: "Grok Plus 30 days without warranty", durationDays: 30, productSlug: "grok" };
  assert.equal(
    safeDrift(plan, offer("Grok Plus 30 days without warranty"), offer("Grok Plus 1-3 months without warranty"), defaultAutoListingSettings),
    false,
    "A duration change is never re-approved automatically",
  );
  assert.equal(
    safeDrift(plan, offer("Grok Plus 30 days without warranty"), offer("Grok Plus 30 days without warranty "), defaultAutoListingSettings),
    true,
  );
  assert.equal(
    safeDrift(
      { label: "Link to Get Duolingo Super Offer for 2 Months", durationDays: 60, productSlug: "duolingo" },
      null,
      offer("Link to Get Duolingo Super Offer for 1 Month - full warranty"),
      defaultAutoListingSettings,
    ),
    false,
  );
  console.log("PASS: auto-listing rules exclude unsafe offers, keep brands apart and ignore warranty lengths");
}

async function main() {
  assert.equal(process.env.ISOLATED_REGRESSION_DB, "1");
  rules();
  const admin = await prisma.user.create({
    data: { name: "Auto listing admin", passwordHash: "unused", role: "ADMIN" },
  });
  const buyer = await prisma.user.create({
    data: { name: "Auto listing buyer", passwordHash: "unused" },
  });
  const adminToken = signAccessToken({ sub: admin.id, role: "ADMIN" });
  const buyerToken = signAccessToken({ sub: buyer.id, role: "USER" });
  const key = generateApiKey();
  await prisma.apiKey.create({
    data: { userId: admin.id, name: "fixture", prefix: key.prefix, keyHash: key.hash },
  });
  const app = createApp();
  const call = (
    method: "GET" | "POST" | "PUT",
    url: string,
    payload?: unknown,
    headers: Record<string, string> = { authorization: `Bearer ${adminToken}` },
  ) => inject(app, { method, url, headers, payload });

  // Denied access paths.
  assert.equal((await call("GET", "/admin/suppliers/auto-listing", undefined, {})).statusCode, 401);
  assert.equal(
    (await call("GET", "/admin/suppliers/auto-listing", undefined, { authorization: `Bearer ${buyerToken}` }))
      .statusCode,
    403,
  );
  const viaKey = await call("POST", "/admin/suppliers/auto-listing/run", {}, { "x-api-key": key.raw });
  assert.equal(viaKey.statusCode, 403, viaKey.body);
  const badPattern = await call("PUT", "/admin/suppliers/auto-listing/settings", {
    ...defaultAutoListingSettings,
    exclusions: ["(unclosed"],
  });
  assert.equal(badPattern.statusCode, 400, badPattern.body);

  const category = await prisma.category.create({ data: { name: "Auto fixtures", slug: "auto-fixtures" } });
  // Own brand slugs keep this suite independent of products other suites seed.
  const GPT = "auto-fixture-gpt",
    WISPR = "auto-fixture-wispr";
  const fixtureSettings = {
    ...defaultAutoListingSettings,
    brands: [
      { slug: WISPR, pattern: "wispr" },
      { slug: GPT, pattern: "chat\\s*gpt" },
    ],
  };
  const ours = async () =>
    prisma.productPlan.findMany({
      where: { product: { slug: { in: [GPT, WISPR] } } },
      include: { product: { select: { slug: true } } },
    });
  for (const slug of [GPT, WISPR])
    await prisma.product.create({
      data: { name: slug, slug, type: "ACCOUNT", description: "Fixture", categoryId: category.id },
    });

  process.env.CANBOSO2_API_KEY = "fixture-auto-key";
  const product = (id: string, name: string, description = "Private account.") => ({
    productId: id,
    name,
    description,
    price: { amount: 2, currency: "USD" },
    availability: { available: 5 },
    productType: "account",
  });
  let upstream = [
    product("plus", "ChatGpt Plus 1M Non Warrnaty"),
    product("wispr", "Wispr Flow Pro 12M"),
    product("gmail", "Gmail USA new login phone"),
    product("mystery", "Mystery Tool Pro 1M"),
    product("range", "ChatGPT Plus 1-3 months"),
  ];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ success: true, products: upstream }), { status: 200 });
  const sync = async () => {
    // Age any snapshot so the sync reads the fixture upstream.
    const old = normalizeCatalog("canboso2", { success: true, products: [] }, new Date(Date.now() - 120_000));
    const row = await prisma.siteSetting.findUnique({ where: { key: "suppliers.catalog.canboso2" } });
    if (row) {
      const value = JSON.parse(row.value);
      value.fetchedAt = old.fetchedAt;
      await prisma.siteSetting.update({ where: { key: row.key }, data: { value: JSON.stringify(value) } });
    }
    const res = await call("POST", "/admin/suppliers/canboso2/sync", {});
    assert.equal(res.statusCode, 200, res.body);
  };
  try {
    await sync();
    // Disabled automation lists nothing on its own schedule.
    const saved = await call("PUT", "/admin/suppliers/auto-listing/settings", { ...fixtureSettings, enabled: false });
    assert.equal(saved.statusCode, 200, saved.body);
    assert.equal((await runAutoListing()).ran, false);
    assert.equal((await ours()).length, 0);
    await call("PUT", "/admin/suppliers/auto-listing/settings", fixtureSettings);

    const run = await call("POST", "/admin/suppliers/auto-listing/run", {});
    assert.equal(run.statusCode, 200, run.body);
    assert.match(String(run.headers["cache-control"]), /no-store/);
    const plans = await ours();
    assert.deepEqual(plans.map((p) => p.product.slug).sort(), [GPT, WISPR], run.body);
    for (const plan of plans) {
      assert.equal(plan.source, "SUPPLIER");
      assert.equal(readMappings(plan.supplierMappings).length, 1);
      assert.equal(matchingOffers(plan, await catalogs()).length, 1, "Listed plan is backed by the live offer");
    }
    const wisprPlan = plans.find((p) => p.product.slug === WISPR)!;
    const plusPlan = plans.find((p) => p.product.slug === GPT)!;
    assert.equal(wisprPlan.durationDays, 365);
    assert.equal(readVariant(wisprPlan.variant)!.warranty.kind, "NONE");

    const status = await call("GET", "/admin/suppliers/auto-listing", undefined);
    assert.equal(status.statusCode, 200);
    assert.match(String(status.headers["cache-control"]), /no-store/);
    const queue = (status.json().queue as { id: string; offer: string; reason: string }[]).filter(
      (q) => q.offer.startsWith("canboso2:"),
    );
    assert.deepEqual(queue.map((q) => q.reason).sort(), ["UNCLEAR_DURATION", "UNKNOWN_BRAND"]);
    assert(!queue.some((q) => q.offer.endsWith(":gmail")), "Excluded offers are not queued");

    // A second pass is idempotent.
    await call("POST", "/admin/suppliers/auto-listing/run", {});
    assert.equal((await ours()).length, 2, "A second pass is idempotent");

    // Description-only drift goes back on sale; a duration change stays in review.
    upstream = upstream.map((p) =>
      p.productId === "plus"
        ? product("plus", p.name, "Private account, updated wording.")
        : p.productId === "wispr"
          ? product("wispr", "Wispr Flow Pro 1M")
          : p,
    );
    await sync();
    const ourIds = new Set([plusPlan.id, wisprPlan.id]);
    const review = async () => (await mappingReview()).items.filter((i) => ourIds.has(i.planId));
    assert.equal((await review()).length, 2);
    const drift = await call("POST", "/admin/suppliers/auto-listing/run", {});
    assert.equal(drift.statusCode, 200, drift.body);
    const left = await review();
    assert.deepEqual(left.map((i) => i.externalId), ["wispr"]);
    const plusNow = await prisma.productPlan.findUniqueOrThrow({ where: { id: plusPlan.id } });
    assert.equal(matchingOffers(plusNow, await catalogs()).length, 1, "Wording-only change is back on sale");
    assert.equal(matchingOffers((await prisma.productPlan.findUniqueOrThrow({ where: { id: wisprPlan.id } })), await catalogs()).length, 0, "Changed duration stays off sale");

    // A matching plan that still holds another stale mapping cannot take a new offer;
    // the offer gets its own plan instead of failing on every run.
    upstream = [...upstream, product("wispr2", "Wispr Flow Pro 12M")];
    await sync();
    await call("POST", "/admin/suppliers/auto-listing/run", {});
    const wisprPlans = (await ours()).filter((p) => p.product.slug === WISPR);
    assert.equal(wisprPlans.length, 2, "Offer blocked from the stale plan gets its own plan");
    const failures = (await call("GET", "/admin/suppliers/auto-listing", undefined))
      .json()
      .log.filter((e: { action: string; offer?: string }) => e.action === "FAILED" && e.offer === "canboso2:wispr2");
    assert.equal(failures.length, 0);

    // Queue: approval lists with the administrator's terms; dismissal is remembered.
    const unclear = queue.find((q) => q.reason === "UNCLEAR_DURATION")!;
    const mystery = queue.find((q) => q.reason === "UNKNOWN_BRAND")!;
    const chatgpt = await prisma.product.findUniqueOrThrow({ where: { slug: GPT } });
    const denied = await call(
      "POST",
      `/admin/suppliers/auto-listing/queue/${unclear.id}/approve`,
      { productId: chatgpt.id, label: "x", durationDays: 30, variant: {} },
    );
    assert.equal(denied.statusCode, 400);
    const approved = await call("POST", `/admin/suppliers/auto-listing/queue/${unclear.id}/approve`, {
      productId: chatgpt.id,
      label: "ChatGPT Plus 3 Months",
      durationDays: 90,
      variant: {
        plan: "ChatGPT Plus",
        access: "PERSONAL",
        fulfillment: "ACCOUNT",
        delivery: "AUTOMATIC",
        warranty: { kind: "NONE" },
        region: "UNSPECIFIED",
        quota: "UNSPECIFIED",
      },
    });
    assert.equal(approved.statusCode, 200, approved.body);
    const dismissed = await call("POST", `/admin/suppliers/auto-listing/queue/${mystery.id}/dismiss`, {});
    assert.equal(dismissed.statusCode, 200, dismissed.body);
    assert.equal(
      (await call("POST", `/admin/suppliers/auto-listing/queue/${mystery.id}/dismiss`, {})).statusCode,
      404,
    );
    await call("POST", "/admin/suppliers/auto-listing/run", {});
    const after = (await call("GET", "/admin/suppliers/auto-listing", undefined)).json();
    assert.equal(
      after.queue.filter((q: { offer: string }) => q.offer.startsWith("canboso2:")).length,
      0,
      "Approved and dismissed offers are not queued again",
    );

    // Daily report goes through the injected notifier once per day.
    const sent: string[] = [];
    const notify = async (text: string) => void sent.push(text);
    assert.equal(await __test.maybeReport(notify), true);
    assert.equal(await __test.maybeReport(notify), false);
    assert.equal(sent.length, 1);
    assert.match(sent[0], /پلن جدید: [2-9]/);
    assert.match(sent[0], /نگاشت تأییدشده خودکار: [1-9]/);
    console.log(
      "PASS: auto-listing access, listing, idempotency, safe drift, queue approval/dismissal and daily report",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
