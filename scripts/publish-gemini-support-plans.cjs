/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { prisma } = require("/app/apps/api/dist/lib/prisma");
const {
  catalogs,
  verifyMappings,
} = require("/app/apps/api/dist/modules/suppliers/suppliers.service");

const entries = [
  {
    id: "cmwfqmkoq000enj01kdoxomx9",
    label: "Gemini Plus · لینک فعال‌سازی شش‌ماهه",
    plan: "Gemini Plus",
    durationDays: 180,
    fulfillment: "CODE",
    access: "PERSONAL",
    quota: "400 GB",
    region: "UNSPECIFIED",
    terms:
      "لینک روی حساب شخصی گوگل فعال می‌شود و طبق توضیح عرضه برای فعال‌سازی کارت پرداخت لازم نیست. مهلت اعلام‌شده برای نگهداری لینک ۱۲ ساعت است. پیش از پرداخت، شرایط حساب و پوشش فعال‌سازی را در تلگرام با پشتیبانی بررسی کنید.",
    mapping: {
      supplier: "getdigitaltools",
      externalId: "169",
      fingerprint: "efb8c4fe1e061eadd6b8126df37a09d089e162a674aed161d3f4fd83ba4c275b",
    },
  },
  {
    id: "cmwtew9p60003le3htfyod52n",
    label: "Gemini Plus · دعوت خانوادگی سه‌ماهه",
    plan: "Gemini Plus",
    durationDays: 90,
    fulfillment: "INVITE",
    access: "SHARED",
    quota: "400 GB",
    region: "UNSPECIFIED",
    terms:
      "دسترسی سه‌ماهه با دعوت به گروه خانوادگی روی حساب گوگل خودتان فعال می‌شود و به عضویت در گروه وابسته است. شرایط پذیرش دعوت، زمان تحویل و ضمانت را پیش از پرداخت در تلگرام تأیید کنید.",
    mapping: {
      supplier: "canboso2",
      externalId: "6afc691ed8b8b2c2b4c7a201",
      fingerprint: "beda31782b4b3c7e54d5f3def9c53a8dda72fe1375d09aaf7a459c4c6fa3d2c5",
    },
  },
  {
    label: "Gemini Pro · کد یک‌ساله مخصوص حساب جدید",
    plan: "Gemini Pro",
    durationDays: 365,
    fulfillment: "CODE",
    access: "PERSONAL",
    quota: "UNSPECIFIED",
    region: "UNSPECIFIED",
    terms:
      "این کد برای حساب جدید گوگل معرفی شده است. پیش از پرداخت، واجد شرایط بودن حساب و شرایط تحویل و ضمانت را در تلگرام با پشتیبانی نهایی کنید.",
    mapping: {
      supplier: "getdigitaltools",
      externalId: "42",
      fingerprint: "00f5e037aa85c577fc8387606392b4d26cb78995ed7793ac2120a8e80fea65a7",
    },
  },
  {
    label: "Gemini Pro دانشجویی یک‌ساله · راهنمای فعال‌سازی",
    plan: "Gemini Pro دانشجویی",
    durationDays: 365,
    fulfillment: "UPGRADE",
    access: "PERSONAL",
    quota: "UNSPECIFIED",
    region: "US",
    terms:
      "این گزینه برای بررسی شرایط و راهنمای فعال‌سازی پیشنهاد رسمی گوگل است. طبق [راهنمای Google One](https://support.google.com/googleone/answer/17422238)، دورهٔ آزمایشی دوازده‌ماههٔ Google AI Pro برای دانشجویان واجد شرایط در آمریکا رایگان است و به تأیید وضعیت تحصیلی توسط SheerID نیاز دارد. ابتدا [پیشنهادهای حساب خودتان](https://one.google.com/ai-student) را ببینید. برای هماهنگی راهنمایی با پشتیبانی تلگرام تماس بگیرید. رمز عبور، کد یک‌بارمصرف یا مدارک هویتی را در تلگرام نفرستید.",
  },
];

async function main() {
  assert(process.argv.length === 2 || (process.argv.length === 3 && process.argv[2] === "--apply"));
  const apply = process.argv[2] === "--apply";
  const all = await catalogs();
  const rows = [];
  for (const entry of entries) {
    const { id, label, plan, durationDays, fulfillment, access, quota, region, terms, mapping } =
      entry;
    const variant = {
      plan,
      fulfillment,
      access,
      quota,
      region,
      delivery: "MANUAL",
      warranty: { kind: "NONE", days: 0, coverage: "NONE" },
    };
    if (mapping) {
      const catalog = all.get(mapping.supplier);
      const age = Date.now() - Date.parse(catalog?.fetchedAt);
      const offer = catalog?.offers.find((item) => item.externalId === mapping.externalId);
      assert(
        age >= 0 &&
          age < 60000 &&
          offer?.stock > 0 &&
          offer.fingerprint === mapping.fingerprint &&
          !offer.flags.length,
        `${label}: offer is not currently verified`,
      );
    }
    const supplierMappings = mapping ? await verifyMappings([mapping], variant, durationDays) : [];
    rows.push({
      id,
      data: {
        label,
        durationDays,
        variant,
        supplierMappings,
        activationTerms: terms,
        price: 10,
        currency: "IRR",
        source: "SUPPLIER",
        isActive: true,
        supplierInquiryOnly: true,
        sortOrder: 100,
      },
    });
  }
  const save = async (db) => {
    if (apply) await db.$queryRaw`SELECT id FROM products WHERE slug = 'gemini' FOR UPDATE`;
    const product = await db.product.findUniqueOrThrow({
      where: { slug: "gemini", isActive: true },
      select: { id: true },
    });
    for (const { id, data } of rows) {
      const existing = await db.productPlan.findFirst({
        where: { productId: product.id, ...(id ? { id } : { label: data.label }) },
        select: {
          id: true,
          _count: { select: { orderItems: true, supplierCheckoutQuotes: true } },
        },
      });
      if (id) assert(existing, "Known plan missing");
      if (existing) assert(!existing._count.orderItems && !existing._count.supplierCheckoutQuotes);
      if (apply) {
        if (existing) await db.productPlan.update({ where: { id: existing.id }, data });
        else await db.productPlan.create({ data: { ...data, productId: product.id } });
      }
      console.log(`${apply ? "PUBLISHED" : "READY"} ${data.label}`);
    }
  };
  await (apply ? prisma.$transaction(save) : save(prisma));
}

main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
