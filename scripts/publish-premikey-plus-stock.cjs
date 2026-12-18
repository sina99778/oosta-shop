/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { prisma } = require("/app/apps/api/dist/lib/prisma");
const { fetchCatalog } = require("/app/apps/api/dist/modules/suppliers/catalog");
const { liveSupplierRegistry } = require("/app/apps/api/dist/modules/suppliers/live-adapters");
const { verifyMappings } = require("/app/apps/api/dist/modules/suppliers/suppliers.service");
const { readMappings, readVariant } = require("/app/apps/api/dist/modules/suppliers/variant");

const supplier = "canboso2";
const commonTerms =
  "حساب اختصاصی آماده تحویل می‌شود و مدت اشتراک ۳۰ روز است. پس از تحویل، وضعیت Plus را در حساب بررسی کنید. برای پیگیری، شمارهٔ سفارش و شرح خطا را در تیکت اوستا بنویسید. رمز یا کد تأیید را در تیکت وارد نکنید.";
const exclusions = "پوشش این عرضه شامل Codex، ابزارهای متصل شخص ثالث یا بازیابی رمز و تنظیمات دومرحله‌ای نزد فروشنده نمی‌شود.";
const entries = [
  {
    planId: "cmwgco8300001q7lvoqsvd0pg",
    externalId: "6b15545cbd48cd54f6cc6ec3",
    fingerprint: "72d700b9e3d44b75767b307c1e64733f3a95253c8018f08799799b2a47e407f4",
    label: "ChatGPT Plus یک‌ماهه · ضمانت کامل ۳۰ روزه",
    terms: "۳۰ روز پوشش برای اشتراک ChatGPT Plus از زمان تحویل. برای خطای ورود اولیه یا قطع اشتراک، از اوستا پیگیری کنید.",
    sortOrder: 100,
    full: true,
  },
  {
    externalId: "6b1543e2bd48cd54f6c76b1a",
    fingerprint: "8a5c73e686ac96d492679e6d5dd9fa1222c07d06291259f531197cd905b94f42",
    label: "ChatGPT Plus یک‌ماهه · ضمانت ۲۴ ساعته",
    terms: "فروشنده برای این عرضه ۲۴ ساعت ضمانت اعلام کرده است. مدت اشتراک یک ماه است.",
    sortOrder: 85,
  },
  {
    planId: "cmx9vd63c0005qm604h0juhpa",
    externalId: "6b131df70749f24ac41bfef3",
    fingerprint: "58e21bc894d865841f896f3324c88d28524d8acd58cc2225ca8f59c7b147b2a4",
    label: "ChatGPT Plus یک‌ماهه · ضمانت ۱۵ روزه",
    terms: "پوشش اعلامی فروشنده برای قطع اشتراک ۱۵ روز است. در صورت پذیرش درخواست، فروشنده جبران را بر اساس روزهای استفاده‌نشده محاسبه می‌کند. مشکل ورود اولیه را با ضمانت لاگین اوستا پیگیری کنید.",
    sortOrder: 90,
  },
  {
    externalId: "6b147067faac233a53f2c485",
    fingerprint: "c1f24d0e58114552f0ffdb22d01f21f55f074313401ba3bb8b0f0e0a41b4dbf3",
    label: "ChatGPT Plus آزمایشی یک‌ماهه · ضمانت ۲۰ روزه",
    terms: "فروشنده این عرضه را پلن آزمایشی معرفی کرده و در عنوان آن ۲۰ روز ضمانت ذکر کرده است. خطاهای ناشی از تغییر تنظیمات ورود یا استفاده از ابزارهای ثالث تحت پوشش فروشنده نیستند.",
    sortOrder: 89,
  },
  {
    planId: "cmx9vd63b0000qm60hz770wjy",
    externalId: "6b13df0ebea594a128d6d45b",
    fingerprint: "3121e1c26816ac764a192ffc6fc6ee94d9ee5abd269856926adf3d5df41c6d25",
    label: "ChatGPT Plus یک‌ماهه · ضمانت لاگین اوستا",
    terms: "ضمانت لاگین اوستا تحویل سالم و اولین ورود را پوشش می‌دهد. برای ادامهٔ دوره از طرف فروشنده ضمانتی ارائه نشده است.",
    sortOrder: 84,
  },
];

