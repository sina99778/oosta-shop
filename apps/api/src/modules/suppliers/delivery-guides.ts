import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/httpError";
import { validate } from "../../middleware/validate";
import { guideKey, guidePrefix, defaultGuide, planGuideKey } from "../orders/customer-delivery";
import { sanitizeOfferDeliveryDescription } from "./live-adapters";
import { requiresPersonalSecrets } from "./catalog";
import { catalogs } from "./suppliers.service";
import { readMappings } from "./variant";

async function listGuides() {
  const [plans, all, edits] = await Promise.all([
    prisma.productPlan.findMany({
      where: { source: "SUPPLIER", isActive: true, product: { isActive: true } },
      select: { label: true, supplierMappings: true, product: { select: { name: true, slug: true } } },
      orderBy: { id: "asc" },
    }),
    catalogs(),
    prisma.siteSetting.findMany({ where: { key: { startsWith: guidePrefix } } }),
  ]);
  const translations = new Map(edits.map((e) => [e.key, e]));
  const offers = new Map(
    [...all].flatMap(([supplier, c]) =>
      c.offers.map((o) => [supplier + ":" + o.externalId, o] as const),
    ),
  );
  return plans.flatMap((plan) => {
    const mappings = readMappings(plan.supplierMappings);
    return (mappings.length ? mappings : [null]).map((mapping) => {
      const offer = mapping ? offers.get(mapping.supplier + ":" + mapping.externalId) : undefined;
      const source = offer?.description ?? "";
      const clean = sanitizeOfferDeliveryDescription(source);
      const digest = clean ? guideKey(clean) : offer ? planGuideKey(plan.product.slug, plan.label) : null;
      const edit = digest ? translations.get(guidePrefix + digest) : null;
      return {
        product: plan.product.name,
        label: plan.label,
        source,
        missingOffer: !offer,
        restricted: requiresPersonalSecrets(source),
        planGuide: !!offer && !clean,
        digest,
        changed: !!offer && mapping?.fingerprint !== offer.fingerprint,
        guide: edit?.value ?? (digest ? defaultGuide(digest) : null),
        revision: edit?.updatedAt.toISOString() ?? null,
      };
    });
  });
}

// Mounted below the authenticated ADMIN router. Never read a purchase or credentials.
export const deliveryGuides = Router();
deliveryGuides.use((req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.authMethod === "api-key" || req.user?.role !== "ADMIN")
    throw new AppError(403, "FORBIDDEN", "Administrator session required");
  next();
});
deliveryGuides.get("/", async (_req, res) => {
  res.json({ items: await listGuides() });
});
const input = z
  .object({
    digest: z.string().regex(/^[a-f0-9]{64}$/),
    revision: z.string().datetime().nullable(),
    guide: z
      .string()
      .trim()
      .min(8)
      .max(4000)
      .regex(/[آ-ی]/)
      .refine((v) => !/[<>]|t\.me\/|@\w+bot\b/i.test(v)),
  })
  .strict();
deliveryGuides.post("/", validate({ body: input }), async (req, res) => {
  const { digest, guide, revision } = input.parse(req.body);
  const stale = () => new AppError(409, "GUIDE_CHANGED", "Reload the guide");
  if (!(await listGuides()).some((row) => row.digest === digest)) throw stale();
  const key = guidePrefix + digest;
  await prisma.$transaction(async (tx) => {
    const result = revision
      ? await tx.siteSetting.updateMany({
          where: { key, updatedAt: new Date(revision) },
          data: { value: guide },
        })
      : await tx.siteSetting.createMany({ data: [{ key, value: guide }], skipDuplicates: true });
    if (!result.count) throw stale();
    await tx.auditLog.create({
      data: {
        actorId: req.user!.id,
        actorType: "ADMIN",
        action: "UPDATE_DELIVERY_GUIDE",
        entityType: "DeliveryGuide",
        entityId: digest,
        after: { checksum: guideKey(guide) },
      },
    });
  });
  res.json({ ok: true });
});
