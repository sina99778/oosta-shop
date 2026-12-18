import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/httpError";
import { catalogs, matchingOffers } from "./suppliers.service";
import { supplierIds } from "./variant";

// The admin may prefer one source for a plan, but only while it costs at most this much
// more than the cheapest matching source. The customer still pays the cheapest price.
export const PREFERRED_MAX_GAP = new Prisma.Decimal(1);

const key = (planId: string) => "suppliers.preferred." + planId;
const preferenceSchema = z
  .object({
    supplier: z.enum(supplierIds),
    externalId: z.string().min(1).max(200),
    adminId: z.string().max(100),
    updatedAt: z.string(),
  })
  .strict();
export type SupplierPreference = z.infer<typeof preferenceSchema>;

export async function readPreferredSupplier(
  planId: string,
  client: Pick<Prisma.TransactionClient, "siteSetting"> = prisma,
): Promise<SupplierPreference | null> {
  const row = await client.siteSetting.findUnique({ where: { key: key(planId) } });
  if (!row) return null;
  try {
    return preferenceSchema.parse(JSON.parse(row.value));
  } catch {
    return null;
  }
}

/** Picks the preferred quote when it is within PREFERRED_MAX_GAP of the cheapest one. */
export function pickPreferred<
  T extends {
    offer: { supplier: string; externalId: string };
    quote: { cost: string; currency: string };
  },
>(cheapest: T, all: T[], preference: SupplierPreference | null): T {
  if (!preference) return cheapest;
  const preferred = all.find(
    (q) => q.offer.supplier === preference.supplier && q.offer.externalId === preference.externalId,
  );
  if (
    !preferred ||
    preferred.quote.currency !== cheapest.quote.currency ||
    new Prisma.Decimal(preferred.quote.cost).sub(cheapest.quote.cost).gt(PREFERRED_MAX_GAP)
  )
    return cheapest;
  return preferred;
}

async function planWithSources(planId: string) {
  const plan = await prisma.productPlan.findUnique({
    where: { id: planId },
    select: {
      id: true,
      source: true,
      variant: true,
      supplierMappings: true,
      durationDays: true,
      supplierInquiryOnly: true,
    },
  });
  if (!plan || plan.source !== "SUPPLIER") throw new AppError(404, "NOT_FOUND", "Plan not found");
  const offers = matchingOffers(plan, await catalogs()).map(({ offer }) => offer);
  const cheapest = offers.reduce<(typeof offers)[number] | undefined>(
    (best, offer) =>
      !best || (offer.currency === best.currency && new Prisma.Decimal(offer.cost).lt(best.cost))
        ? offer
        : best,
    undefined,
  );
  return { plan, offers, cheapest };
}

export async function preferredSupplierSources(planId: string) {
  const { offers, cheapest } = await planWithSources(planId);
  const preference = await readPreferredSupplier(planId);
  return {
    maxGap: PREFERRED_MAX_GAP.toString(),
    preferred: preference
      ? { supplier: preference.supplier, externalId: preference.externalId }
      : null,
    sources: offers.map((offer) => ({
      supplier: offer.supplier,
      externalId: offer.externalId,
      name: offer.name,
      cost: offer.cost,
      currency: offer.currency,
      gap:
        cheapest && cheapest.currency === offer.currency
          ? new Prisma.Decimal(offer.cost).sub(cheapest.cost).toString()
          : null,
      eligible:
        !!cheapest &&
        cheapest.currency === offer.currency &&
        new Prisma.Decimal(offer.cost).sub(cheapest.cost).lte(PREFERRED_MAX_GAP),
    })),
  };
}

export const preferredSupplierInput = z.union([
  z.object({ supplier: z.enum(supplierIds), externalId: z.string().min(1).max(200) }).strict(),
  z.object({ clear: z.literal(true) }).strict(),
]);

export async function setPreferredSupplier(
  planId: string,
  adminId: string,
  input: z.infer<typeof preferredSupplierInput>,
) {
  if ("clear" in input) {
    await prisma.siteSetting.deleteMany({ where: { key: key(planId) } });
    return preferredSupplierSources(planId);
  }
  const { offers, cheapest } = await planWithSources(planId);
  const chosen = offers.find(
    (offer) => offer.supplier === input.supplier && offer.externalId === input.externalId,
  );
  if (!chosen)
    throw new AppError(404, "SUPPLIER_SOURCE_NOT_FOUND", "This source is not mapped to the plan");
  if (
    !cheapest ||
    chosen.currency !== cheapest.currency ||
    new Prisma.Decimal(chosen.cost).sub(cheapest.cost).gt(PREFERRED_MAX_GAP)
  )
    throw new AppError(
      409,
      "PREFERRED_SUPPLIER_TOO_EXPENSIVE",
      "The chosen source costs more than 1 above the cheapest source",
    );
  const value = JSON.stringify({
    supplier: chosen.supplier,
    externalId: chosen.externalId,
    adminId,
    updatedAt: new Date().toISOString(),
  });
  await prisma.siteSetting.upsert({
    where: { key: key(planId) },
    create: { key: key(planId), value },
    update: { value },
  });
  return preferredSupplierSources(planId);
}
