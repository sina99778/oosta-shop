/* eslint-disable @typescript-eslint/no-require-imports */
"use strict";

// Replace the legacy importer sentence on existing gaming connectivity products.
//
//   node scripts/clean-connectivity-copy.cjs               # dry run (no writes)
//   node scripts/clean-connectivity-copy.cjs --apply       # update DB inside a transaction
//   node scripts/clean-connectivity-copy.cjs --self-check  # run text-normalization checks
//
// Run inside the API container with NODE_PATH pointing at its node_modules.

const assert = require("node:assert/strict");
const legacyCopy =
  "سرویس اتصال و تغییر مسیر شبکه (VPN). نتیجهٔ پینگ به مسیر شبکه، اینترنت و سرور بازی بستگی دارد. نوع اشتراک و مدت را در گزینه‌های محصول بررسی کن.";
const currentCopy =
  "سرویس اتصال رمزگذاری‌شده از طریق سرور واسط. بسته به شبکه، مسیر و سرور بازی، پینگ ممکن است کمتر یا بیشتر شود. نوع اشتراک و مدت را در گزینه‌های محصول بررسی کن.";

function cleanText(text) {
  return text === legacyCopy ? currentCopy : text;
}

function selfCheck() {
  assert.equal(cleanText("Avira Prime\n\n- **VPN**"), "Avira Prime\n\n- **VPN**");
  assert.equal(
    cleanText("Proton VPN برای اتصال رمزگذاری‌شده."),
    "Proton VPN برای اتصال رمزگذاری‌شده.",
  );
  assert.equal(cleanText(legacyCopy), currentCopy);
  assert.equal(cleanText(currentCopy), currentCopy);
  assert.equal(
    cleanText(`${legacyCopy}\n\nمتن اختصاصی محصول`),
    `${legacyCopy}\n\nمتن اختصاصی محصول`,
  );
  assert.equal(cleanText(null), null);
  console.log("PASS: connectivity copy cleaner");
}

async function main() {
  if (process.argv.includes("--self-check")) {
    selfCheck();
    return;
  }
  const apply = process.argv.includes("--apply");
  const { PrismaClient } = require("@prisma/client");
  const prisma = new PrismaClient();
  try {
    const where = {
      category: { slug: "gaming-and-connectivity" },
      slug: { not: "discord" },
      description: legacyCopy,
    };
    if (apply) {
      const result = await prisma.product.updateMany({
        where,
        data: { description: cleanText(legacyCopy) },
      });
      console.log(`UPDATED: products=${result.count}`);
      return;
    }
    const rows = await prisma.product.findMany({ where, select: { slug: true } });
    console.log(`DRY-RUN: products=${rows.length}`);
    for (const row of rows) console.log(`PRODUCT ${row.slug}: fields=description`);
  } finally {
    await prisma.$disconnect();
  }
}

module.exports = { cleanText };

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
