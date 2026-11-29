/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
require("/app/node_modules/dotenv").config({
  path: process.env.SUPPLIER_CREDENTIALS_FILE,
  quiet: true,
});
const api = "/app/apps/api/dist";
const { prisma } = require(api + "/lib/prisma");
const { getGatewayConfig } = require(api + "/lib/gatewayConfig");
const { manualSupplierCardReady } = require(api + "/modules/suppliers/manual-payment");
const { walletAdapter } = require(api + "/modules/suppliers/live-adapters");
const { isReviewedPremiKeyBestSeller } = require(api + "/modules/suppliers/catalog");
const { catalogs, verifyMappings } = require(api + "/modules/suppliers/suppliers.service");
const { Prisma } = require("/app/node_modules/@prisma/client");

async function main() {
  assert(process.argv.length === 2 || (process.argv.length === 3 && process.argv[2] === "--apply"));
  const apply = process.argv[2] === "--apply";
  const adapter = walletAdapter("canboso2");
  const [all, gateway, wallet] = await Promise.all([
    catalogs(),
    getGatewayConfig(),
    adapter.walletBalance(),
  ]);
  assert(manualSupplierCardReady(gateway), "Manual card checkout unavailable");
  const c = all.get("canboso2");
  const offer = c?.offers.find(isReviewedPremiKeyBestSeller);
  const age = Date.now() - Date.parse(c?.fetchedAt);
  assert(age >= 0 && age < 60_000 && offer?.stock > 0);
  assert.equal(wallet.currency, offer.currency);
  const balance = new Prisma.Decimal(wallet.amount);
  assert(balance.gte(offer.cost), "Insufficient live wallet");
  const where = {
    id: "cmwuszid30001ph8yzrtpa3am",
    isActive: true,
    source: "SUPPLIER",
    product: { slug: "chatgpt", isActive: true },
  };
  const plan = await prisma.productPlan.findFirstOrThrow({ where });
  assert(
    plan.supplierInquiryOnly && plan.durationDays === 30 && plan.variant?.fulfillment === "ACCOUNT",
  );
  assert(
    plan.supplierMappings.some(
      (m) =>
        m.supplier === offer.supplier &&
        m.externalId === offer.externalId &&
        m.fingerprint === offer.fingerprint,
    ),
  );
  const variant = {
    ...plan.variant,
    delivery: "AUTOMATIC",
    warranty: { kind: "WARRANTED", coverage: "FULL", days: 30 },
  };
  const supplierMappings = await verifyMappings(
    [
      {
        supplier: offer.supplier,
        externalId: offer.externalId,
        fingerprint: offer.fingerprint,
        automaticVerified: true,
      },
    ],
    variant,
    30,
  );
  const queries = {
    id: { not: plan.id },
    isActive: true,
    supplierInquiryOnly: true,
    product: { isActive: true },
  };
  if (!apply) {
    console.log(
      JSON.stringify({
        ready: true,
        inactiveAfterPublish: await prisma.productPlan.count({ where: queries }),
      }),
    );
    return;
  }
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT supplier FROM supplier_wallet_budgets WHERE supplier = ${offer.supplier} FOR UPDATE`;
    const budget = await tx.supplierWalletBudget.findUniqueOrThrow({
      where: { supplier: offer.supplier },
    });
    assert(budget.enabled && !budget.activeReference && budget.currency === offer.currency);
    const increment = balance.sub(budget.remainingAmount);
    if (increment.gt(0))
      await tx.supplierWalletBudget.update({
        where: { supplier: offer.supplier },
        data: { authorizedAmount: { increment }, remainingAmount: balance },
      });
    const enabled = await tx.productPlan.updateMany({
      where: { ...where, supplierInquiryOnly: true, updatedAt: plan.updatedAt },
      data: {
        supplierInquiryOnly: false,
        variant,
        supplierMappings,
        label: "ChatGPT Plus یک‌ماهه · Best Seller · ضمانت ۳۰ روزه",
        activationTerms:
          "حساب آمادهٔ اختصاصی ChatGPT Plus با اعتبار یک‌ماهه، پس از تأیید پرداخت در پنل سفارش تحویل داده می‌شود. ضمانت ۳۰روزه اشتراک، خطاهای ناشی از تغییر روش ورود یا احراز هویت و نقض شرایط استفاده را پوشش نمی‌دهد.",
      },
    });
    assert.equal(enabled.count, 1);
    const hidden = await tx.productPlan.updateMany({ where: queries, data: { isActive: false } });
    return { enabled: enabled.count, hidden: hidden.count, budgetSynced: increment.gt(0) };
  });
  console.log(JSON.stringify(result));
}

main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
