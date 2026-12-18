/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { prisma } = require("/app/apps/api/dist/lib/prisma");
const {
  catalogs,
  matchingOffers,
  verifyMappings,
} = require("/app/apps/api/dist/modules/suppliers/suppliers.service");

const sku = {
  supplier: "canboso2",
  externalId: "6a66defc3619f83cd25cc17d",
  fingerprint: "5ae771c066854b1015cde6a65eac8ef86e45232e948824d76829e288a0715aaf",
};
const variant = {
  plan: "ChatGPT Plus",
  access: "PERSONAL",
  fulfillment: "ACCOUNT",
  delivery: "MANUAL",
  region: "UNSPECIFIED",
  quota: "UNSPECIFIED",
  warranty: { kind: "NONE", days: 0, coverage: "NONE" },
};

async function main() {
  assert(process.argv.length === 2 || (process.argv.length === 3 && process.argv[2] === "--apply"));
  const apply = process.argv[2] === "--apply";
  const all = await catalogs();
  const supplierMappings = await verifyMappings([sku], variant, 30);
  const data = {
    label: "ChatGPT Plus یک‌ماهه · حساب اختصاصی Best Seller",
    durationDays: 30,
    price: 10,
    currency: "IRR",
    source: "SUPPLIER",
    isActive: true,
    sortOrder: 101,
    supplierInquiryOnly: true,
    activationTerms:
      "حساب آمادهٔ اختصاصی یک‌ماهه ارائه می‌شود. فروشنده ضمانت کامل اشتراک را با استثنای خطاهای ناشی از تغییر روش ورود یا احراز هویت و نقض شرایط استفاده ذکر کرده است. روش تحویل و پوشش ضمانت را پیش از سفارش از پشتیبانی استعلام کنید.",
    variant,
    supplierMappings,
  };
  const matches = matchingOffers({ ...data, id: "best-seller-preview" }, all);
  assert(
    matches.some(({ offer }) => offer.externalId === sku.externalId),
    "No fresh in-stock match",
  );
  const save = async (db) => {
    if (apply) await db.$queryRaw`SELECT id FROM products WHERE slug = 'chatgpt' FOR UPDATE`;
    const product = await db.product.findUniqueOrThrow({
      where: { slug: "chatgpt", isActive: true },
      select: {
        id: true,
        plans: { select: { isActive: true, supplierInquiryOnly: true, supplierMappings: true } },
      },
    });
    const existing = product.plans.find(
      (plan) =>
        Array.isArray(plan.supplierMappings) &&
        plan.supplierMappings.some(
          (entry) => entry.supplier === sku.supplier && entry.externalId === sku.externalId,
        ),
    );
    if (existing) {
      assert(
        existing.isActive && existing.supplierInquiryOnly,
        "Existing plan requires operator review",
      );
      return "already mapped";
    }
    if (!apply) return "ready for inquiry";
    await db.productPlan.create({ data: { ...data, productId: product.id } });
    return "inquiry added";
  };
  console.log(await (apply ? prisma.$transaction(save) : save(prisma)));
}

main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
