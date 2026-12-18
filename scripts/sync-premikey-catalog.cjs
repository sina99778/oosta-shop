/* eslint-disable @typescript-eslint/no-require-imports */
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { classify, terms } = require("./import-supplier-storefront.cjs");

function loadRuntimeModules() {
  if (fs.existsSync("/app/node_modules/dotenv") && process.env.SUPPLIER_CREDENTIALS_FILE) {
    require("/app/node_modules/dotenv").config({
      path: process.env.SUPPLIER_CREDENTIALS_FILE,
      quiet: true,
    });
  }
  const api = fs.existsSync("/app/apps/api/dist/lib/prisma.js")
    ? "/app/apps/api/dist"
    : path.resolve(__dirname, "../apps/api/src");
  if (api.endsWith("src")) require("tsx/cjs");
  return {
    prisma: require(path.join(api, "lib/prisma")).prisma,
    suppliers: require(path.join(api, "modules/suppliers/suppliers.service")),
    variantLib: require(path.join(api, "modules/suppliers/variant")),
    schemas: require(path.join(api, "modules/admin/admin.schemas")),
  };
}

function isSyncableOffer(offer) {
  const inStock = (offer.stock ?? 0) > 0 || (offer.requiresCustomerEmail === true && offer.onRequest);
  if (!inStock) return false;
  if (
    offer.flags.some((f) =>
      ["SENSITIVE_MANUAL_FLOW", "DIFFERENT_PRODUCT_REVIEW", "INPUT_CONFLICT", "WARRANTY_CONFLICT"].includes(f),
    )
  )
    return false;
  return offer.delivery === "AUTOMATIC" || offer.requiresCustomerEmail === true;
}

