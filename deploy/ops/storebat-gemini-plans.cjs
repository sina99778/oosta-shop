/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { prisma } = require("/app/apps/api/dist/lib/prisma");
const {
  catalogs,
  verifyMappings,
} = require("/app/apps/api/dist/modules/suppliers/suppliers.service");
const { variantSchema } = require("/app/apps/api/dist/modules/suppliers/variant");

const supplier = "ventebot";
const plans = [
  {
    externalId: "114",
    fingerprint: "5ec4b40a7144b65a8595dd575e71da0f52ed1f07123fcf2d385932bf98edfe55",
    label: "Gemini Plus یک‌ساله · لینک فعال‌سازی با کارت پرداخت",
    plan: "Gemini Plus",
    quota: "400 GB",
    region: "UNSPECIFIED",
    inquiryOnly: false,
    sortOrder: 111,
    terms:
      "لینک فعال‌سازی یک‌بارمصرف برای حساب شخصی گوگل است. پیش از خرید، واجد شرایط بودن حساب و دسترسی به کارت پرداخت پذیرفته‌شده توسط گوگل را بررسی کنید. فعال‌سازی را فقط روی حساب مقصد شروع کنید، چون پس از استفاده لینک به همان حساب متصل می‌شود. این پلن طبق شرایط عرضه ۴۰۰ گیگابایت فضای Google One دارد و پس از فعال‌سازی بدون ضمانت است.",
  },
  {
    externalId: "137",
    fingerprint: "1f38bcb934175adf84be4348e0e31356c44ab0aa53a8a15b86ef38d13b4f9f62",
    label: "Gemini Pro دانشجویی یک‌ساله · کد و بررسی شرایط",
    plan: "Gemini Pro دانشجویی",
    quota: "UNSPECIFIED",
    region: "US",
    inquiryOnly: true,
    sortOrder: 110,
    terms:
      "این گزینه به پیشنهاد دانشجویی Google AI Pro مربوط است. واجد شرایط بودن حساب و تأیید وضعیت دانشجویی در مسیر رسمی گوگل لازم است. پیش از هر پرداخت، شرایط و نیاز به کارت پرداخت را با پشتیبانی بررسی کنید. لینک خصوصی احراز هویت، مدارک، رمز یا کد ورود را برای پشتیبانی یا سرویس دیگری نفرستید. برای بررسی شرایط از [راهنمای رسمی Google One](https://support.google.com/googleone/answer/17422238) استفاده کنید. ضمانت عرضه ثبت نشده است.",
  },
];

async function main() {
  assert(process.argv.length === 2 || (process.argv.length === 3 && process.argv[2] === "--apply"));
  const apply = process.argv[2] === "--apply";
  const catalog = (await catalogs()).get(supplier);
  const age = Date.now() - Date.parse(catalog?.fetchedAt);
  assert(age >= 0 && age < 60_000, "StoreBat catalog is stale");
  const rows = [];
  for (const plan of plans) {
    const offer = catalog.offers.find(({ externalId }) => externalId === plan.externalId);
    assert(offer?.fingerprint === plan.fingerprint && offer.stock > 0, "Offer changed or sold out");
    assert(!offer.flags.length && offer.delivery === "AUTOMATIC", "Review delivery terms");
    const variant = variantSchema.parse({
      plan: plan.plan,
      access: "PERSONAL",
      fulfillment: "CODE",
      delivery: "AUTOMATIC",
      warranty: { kind: "NONE", days: 0, coverage: "NONE" },
      region: plan.region,
      quota: plan.quota,
    });
    const durationDays = 365;
    const supplierMappings = await verifyMappings(
      [{ supplier, externalId: plan.externalId, fingerprint: plan.fingerprint }],
      variant,
      durationDays,
    );
    rows.push({
      offer,
      data: {
        label: plan.label,
        durationDays,
        variant,
        source: "SUPPLIER",
        supplierMappings,
        supplierInquiryOnly: plan.inquiryOnly,
        isActive: true,
        activationTerms: plan.terms,
        sortOrder: plan.sortOrder,
      },
    });
  }

  const published = await prisma.$transaction(async (tx) => {
    const product = await tx.product.findUniqueOrThrow({
      where: { slug: "gemini", isActive: true },
      select: { id: true },
    });
    if (apply) await tx.$queryRaw`SELECT id FROM products WHERE id = ${product.id} FOR UPDATE`;
    const existing = await tx.productPlan.findMany({
      where: { productId: product.id },
      select: { id: true, label: true, source: true, supplierMappings: true },
    });
    const result = [];
    for (const { offer, data } of rows) {
      const mapped = existing.filter(
        (plan) =>
          Array.isArray(plan.supplierMappings) &&
          plan.supplierMappings.some(
            (item) => item?.supplier === supplier && item?.externalId === offer.externalId,
          ),
      );
      const named = existing.filter((plan) => plan.label === data.label);
      assert(mapped.length <= 1 && named.length <= 1, "Ambiguous Gemini plan");
      assert(!named[0] || named[0].id === mapped[0]?.id, "An unrelated plan uses this label");
      assert(!mapped[0] || mapped[0].source === "SUPPLIER", "Unexpected existing source");
      const change = apply
        ? mapped[0]
          ? await tx.productPlan.update({ where: { id: mapped[0].id }, data, select: { id: true } })
          : await tx.productPlan.create({
              data: { ...data, productId: product.id, price: 10, currency: "IRR" },
              select: { id: true },
            })
        : mapped[0];
      result.push({
        id: change?.id,
        label: data.label,
        stock: offer.stock,
        inquiryOnly: data.supplierInquiryOnly,
      });
    }
    return result;
  });
  console.log(JSON.stringify({ apply, published }));
}

main()
  .catch((error) => {
    console.error(error.code ?? error.name, error.name === "AssertionError" ? error.message : "");
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
