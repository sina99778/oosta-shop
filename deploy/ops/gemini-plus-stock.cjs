/* eslint-disable @typescript-eslint/no-require-imports */
"use strict";

const assert = require("node:assert/strict");
const root = process.cwd();
const { prisma } = require(root + "/dist/lib/prisma");
const { syncCatalog, verifyMappings } = require(root + "/dist/modules/suppliers/suppliers.service");
const { variantSchema } = require(root + "/dist/modules/suppliers/variant");
const { blocksAutomaticPurchase } = require(root + "/dist/modules/suppliers/catalog");
const apply = process.argv.includes("--apply");

const plans = [
  {
    supplier: "aitoolify",
    externalId: "150",
    durationDays: 180,
    expected: /Gemini Plus 6 Months/i,
    label: "Gemini Plus · لینک فعال‌سازی شش‌ماهه",
    fulfillment: "CODE",
    access: "PERSONAL",
    delivery: "AUTOMATIC",
    sortOrder: 103,
    terms:
      "لینک یک‌بارمصرف است و به حساب گوگل واجد شرایط متصل می‌شود. قبل از فعال‌سازی، بررسی کن که اشتراک فعال Google One با آن تداخل نداشته باشد. طبق توضیح عرضه، برای فعال‌سازی کارت بانکی لازم نیست. پس از فعال‌سازی ضمانت ندارد. پیش از سفارش، شرایط بررسی اعتبار لینک و مهلت پیگیری را با پشتیبانی هماهنگ کن.",
  },
  {
    supplier: "toolsmarket",
    externalId: "885",
    durationDays: 30,
    expected: /Slot Gemini Plus 1 Month\b/i,
    label: "Gemini Plus · دعوت خانوادگی یک‌ماهه",
    fulfillment: "INVITE",
    access: "SHARED",
    delivery: "MANUAL",
    sortOrder: 102,
    terms:
      "این پلن دعوت به گروه خانوادگی گوگل است. پیش از سفارش، واجد شرایط بودن حساب و زمان ارسال دعوت را با پشتیبانی بررسی کن. فقط نشانی ایمیل برای پیگیری دعوت لازم است. رمز و کد تأیید را ارسال نکن.",
  },
  {
    supplier: "toolsmarket",
    externalId: "888",
    durationDays: 90,
    expected: /Slot Gemini Plus 3 Months\b/i,
    label: "Gemini Plus · دعوت خانوادگی سه‌ماهه",
    fulfillment: "INVITE",
    access: "SHARED",
    delivery: "MANUAL",
    sortOrder: 101,
    terms:
      "این پلن دعوت به گروه خانوادگی گوگل است. پیش از سفارش، واجد شرایط بودن حساب و زمان ارسال دعوت را با پشتیبانی بررسی کن. فقط نشانی ایمیل برای پیگیری دعوت لازم است. رمز و کد تأیید را ارسال نکن.",
  },
];

async function main() {
  assert.equal(process.env.NODE_ENV, "production");
  const catalogs = new Map(
    await Promise.all(
      [...new Set(plans.map((plan) => plan.supplier))].map(async (supplier) => [
        supplier,
        await syncCatalog(supplier),
      ]),
    ),
  );
  const product = await prisma.product.findUniqueOrThrow({
    where: { slug: "gemini", isActive: true },
    select: { id: true },
  });
  const updates = [];
  for (const plan of plans) {
    const offer = catalogs
      .get(plan.supplier)
      .offers.find((item) => item.externalId === plan.externalId);
    assert(offer && plan.expected.test(offer.name), "Supplier SKU identity changed");
    assert(
      !blocksAutomaticPurchase(offer) && offer.delivery === plan.delivery,
      "Supplier delivery terms changed",
    );
    assert(offer.warranty.kind === "NONE", "Supplier warranty needs review");
    const variant = variantSchema.parse({
      plan: "Gemini Plus",
      access: plan.access,
      fulfillment: plan.fulfillment,
      delivery: plan.delivery,
      warranty: { kind: "NONE", days: 0, coverage: "NONE" },
      region: "UNSPECIFIED",
      quota: "UNSPECIFIED",
    });
    const supplierMappings = await verifyMappings(
      [
        {
          supplier: plan.supplier,
          externalId: plan.externalId,
          fingerprint: offer.fingerprint,
        },
      ],
      variant,
      plan.durationDays,
    );
    updates.push({
      plan,
      stock: offer.stock,
      data: {
        label: plan.label,
        durationDays: plan.durationDays,
        sortOrder: plan.sortOrder,
        source: "SUPPLIER",
        supplierInquiryOnly: true,
        isActive: true,
        activationTerms: plan.terms,
        variant,
        supplierMappings,
      },
    });
  }
  assert(
    updates.some((update) => update.stock > 0),
    "No reviewed Gemini Plus offer is available",
  );
  if (apply) {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM products WHERE id = ${product.id} FOR NO KEY UPDATE`;
      for (const { plan, data } of updates) {
        const existing = await tx.productPlan.findMany({
          where: { productId: product.id, label: plan.label, source: "SUPPLIER" },
          select: { id: true },
        });
        assert(existing.length <= 1, "Ambiguous Gemini plan");
        if (existing[0]) await tx.productPlan.update({ where: { id: existing[0].id }, data });
        else
          await tx.productPlan.create({
            data: { ...data, productId: product.id, price: 10, currency: "IRR" },
          });
      }
    });
  }
  for (const { plan, stock } of updates)
    console.log(JSON.stringify({ label: plan.label, stock, apply }));
}

main()
  .catch((error) => {
    console.error(
      "GEMINI_STOCK_FAILED",
      error.code ?? error.name,
      error.name === "AssertionError" ? error.message : "",
    );
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
