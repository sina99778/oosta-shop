import assert from "node:assert/strict";
import { inject } from "light-my-request";
import { prisma } from "../src/lib/prisma";
import { createApp } from "../src/app";
import { signAccessToken } from "../src/lib/jwt";
import { generateApiKey } from "../src/lib/apiKey";
import { matchingOffers, catalogs } from "../src/modules/suppliers/suppliers.service";
import { normalizeCatalog } from "../src/modules/suppliers/catalog";
import { readMappings } from "../src/modules/suppliers/variant";

// Changed supplier mappings stay off sale until an administrator re-approves the
// exact offer they reviewed. Text-only drift is classified, never auto-approved.
async function main() {
  assert.equal(process.env.ISOLATED_REGRESSION_DB, "1");
  const admin = await prisma.user.create({
    data: { name: "Mapping review admin", passwordHash: "unused", role: "ADMIN" },
  });
  const buyer = await prisma.user.create({
    data: { name: "Mapping review buyer", passwordHash: "unused" },
  });
  const adminToken = signAccessToken({ sub: admin.id, role: "ADMIN" });
  const buyerToken = signAccessToken({ sub: buyer.id, role: "USER" });
  const key = generateApiKey();
  await prisma.apiKey.create({
    data: { userId: admin.id, name: "fixture", prefix: key.prefix, keyHash: key.hash },
  });
  const app = createApp();
  const call = (
    method: "GET" | "POST" | "PATCH",
    url: string,
    payload?: unknown,
    auth: Record<string, string> = { authorization: `Bearer ${adminToken}` },
  ) => inject(app, { method, url, headers: auth, payload });

  process.env.CANBOSO2_API_KEY = "fixture-review-key";
  const base = {
    productId: "review-1",
    name: "Review fixture Plus 1 Month",
    description: "Private account. Login details are delivered after payment.",
    price: { amount: 2, currency: "USD" },
    availability: { available: 7 },
    productType: "account",
  };
  let upstream: Record<string, unknown> = base;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ success: true, products: [upstream] }), { status: 200 });
  const storeOld = async (product: Record<string, unknown>) => {
    const catalog = normalizeCatalog(
      "canboso2",
      { success: true, products: [product] },
      new Date(Date.now() - 60_000),
    );
    await prisma.siteSetting.upsert({
      where: { key: "suppliers.catalog.canboso2" },
      create: { key: "suppliers.catalog.canboso2", value: JSON.stringify(catalog) },
      update: { value: JSON.stringify(catalog) },
    });
    return catalog.offers[0];
  };
  try {
    // Other suites may leave a fresh canboso2 snapshot; age it so this sync reads the fixture.
    await storeOld(base);
    const sync = await call("POST", "/admin/suppliers/canboso2/sync", {});
    assert.equal(sync.statusCode, 200, sync.body);
    const original = sync.json().catalog.offers[0];
    const category = await prisma.category.create({
      data: { name: "Review fixtures", slug: "review-fixtures" },
    });
    const product = await prisma.product.create({
      data: {
        name: "Review fixture",
        slug: "review-fixture",
        type: "ACCOUNT",
        description: "Fixture",
        categoryId: category.id,
      },
    });
    const variant = {
      plan: "PLUS",
      access: "PERSONAL",
      fulfillment: "ACCOUNT",
      delivery: "AUTOMATIC",
      warranty: { kind: "NONE" },
      region: "GLOBAL",
      quota: "STANDARD",
    };
    const created = await call("POST", `/admin/products/${product.id}/plans`, {
      label: "Review fixture plan",
      durationDays: 30,
      price: 100,
      source: "SUPPLIER",
      variant,
      supplierMappings: [
        { supplier: "canboso2", externalId: "review-1", fingerprint: original.fingerprint },
      ],
    });
    assert.equal(created.statusCode, 201, created.body);
    const planId = created.json().plan.id as string;
    const planRow = () => prisma.productPlan.findUniqueOrThrow({ where: { id: planId } });
    const onSale = async () => matchingOffers(await planRow(), await catalogs()).length;
    assert.equal(await onSale(), 1);

    // Description-only drift: classified TEXT_ONLY, but still off sale until approved.
    await storeOld(base);
    upstream = { ...base, description: "Private account. Updated login instructions." };
    assert.equal((await call("POST", "/admin/suppliers/canboso2/sync", {})).statusCode, 200);
    assert.equal(await onSale(), 0, "Changed offers must not be sold before re-approval");

    const reviewUrl = "/admin/suppliers/mapping-review";
    assert.equal((await call("GET", reviewUrl, undefined, {})).statusCode, 401);
    assert.equal(
      (await call("GET", reviewUrl, undefined, { authorization: `Bearer ${buyerToken}` }))
        .statusCode,
      403,
    );
    assert.equal(
      (await call("GET", reviewUrl, undefined, { "x-api-key": key.raw })).statusCode,
      403,
      "Mapping review requires an administrator session, not an API key",
    );
    const review = await call("GET", reviewUrl);
    assert.equal(review.statusCode, 200, review.body);
    assert.match(String(review.headers["cache-control"]), /no-store/);
    assert(!review.body.includes("fixture-review-key"));
    const items = review.json().items as Array<Record<string, unknown>>;
    assert.equal(items.length, 1);
    const item = items[0] as {
      planId: string;
      supplier: string;
      externalId: string;
      kind: string;
      changedFields: string[];
      blocker: string | null;
      previous: { description: string } | null;
      current: { fingerprint: string; description: string; stock: number };
    };
    assert.equal(item.planId, planId);
    assert.equal(item.kind, "TEXT_ONLY");
    assert.deepEqual(item.changedFields, ["description"]);
    assert.equal(item.blocker, null);
    assert.equal(item.previous?.description, base.description);
    assert.equal(item.current.description, upstream.description);
    assert.equal(item.current.stock, 7);

    const approveUrl = "/admin/suppliers/mapping-review/approve";
    const body = {
      planId,
      supplier: "canboso2",
      externalId: "review-1",
      fingerprint: item.current.fingerprint,
    };
    assert.equal(
      (await call("POST", approveUrl, body, { authorization: `Bearer ${buyerToken}` })).statusCode,
      403,
    );
    assert.equal((await call("POST", approveUrl, body, { "x-api-key": key.raw })).statusCode, 403);
    const stale = await call("POST", approveUrl, { ...body, fingerprint: original.fingerprint });
    assert.equal(stale.statusCode, 409, stale.body);
    assert.equal(stale.json().error.code, "OFFER_CHANGED");
    assert.equal(
      (await call("POST", approveUrl, { ...body, planId: "missing-plan" })).statusCode,
      404,
    );
    assert.equal(
      (await call("POST", approveUrl, { ...body, externalId: "not-mapped" })).statusCode,
      404,
    );
    assert.equal((await call("POST", approveUrl, { ...body, extra: true })).statusCode, 400);
    assert.equal(await onSale(), 0, "Rejected approvals must not change the mapping");

    const approved = await call("POST", approveUrl, body);
    assert.equal(approved.statusCode, 200, approved.body);
    assert.equal(await onSale(), 1);
    const [mapping] = readMappings((await planRow()).supplierMappings);
    assert.equal(mapping.fingerprint, item.current.fingerprint);
    assert.equal((await call("GET", reviewUrl)).json().items.length, 0);
    const drift = await prisma.siteSetting.findUnique({
      where: { key: "suppliers.mappingDrift" },
    });
    assert(!drift || !drift.value.includes("review-1"), "Approval clears the drift snapshot");
    const replay = await call("POST", approveUrl, body);
    assert.equal(replay.statusCode, 409, "Approving an unchanged mapping is rejected");

    // Name drift is critical: still reviewable, never mislabelled as text-only.
    const textApproved = upstream;
    await storeOld(textApproved);
    upstream = { ...textApproved, name: "Review fixture Plus 1 Week" };
    assert.equal((await call("POST", "/admin/suppliers/canboso2/sync", {})).statusCode, 200);
    const critical = (await call("GET", reviewUrl)).json().items[0];
    assert.equal(critical.kind, "CRITICAL");
    assert(critical.changedFields.includes("name"));
    assert.equal(await onSale(), 0);

    // A change that introduces a sensitive manual flow cannot be re-approved here.
    await storeOld(textApproved);
    upstream = {
      ...textApproved,
      description: "Send your email and password to the seller after payment.",
    };
    assert.equal((await call("POST", "/admin/suppliers/canboso2/sync", {})).statusCode, 200);
    const sensitive = (await call("GET", reviewUrl)).json().items[0];
    assert.equal(sensitive.kind, "CRITICAL");
    assert.equal(sensitive.blocker, "OFFER_REQUIRES_REVIEW");
    const blocked = await call("POST", approveUrl, {
      ...body,
      fingerprint: sensitive.current.fingerprint,
    });
    assert.equal(blocked.statusCode, 409, blocked.body);
    assert.equal(blocked.json().error.code, "OFFER_REQUIRES_REVIEW");
    assert.equal(await onSale(), 0);

    // A mapping approved for an older variant is stale and must be remapped in the plan editor.
    upstream = { ...textApproved, description: "Private account. Third revision." };
    await storeOld(textApproved);
    assert.equal((await call("POST", "/admin/suppliers/canboso2/sync", {})).statusCode, 200);
    const third = (await call("GET", reviewUrl)).json().items[0];
    const stored = readMappings((await planRow()).supplierMappings);
    await prisma.productPlan.update({
      where: { id: planId },
      data: { supplierMappings: stored.map((m) => ({ ...m, variantKey: "0".repeat(64) })) },
    });
    const staleVariant = await call("POST", approveUrl, {
      ...body,
      fingerprint: third.current.fingerprint,
    });
    assert.equal(staleVariant.statusCode, 409, staleVariant.body);
    assert.equal(staleVariant.json().error.code, "MAPPING_STALE");
    console.log("[PASS] changed supplier mappings require exact administrator re-approval");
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