async function main() {
  const [flag] = process.argv.slice(2);
  assert(process.argv.length <= 3 && (!flag || flag === "--apply"));
  const product = await prisma.product.findUniqueOrThrow({
    where: { slug: "chatgpt", isActive: true },
    select: { id: true, type: true },
  });
  assert.equal(product.type, "ACCOUNT");
  const adapter = liveSupplierRegistry().get(supplier);
  assert(adapter, "PremiKey purchase adapter unavailable");
  const catalog = await fetchCatalog(supplier);
  const changes = [];
  for (const entry of entries) {
    const offer = catalog.offers.find((item) => item.externalId === entry.externalId);
    if (!offer || offer.fingerprint !== entry.fingerprint || offer.delivery !== "AUTOMATIC" || !(offer.stock > 0) || offer.flags.length) {
      console.log("SKIP changed or unavailable: " + entry.label);
      continue;
    }
    const plan = await prisma.productPlan.findFirst({
      where: {
        productId: product.id,
        source: "SUPPLIER",
        ...(entry.planId ? { id: entry.planId } : { label: entry.label }),
      },
      include: { _count: { select: { orderItems: true, inventory: true, cartLines: true, supplierCheckoutQuotes: true } } },
    });
    if (entry.planId) assert(plan?.isActive, "Expected active existing plan");
    const variant = {
      plan: "ChatGPT Plus",
      access: "PERSONAL",
      fulfillment: "ACCOUNT",
      delivery: "AUTOMATIC",
      warranty: entry.full
        ? { kind: "WARRANTED", days: 30, coverage: "FULL" }
        : { kind: "NONE", days: 0, coverage: "NONE" },
      region: "UNSPECIFIED",
      quota: "UNSPECIFIED",
    };
    const unchanged = plan?.durationDays === 30 && JSON.stringify(readVariant(plan.variant)) === JSON.stringify(readVariant(variant));
    if (plan && !unchanged) {
      assert(Object.values(plan._count).every((count) => count === 0), "Cannot change a referenced plan");
    }
    await adapter.quote({
      externalId: offer.externalId,
      quantity: 1,
      maximumCost: offer.cost,
      currency: offer.currency,
      productType: product.type,
      fingerprint: offer.fingerprint,
      estimateWithoutWallet: true,
    });
    const [mapping] = await verifyMappings([{ supplier, externalId: offer.externalId, fingerprint: offer.fingerprint }], variant, 30);
    const existing = unchanged ? readMappings(plan.supplierMappings) : [];
    const supplierMappings = [
      ...existing.filter((item) => item.supplier !== supplier || item.externalId !== offer.externalId),
      { ...mapping, ...(entry.full ? {} : { relistKey: offer.relistKey }) },
    ];
    assert(supplierMappings.length <= 20);
    changes.push({ plan, data: {
      label: entry.label,
      sortOrder: entry.sortOrder,
      activationTerms: [commonTerms, entry.terms, exclusions].join("\n\n"),
      durationDays: 30,
      variant,
      supplierMappings,
      supplierInquiryOnly: false,
    } });
  }
  assert(changes.length, "No reviewed, stocked offers found");
  console.log(`${flag ? "APPLY" : "DRY-RUN"} verified ${changes.length} plans`);
  if (!flag) return;
  await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw`SELECT id FROM products WHERE id = ${product.id} AND "isActive" = true FOR UPDATE`;
    assert.equal(locked.length, 1, "The product was deactivated during verification");
    for (const { plan, data } of changes) {
      if (plan) {
        const { count } = await tx.productPlan.updateMany({
          where: { id: plan.id, updatedAt: plan.updatedAt, isActive: true },
          data,
        });
        assert.equal(count, 1, "The plan changed during verification");
      } else {
        const existing = await tx.productPlan.findFirst({ where: { productId: product.id, label: data.label } });
        assert(!existing, "The plan was created concurrently");
        await tx.productPlan.create({
          data: { ...data, productId: product.id, price: 10, currency: "IRR", source: "SUPPLIER" },
        });
      }
    }
  });
}

main()
  .catch((error) => {
    console.error(error.code ?? error.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
