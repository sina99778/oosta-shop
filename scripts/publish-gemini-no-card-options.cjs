/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { prisma } = require("/app/apps/api/dist/lib/prisma");
const { fetchCatalog } = require("/app/apps/api/dist/modules/suppliers/catalog");
const { verifyMappings } = require("/app/apps/api/dist/modules/suppliers/suppliers.service");
const { readVariant } = require("/app/apps/api/dist/modules/suppliers/variant");

const plusId = "cmwfqmkoq000enj01kdoxomx9";
const inviteId = "cmwgd6e5y000npi9ssnnnvkwu";
const pixelId = "cmx9vd662000nqm60s401r559";
const supplier = "ventebot";
const externalId = "121";
const fingerprint = "2c3c6aca14fa8302657fbc7a31e766753b31538b0f4ebd02352d6717ff206668";

async function main() {
  const [flag] = process.argv.slice(2);
  assert(process.argv.length <= 3 && (!flag || flag === "--apply"));
  const catalog = await fetchCatalog(supplier);
  const offer = catalog.offers.find((item) => item.externalId === externalId);
  assert(offer?.fingerprint === fingerprint && offer.relistKey && !offer.flags.length);
  const plans = await prisma.productPlan.findMany({
    where: {
      id: { in: [plusId, inviteId, pixelId] },
      source: "SUPPLIER",
      isActive: true,
      product: { slug: "gemini", isActive: true },
    },
    include: { _count: { select: { orderItems: true, inventory: true, cartLines: true, supplierCheckoutQuotes: true } } },
  });
  assert.equal(plans.length, 3);
  const plus = plans.find((plan) => plan.id === plusId);
  const invite = plans.find((plan) => plan.id === inviteId);
  const pixel = plans.find((plan) => plan.id === pixelId);
  const plusVariant = readVariant(plus.variant);
  assert(plusVariant?.plan === "Gemini Plus" && plusVariant.fulfillment === "CODE" && plus.durationDays === 180);
  assert(readVariant(invite.variant)?.fulfillment === "INVITE" && invite.durationDays === 90);
  assert(readVariant(pixel.variant)?.fulfillment === "CODE" && pixel.durationDays === 90);
  const variant = { ...plusVariant, delivery: "AUTOMATIC" };
  if (plusVariant.delivery !== variant.delivery) {
    assert(Object.values(plus._count).every((count) => count === 0), "Cannot change delivery on a referenced plan");
  }
  const [mapping] = await verifyMappings([{ supplier, externalId, fingerprint }], variant, plus.durationDays);
  const updates = [
    [plus, {
      label: "Gemini Plus شش‌ماهه · بدون نیاز به کارت",
      activationTerms:
        "با لینک یک‌بارمصرف روی حساب شخصی و واجد شرایط گوگل فعال می‌شود و به کارت پرداخت نیاز ندارد. ۴۰۰ گیگابایت فضای Google One دارد. لینک را حداکثر تا ۱۲ ساعت پس از خرید و فقط در حساب مقصد فعال کنید. ضمانت لاگین اوستا تحویل سالم و فعال‌سازی اولیه را پوشش می‌دهد.",
      supplierInquiryOnly: false,
      variant,
      supplierMappings: [{ ...mapping, relistKey: offer.relistKey }],
    }],
    [invite, {
      label: "Gemini Pro سه‌ماهه · دعوت خانوادگی ۵ ترابایت",
      sortOrder: 100,
      supplierInquiryOnly: true,
      activationTerms:
        "پلن سه‌ماهه با دعوت خانوادگی روی حساب گوگل ارائه می‌شود. در صورت تأمین، دعوت را از طریق خود گوگل و با حساب مقصد بپذیرید. شرایط گروه خانوادگی و منطقه را پیش از سفارش با پشتیبانی اوستا هماهنگ کنید. رمز حساب یا کد دومرحله‌ای را در اختیار هیچ‌کس نگذارید.",
    }],
    [pixel, {
      label: "Gemini Pro سه‌ماهه · Pixel با ۵ ترابایت",
      supplierInquiryOnly: true,
      activationTerms:
        "فعال‌سازی این عرضه در حال حاضر تأیید نشده است. برای گزینه‌های سه‌ماههٔ قابل‌تحویل با پشتیبانی هماهنگ کنید. رمز، کد پشتیبان یا کلید دومرحله‌ای حساب خود را وارد صفحهٔ شخص ثالث نکنید.",
    }],
  ];
  console.log(`${flag ? "APPLY" : "DRY-RUN"}: 3 Gemini options, six-month no-card stock=${offer.stock}`);
  if (!flag) return;
  await prisma.$transaction(async (tx) => {
    for (const [plan, data] of updates) {
      const { count } = await tx.productPlan.updateMany({
        where: { id: plan.id, updatedAt: plan.updatedAt, isActive: true },
        data,
      });
      assert.equal(count, 1, "The plan changed during verification");
    }
  });
}

main()
  .catch((error) => {
    console.error(error.code ?? error.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
