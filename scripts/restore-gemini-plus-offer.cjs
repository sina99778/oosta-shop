/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { prisma } = require("/app/apps/api/dist/lib/prisma");
const { fetchCatalog } = require("/app/apps/api/dist/modules/suppliers/catalog");
const { liveSupplierRegistry } = require("/app/apps/api/dist/modules/suppliers/live-adapters");
const { verifyMappings } = require("/app/apps/api/dist/modules/suppliers/suppliers.service");
const { readMappings, readVariant } = require("/app/apps/api/dist/modules/suppliers/variant");

const supplier = "ventebot";
const externalId = "163";
const fingerprint = "07fc8beb838f622e0850400f6515d735367e1dd5f21eec75d5205b20dc6a136f";
const planId = "cmwwc02gk0001mmc5dng8h6c7";
const activationTerms =
  "لینک فعال‌سازی یک‌بارمصرف برای حساب شخصی گوگل است. پیش از باز کردن لینک، واجد شرایط بودن حساب و دسترسی به کارت پرداخت پذیرفته‌شده توسط گوگل را بررسی کنید. لینک را فقط در حساب مقصد باز کنید. فروشنده برای نگهداری لینک ۱۲ ساعت اعلام کرده است و پس از فعال‌سازی پوشش ادامهٔ اشتراک ارائه نمی‌دهد. ضمانت لاگین اوستا مربوط به تحویل سالم و فعال‌سازی اولیه طبق شرایط پلن است. این پلن طبق توضیح عرضه ۴۰۰ گیگابایت فضای Google One دارد.";

async function main() {
  const [flag] = process.argv.slice(2);
  assert(process.argv.length <= 3 && (!flag || flag === "--apply"));
  const plan = await prisma.productPlan.findFirstOrThrow({
    where: { id: planId, isActive: true, source: "SUPPLIER", product: { slug: "gemini", isActive: true } },
    include: { product: { select: { type: true } } },
  });
  const variant = readVariant(plan.variant);
  assert(variant?.plan === "Gemini Plus" && variant.fulfillment === "CODE" && variant.delivery === "AUTOMATIC");
  assert.equal(variant.warranty.kind, "NONE");
  assert.equal(plan.durationDays, 365);

  const adapter = liveSupplierRegistry().get(supplier);
  assert(adapter, "VenteBot purchase adapter is unavailable");
  const catalog = await fetchCatalog(supplier);
  const offer = catalog.offers.find((entry) => entry.externalId === externalId);
  assert(offer?.fingerprint === fingerprint && offer.relistKey && offer.stock > 0 && !offer.flags.length);
  await adapter.quote({
    externalId,
    quantity: 1,
    maximumCost: offer.cost,
    currency: offer.currency,
    productType: plan.product.type,
    fingerprint,
    estimateWithoutWallet: true,
  });
  const [verified] = await verifyMappings([{ supplier, externalId, fingerprint }], variant, plan.durationDays);
  const existing = readMappings(plan.supplierMappings);
  if (!flag) {
    console.log("DRY-RUN: verified Gemini Plus yearly redemption link and supplier quote");
    return;
  }
  const updated = await prisma.productPlan.updateMany({
    where: { id: planId, updatedAt: plan.updatedAt, isActive: true },
    data: {
      activationTerms,
      supplierMappings: [
        ...existing.filter((mapping) => mapping.supplier !== supplier || !["114", externalId].includes(mapping.externalId)),
        { ...verified, relistKey: offer.relistKey },
      ],
    },
  });
  assert.equal(updated.count, 1, "The plan changed during verification");
  console.log("APPLIED: verified Gemini Plus yearly redemption link");
}

main()
  .catch((error) => {
    console.error(error.code ?? error.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
