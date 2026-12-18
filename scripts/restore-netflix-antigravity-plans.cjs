/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { prisma } = require("/app/apps/api/dist/lib/prisma");
const {
  catalogs,
  verifyMappings,
} = require("/app/apps/api/dist/modules/suppliers/suppliers.service");

const plans = [
  {
    slug: "netflix",
    plan: "Netflix Premium 4K",
    label: "نتفلیکس پریمیوم 4K · یک پروفایل · ۳۰ روزه",
    access: "SHARED",
    fulfillment: "ACCOUNT",
    quota: "1 profile",
    activationTerms:
      "دسترسی ۳۰روزه به یک جایگاه در اشتراک نتفلیکس پریمیوم 4K است. شرایط فعال‌سازی، محدودیت دستگاه و امکان استفاده روی تلویزیون را پیش از سفارش از پشتیبانی استعلام کنید.",
    supplier: "toolsmarket",
    externalId: "1280",
    fingerprint: "4cf3dfbab9620c3802af8ac9dff380b99f9ce03a704c22e4291dd2f9ab46458f",
  },
  {
    slug: "antigravity",
    plan: "Google Antigravity",
    label: "گوگل آنتی‌گراویتی · مدیر خانواده · ۳۰ روزه",
    access: "TEAM",
    fulfillment: "CODE",
    quota: "25,000 credits",
    activationTerms:
      "دسترسی از طریق اجارهٔ گروه خانوادگی Gemini Ultra با سهمیهٔ Antigravity 20x و ۲۵٬۰۰۰ اعتبار طبق توضیح عرضه است. مهلت فعال‌سازی کد هفت روز است. برای فعال‌سازی به حساب گوگل بدون اشتراک Google One و بدون پروفایل پرداخت فعال نیاز دارید. شرایط ضمانت را پیش از سفارش از پشتیبانی استعلام کنید.",
    supplier: "canboso2",
    externalId: "6b04af54751552cecb442957",
    fingerprint: "0e7cdd5d34f2a4f5c4f3ee10e2b24a9de3350a63b32fb58205744b818f827b15",
  },
];

async function main() {
  assert(process.argv.length === 2 || (process.argv.length === 3 && process.argv[2] === "--apply"));
  const apply = process.argv[2] === "--apply";
  const all = await catalogs();
  const ready = [];
  for (const {
    slug,
    plan,
    label,
    access,
    fulfillment,
    quota,
    activationTerms,
    ...mapping
  } of plans) {
    const snapshot = all.get(mapping.supplier);
    const age = Date.now() - Date.parse(snapshot?.fetchedAt);
    assert(age >= 0 && age < 60_000, `${slug}: supplier snapshot is stale`);
    const offer = snapshot.offers.find((row) => row.externalId === mapping.externalId);
    assert(
      offer?.fingerprint === mapping.fingerprint && offer.stock > 0 && !offer.flags.length,
      `${slug}: offer changed or is unavailable`,
    );
    const variant = {
      plan,
      access,
      fulfillment,
      quota,
      region: "UNSPECIFIED",
      delivery: "MANUAL",
      warranty: { kind: "NONE", days: 0, coverage: "NONE" },
    };
    const supplierMappings = await verifyMappings([mapping], variant, 30);
    ready.push({
      slug,
      mapping,
      data: {
        label,
        activationTerms,
        variant,
        supplierMappings,
        durationDays: 30,
        price: 10,
        currency: "IRR",
        source: "SUPPLIER",
        supplierInquiryOnly: true,
        isActive: true,
        sortOrder: 100,
      },
    });
  }
  const action = async (db) => {
    const result = [];
    for (const { slug, mapping, data } of ready) {
      if (apply) await db.$queryRaw`SELECT id FROM products WHERE slug = ${slug} FOR UPDATE`;
      const product = await db.product.findUniqueOrThrow({
        where: { slug, isActive: true },
        select: { id: true, plans: { select: { supplierMappings: true } } },
      });
      const exists = product.plans.some(
        ({ supplierMappings }) =>
          Array.isArray(supplierMappings) &&
          supplierMappings.some(
            (row) => row.supplier === mapping.supplier && row.externalId === mapping.externalId,
          ),
      );
      if (apply && !exists)
        await db.productPlan.create({ data: { ...data, productId: product.id } });
      result.push(
        `${slug} ${exists ? "already mapped" : apply ? "inquiry added" : "ready for inquiry"}`,
      );
    }
    return result;
  };
  const result = apply ? await prisma.$transaction(action) : await action(prisma);
  console.log(result.join("\n"));
}

main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