async function main() {
  const mode = process.argv[2] ?? "--dry-run";
  assert(["--dry-run", "--apply"].includes(mode), "Usage: sync-premikey-catalog.cjs [--dry-run|--apply]");
  const apply = mode === "--apply";
  const dir = __dirname;
  const { categories, families } = JSON.parse(
    fs.readFileSync(path.join(dir, "supplier-storefront-families.json"), "utf8"),
  );
  const { prisma, suppliers, variantLib, schemas } = loadRuntimeModules();

  try {
    const snapshots = await suppliers.catalogs();
    const canboso2 = snapshots.get("canboso2");
    assert(canboso2, "Missing suppliers.catalog.canboso2 snapshot");
    assert(
      Date.now() - Date.parse(canboso2.fetchedAt) < 120_000,
      "suppliers.catalog.canboso2 snapshot is stale; run syncCatalog('canboso2') first",
    );

    const offerById = new Map(canboso2.offers.map((o) => [o.externalId, o]));
    const activePlans = await prisma.productPlan.findMany({
      where: { isActive: true, source: "SUPPLIER", product: { isActive: true } },
      include: { product: { select: { id: true, slug: true, type: true } } },
    });

    const mappedExternalIds = new Set();
    const planUpgrades = [];
    const upgradedFingerprints = new Map();

    for (const plan of activePlans) {
      const mappings = variantLib.readMappings(plan.supplierMappings);
      const variant = variantLib.readVariant(plan.variant);
      if (!variant || !mappings.some((m) => m.supplier === "canboso2")) continue;
      for (const m of mappings) {
        if (m.supplier === "canboso2") mappedExternalIds.add(m.externalId);
      }
      if (plan.supplierInquiryOnly || plan.product.type !== "ACCOUNT") continue;

      const onlyCanboso2 = mappings.every((m) => m.supplier === "canboso2");
      let changed = false;
      let targetDelivery = variant.delivery;

      if (onlyCanboso2 && mappings.length === 1) {
        const fresh = offerById.get(mappings[0].externalId);
        if (fresh && fresh.delivery === "AUTOMATIC" && variant.delivery !== "AUTOMATIC") {
          targetDelivery = "AUTOMATIC";
          changed = true;
        }
        if (fresh && fresh.fingerprint !== mappings[0].fingerprint) {
          changed = true;
        }
      }
      if (!changed) continue;

      const nextVariant = { ...variant, delivery: targetDelivery };
      const rawMappings = mappings.map((m) => {
        if (m.supplier !== "canboso2") return m;
        const fresh = offerById.get(m.externalId);
        return {
          supplier: m.supplier,
          externalId: m.externalId,
          fingerprint: fresh ? fresh.fingerprint : m.fingerprint,
          ...(targetDelivery === "AUTOMATIC" ? { automaticVerified: true } : {}),
        };
      });

      try {
        const verified = await suppliers.verifyMappings(
          rawMappings,
          nextVariant,
          plan.durationDays ?? null,
        );
        planUpgrades.push({
          id: plan.id,
          slug: plan.product.slug,
          label: plan.label,
          fromDelivery: variant.delivery,
          toDelivery: nextVariant.delivery,
          variant: nextVariant,
          supplierMappings: verified,
        });
        upgradedFingerprints.set(plan.id, verified);
      } catch (err) {
        console.log(
          `SKIP_UPGRADE ${plan.product.slug} (${plan.id}): ${err.code ?? err.name} ${err.message}`,
        );
      }
    }

    const newPlansBySlug = new Map();
    const skipped = { notSyncable: 0, alreadyMapped: 0, manualReview: 0, unclassified: [] };

    for (const offer of canboso2.offers) {
      if (mappedExternalIds.has(offer.externalId)) {
        skipped.alreadyMapped++;
        continue;
      }
      if (!isSyncableOffer(offer)) {
        skipped.notSyncable++;
        continue;
      }
      const family = classify(offer, families);
      if (family === "manual-review") {
        skipped.manualReview++;
        continue;
      }
      if (typeof family === "string") {
        skipped.unclassified.push(`${offer.externalId}: ${offer.name} ($${offer.cost})`);
        continue;
      }

      const parsed = schemas.createPlanSchema.parse({
        ...terms(offer, family),
        source: "SUPPLIER",
        currency: "IRR",
        price: 10,
        isActive: true,
        supplierMappings: [
          {
            supplier: offer.supplier,
            externalId: offer.externalId,
            fingerprint: offer.fingerprint,
          },
        ],
      });
      const { supplierMappings: rawMappings, ...fields } = parsed;
      const verifiedMappings = await suppliers.verifyMappings(
        rawMappings,
        fields.variant,
        fields.durationDays ?? null,
      );
      const list = newPlansBySlug.get(family.slug) ?? { family, plans: [] };
      list.plans.push({
        ...fields,
        supplierMappings: verifiedMappings,
        offerName: offer.name,
        cost: offer.cost,
      });
      newPlansBySlug.set(family.slug, list);
    }

    const existingProducts = await prisma.product.findMany({
      where: { slug: { in: [...newPlansBySlug.keys()] } },
      select: { id: true, slug: true, isActive: true },
    });
    const productBySlug = new Map(existingProducts.map((p) => [p.slug, p]));

    const existingProductAdditions = [];
    const newProducts = [];
    for (const [slug, group] of newPlansBySlug.entries()) {
      if (productBySlug.has(slug)) {
        existingProductAdditions.push({ product: productBySlug.get(slug), ...group });
      } else {
        newProducts.push(group);
      }
    }

    if (apply) {
      await prisma.$transaction(
        async (tx) => {
          for (const up of planUpgrades) {
            await tx.productPlan.update({
              where: { id: up.id },
              data: { variant: up.variant, supplierMappings: up.supplierMappings },
            });
          }
          for (const entry of existingProductAdditions) {
            if (!entry.product.isActive) {
              await tx.product.update({
                where: { id: entry.product.id },
                data: { isActive: true },
              });
            }
            await tx.productPlan.createMany({
              data: entry.plans.map(({ offerName: _o, cost: _c, ...plan }) => ({
                ...plan,
                productId: entry.product.id,
              })),
            });
          }
          for (const entry of newProducts) {
            const catMeta = categories[entry.family.category];
            if (!catMeta) continue;
            const [catSlug, catName] = catMeta;
            const category = await tx.category.upsert({
              where: { slug: catSlug },
              create: { slug: catSlug, name: catName },
              update: {},
            });
            const cover = path.join(dir, "covers", entry.family.slug + ".webp");
            const fallback = path.join(dir, "covers", (entry.family.parent ?? entry.family.category) + ".webp");
            const coverPath = fs.existsSync(cover) ? cover : fs.existsSync(fallback) ? fallback : null;
            const image = coverPath ? fs.readFileSync(coverPath) : null;
            const product = await tx.product.create({
              data: {
                slug: entry.family.slug,
                name: entry.family.name,
                type: "ACCOUNT",
                categoryId: category.id,
                description:
                  "مدت، نوع دریافت و وضعیت موجودی را در گزینه‌های محصول بررسی کن. قیمت هر پلن با استعلام موجودی و نرخ ارز محاسبه می‌شود.",
                ...(image ? { imageData: image, imageMimeType: "image/webp" } : {}),
              },
              select: { id: true },
            });
            await tx.productPlan.createMany({
              data: entry.plans.map(({ offerName: _o, cost: _c, ...plan }) => ({
                ...plan,
                productId: product.id,
              })),
            });
          }
        },
        { timeout: 45000 },
      );
    }

    console.log(
      JSON.stringify(
        {
          mode,
          totalOffers: canboso2.offers.length,
          upgradedExistingPlans: planUpgrades.length,
          upgrades: planUpgrades.map((u) => `${u.slug}: ${u.fromDelivery}->${u.toDelivery} (${u.label})`),
          newPlansOnExistingProducts: existingProductAdditions.reduce((n, g) => n + g.plans.length, 0),
          existingProductsTouched: existingProductAdditions.map((g) => `${g.family.slug} (+${g.plans.length})`),
          newProductsCount: newProducts.length,
          newProducts: newProducts.map((g) => `${g.family.slug} (+${g.plans.length})`),
          skipped: { ...skipped, unclassifiedCount: skipped.unclassified.length },
        },
        null,
        2,
      ),
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error("PREMIKEY_SYNC_FAILED", error.code ?? error.name, error.message);
  process.exitCode = 1;
});
