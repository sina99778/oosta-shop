import { fxStatus, quotePricing } from "./fx.service";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { notifyAdmin } from "../../bot";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/httpError";
import {
  blocksAutomaticPurchase,
  catalogSchema,
  fetchCatalog,
  isReviewedPremiKeyPlus,
  offerSchema,
  supplierEndpoints,
  type Catalog,
  type Offer,
  type SupplierId,
} from "./catalog";
import { requiresPersonalSecrets } from "./catalog";
import { liveSupplierRegistry } from "./live-adapters";
import { indicativePrice, pricingSchema, rateExpiry, type Pricing } from "./pricing";
import {
  mappingSchema,
  readMappings,
  readVariant,
  supplierIds,
  variantKey,
  type Mapping,
  type Variant,
} from "./variant";

const prefix = "suppliers.catalog.";
const parsedCatalogs = new Map<string, { value: string; catalog: Catalog | null }>();
const runningSyncs = new Map<SupplierId, Promise<Catalog>>();
const CATALOG_CACHE_TTL_MS = 15000;
const CHANGED_MAPPING_ALERT_COOLDOWN_MS = 60 * 60 * 1000;
let catalogsCache: { expiresAt: number; map: Map<SupplierId, Catalog> } | null = null;
let catalogsInFlight: Promise<Map<SupplierId, Catalog>> | null = null;
const catalogOfferIndex = new WeakMap<Catalog, Map<string, Offer>>();
const changedMappingAlerts = new Map<string, number>();

function summarizeOfferDiff(prev: Offer, curr: Offer): string {
  const fields: string[] = [];
  if (prev.name !== curr.name) fields.push("name");
  if (prev.description !== curr.description) fields.push("description");
  if (prev.warranty.kind !== curr.warranty.kind || prev.warranty.days !== curr.warranty.days)
    fields.push(`warranty(${prev.warranty.days}d->${curr.warranty.days}d)`);
  if (prev.delivery !== curr.delivery) fields.push(`delivery(${prev.delivery}->${curr.delivery})`);
  if (JSON.stringify(prev.flags) !== JSON.stringify(curr.flags)) fields.push("flags");
  const changedFields = fields.length ? fields.join(", ") : "metadata";
  return prev.name !== curr.name
    ? `${changedFields} | "${prev.name.slice(0, 60)}" -> "${curr.name.slice(0, 60)}"`
    : `${changedFields} | "${curr.name.slice(0, 60)}"`;
}

export type OfferChange = { kind: "TEXT_ONLY" | "CRITICAL" | "UNKNOWN"; fields: string[] };
// Classifies drift for the review queue only. It never makes a changed offer sellable.
export function classifyOfferChange(prev: Offer | null | undefined, curr: Offer): OfferChange {
  if (!prev || !prev.coreFingerprint || !curr.coreFingerprint)
    return { kind: "UNKNOWN", fields: [] };
  const fields: string[] = [];
  if (prev.name !== curr.name) fields.push("name");
  if (prev.description !== curr.description) fields.push("description");
  if (prev.currency !== curr.currency) fields.push("currency");
  if (prev.warranty.kind !== curr.warranty.kind || prev.warranty.days !== curr.warranty.days)
    fields.push("warranty");
  if (prev.delivery !== curr.delivery) fields.push("delivery");
  if (JSON.stringify(prev.flags) !== JSON.stringify(curr.flags)) fields.push("flags");
  if (!!prev.requiresCustomerEmail !== !!curr.requiresCustomerEmail) fields.push("customerEmail");
  if (
    prev.coreFingerprint === curr.coreFingerprint &&
    fields.length === 1 &&
    fields[0] === "description"
  )
    return { kind: "TEXT_ONLY", fields };
  if (prev.coreFingerprint !== curr.coreFingerprint && !fields.some((f) => f !== "description"))
    fields.push("metadata");
  return { kind: "CRITICAL", fields };
}

const DRIFT_KEY = "suppliers.mappingDrift";
const DRIFT_LIMIT = 300;
const driftEntrySchema = z.object({ previous: offerSchema, detectedAt: z.string().datetime() });
type DriftEntry = z.infer<typeof driftEntrySchema>;
const driftId = (supplier: string, externalId: string, fingerprint: string) =>
  `${supplier}:${externalId}:${fingerprint}`;

async function readDrift(client: Pick<Prisma.TransactionClient, "siteSetting">) {
  const row = await client.siteSetting.findUnique({ where: { key: DRIFT_KEY } });
  const drift = new Map<string, DriftEntry>();
  if (!row) return drift;
  try {
    const raw = z.record(z.string(), z.unknown()).parse(JSON.parse(row.value));
    for (const [id, value] of Object.entries(raw)) {
      const entry = driftEntrySchema.safeParse(value);
      if (entry.success) drift.set(id, entry.data);
    }
  } catch {
    /* A damaged snapshot only removes the "previous" column from the review queue. */
  }
  return drift;
}

async function writeDrift(tx: Prisma.TransactionClient, drift: Map<string, DriftEntry>) {
  const entries = [...drift.entries()].slice(-DRIFT_LIMIT);
  const value = JSON.stringify(Object.fromEntries(entries));
  await tx.siteSetting.upsert({
    where: { key: DRIFT_KEY },
    create: { key: DRIFT_KEY, value },
    update: { value },
  });
}

// Keeps the last approved version of a mapped offer when it first drifts, so the
// administrator can compare it with the current offer before re-approving.
async function recordMappingDrift(
  tx: Prisma.TransactionClient,
  id: SupplierId,
  previous: Catalog,
  current: Catalog,
) {
  const prevOffers = offerMapFor(previous);
  const currOffers = offerMapFor(current);
  const plans = await tx.productPlan.findMany({
    where: { source: "SUPPLIER", isActive: true, product: { isActive: true } },
    select: { supplierMappings: true },
  });
  let drift: Map<string, DriftEntry> | null = null;
  const detectedAt = new Date().toISOString();
  for (const plan of plans) {
    for (const mapping of readMappings(plan.supplierMappings)) {
      if (mapping.supplier !== id) continue;
      const prevOffer = prevOffers.get(mapping.externalId);
      const currOffer = currOffers.get(mapping.externalId);
      if (
        prevOffer?.fingerprint !== mapping.fingerprint ||
        !currOffer ||
        currOffer.fingerprint === mapping.fingerprint
      )
        continue;
      drift ??= await readDrift(tx);
      const key = driftId(id, mapping.externalId, mapping.fingerprint);
      if (!drift.has(key)) drift.set(key, { previous: prevOffer, detectedAt });
    }
  }
  if (drift) await writeDrift(tx, drift);
}

async function detectNewlyChangedMappings(
  tx: Prisma.TransactionClient,
  id: SupplierId,
  previous: Catalog,
  current: Catalog,
): Promise<string[]> {
  const prevOffers = offerMapFor(previous);
  const currOffers = offerMapFor(current);
  const plans = await tx.productPlan.findMany({
    where: { source: "SUPPLIER", isActive: true, product: { isActive: true } },
    select: {
      label: true,
      supplierMappings: true,
      product: { select: { name: true } },
    },
  });
  const now = Date.now();
  const alerts: string[] = [];
  const seen = new Set<string>();
  for (const plan of plans) {
    for (const mapping of readMappings(plan.supplierMappings)) {
      if (mapping.supplier !== id) continue;
      const alertKey = `${id}:${mapping.externalId}`;
      if (seen.has(alertKey)) continue;
      const prevOffer = prevOffers.get(mapping.externalId);
      const currOffer = currOffers.get(mapping.externalId);
      if (
        prevOffer?.fingerprint === mapping.fingerprint &&
        currOffer &&
        currOffer.fingerprint !== mapping.fingerprint
      ) {
        const lastSent = changedMappingAlerts.get(alertKey) ?? 0;
        if (now - lastSent < CHANGED_MAPPING_ALERT_COOLDOWN_MS) continue;
        changedMappingAlerts.set(alertKey, now);
        if (changedMappingAlerts.size > 500) changedMappingAlerts.clear();
        seen.add(alertKey);
        alerts.push(
          `• ${plan.product.name} — ${plan.label} (${mapping.externalId}) [${classifyOfferChange(prevOffer, currOffer).kind}]: ${summarizeOfferDiff(prevOffer, currOffer)}`,
        );
      }
    }
  }
  return alerts;
}

export async function countChangedMappings(
  allCatalogs?: Map<SupplierId, Catalog>,
): Promise<number> {
  const [all, plans] = await Promise.all([
    allCatalogs ? Promise.resolve(allCatalogs) : catalogs(),
    prisma.productPlan.findMany({
      where: { source: "SUPPLIER", isActive: true, product: { isActive: true } },
      select: { supplierMappings: true },
    }),
  ]);
  const matched = new Set<string>();
  const changed = new Set<string>();
  for (const plan of plans) {
    for (const mapping of readMappings(plan.supplierMappings)) {
      const catalog = all.get(mapping.supplier);
      if (!catalog) continue;
      const offer = offerMapFor(catalog).get(mapping.externalId);
      if (!offer) continue;
      const key = `${mapping.supplier}:${mapping.externalId}`;
      if (offer.fingerprint === mapping.fingerprint) matched.add(key);
      else changed.add(key);
    }
  }
  let count = 0;
  for (const key of changed) {
    if (!matched.has(key)) count++;
  }
  return count;
}

function offerMapFor(catalog: Catalog) {
  let map = catalogOfferIndex.get(catalog);
  if (!map) {
    map = new Map(catalog.offers.map((offer) => [offer.externalId, offer]));
    catalogOfferIndex.set(catalog, map);
  }
  return map;
}

async function loadCatalogs(client: Pick<Prisma.TransactionClient, "siteSetting">) {
  const rows = await client.siteSetting.findMany({
    where: { key: { in: supplierIds.map((id) => prefix + id) } },
  });
  const map = new Map<SupplierId, Catalog>();
  for (const row of rows) {
    const previous = parsedCatalogs.get(row.key);
    if (previous?.value === row.value) {
      if (previous.catalog) map.set(previous.catalog.supplier, previous.catalog);
      continue;
    }
    let catalog: Catalog | null = null;
    try {
      const c = catalogSchema.parse(JSON.parse(row.value));
      if (row.key === prefix + c.supplier) {
        catalog = c;
        map.set(c.supplier, c);
      }
    } catch {
      /* Invalid snapshots are unavailable until an authenticated sync repairs them. */
    }
    // Always read the database. Only parsing is reused when the snapshot is byte-identical.
    parsedCatalogs.set(row.key, { value: row.value, catalog });
  }
  return map;
}

export async function catalogs(
  client: Pick<Prisma.TransactionClient, "siteSetting"> = prisma,
): Promise<Map<SupplierId, Catalog>> {
  if (client !== prisma || process.env.NODE_ENV !== "production") {
    return loadCatalogs(client);
  }
  const now = Date.now();
  if (catalogsCache && catalogsCache.expiresAt > now) {
    return catalogsCache.map;
  }
  if (!catalogsInFlight) {
    catalogsInFlight = loadCatalogs(prisma)
      .then((map) => {
        catalogsCache = { expiresAt: Date.now() + CATALOG_CACHE_TTL_MS, map };
        return map;
      })
      .finally(() => {
        catalogsInFlight = null;
      });
  }
  return catalogsInFlight;
}
function storedCatalog(id: SupplierId, value: string | undefined): Catalog | null {
  if (!value) return null;
  try {
    const catalog = catalogSchema.parse(JSON.parse(value));
    return catalog.supplier === id ? catalog : null;
  } catch {
    return null;
  }
}

function recentCatalog(id: SupplierId, value: string | undefined): Catalog | null {
  const catalog = storedCatalog(id, value);
  if (!catalog) return null;
  const age = Date.now() - Date.parse(catalog.fetchedAt);
  return age >= 0 && age < 20000 ? catalog : null;
}

async function refreshCatalog(id: SupplierId): Promise<Catalog> {
  const key = prefix + id;
  const where = { key };
  const prior = recentCatalog(id, (await prisma.siteSetting.findUnique({ where }))?.value);
  if (prior) return prior;

  const catalog = await fetchCatalog(id);
  const value = JSON.stringify(catalog);
  const pendingAlerts: string[] = [];
  let catalogChanged = false;
  const saved = await prisma.$transaction(async (tx) => {
    const [lock] = await tx.$queryRaw<
      { locked: boolean }[]
    >`SELECT pg_try_advisory_xact_lock(hashtext(${key})) AS locked`;
    if (!lock.locked) throw new AppError(409, "SYNC_BUSY", "A catalog update is already running");

    // Another replica may have saved a fresh snapshot during the HTTP request.
    const stored = await tx.siteSetting.findUnique({ where });
    const current = recentCatalog(id, stored?.value);
    if (current) return current;
    const previous = storedCatalog(id, stored?.value);
    if (previous) {
      await attachRelistedOffers(tx, previous, catalog);
      await recordMappingDrift(tx, id, previous, catalog);
      if (process.env.TELEGRAM_BOT_TOKEN?.trim()) {
        pendingAlerts.push(...(await detectNewlyChangedMappings(tx, id, previous, catalog)));
      }
    }
    await tx.siteSetting.upsert({ where, create: { key, value }, update: { value } });
    catalogChanged = !previous || JSON.stringify(previous.offers) !== JSON.stringify(catalog.offers);
    return catalog;
  });
  if (saved === catalog) catalogsCache = null;
  if (catalogChanged) {
    const { invalidateCatalogCache } = await import("../catalog/catalog.service");
    invalidateCatalogCache();
  }
  if (pendingAlerts.length) {
    const header = `⚠️ تغییر پیشنهاد تأمین‌کننده (${supplierEndpoints[id].label}) — نیازمند بازبینی mapping:`;
    void notifyAdmin(`${header}\n${pendingAlerts.slice(0, 8).join("\n")}`).catch(() => {});
  }
  return saved;
}

function relistIndex(catalog: Catalog) {
  const byId = new Map<string, Offer>();
  const byKey = new Map<string, Offer | null>();
  const inStockByKey = new Map<string, Offer | null>();
  for (const offer of catalog.offers) {
    byId.set(offer.externalId, offer);
    if (offer.relistKey) byKey.set(offer.relistKey, byKey.has(offer.relistKey) ? null : offer);
    if (offer.relistKey && (offer.stock ?? 0) > 0) {
      inStockByKey.set(offer.relistKey, inStockByKey.has(offer.relistKey) ? null : offer);
    }
  }
  return { byId, byKey, inStockByKey };
}

function knownRelistKey(mapping: Mapping, index: ReturnType<typeof relistIndex>) {
  const offer = index.byId.get(mapping.externalId);
  if (
    offer?.relistKey &&
    offer.fingerprint === mapping.fingerprint &&
    !offer.flags.length &&
    !isReviewedPremiKeyPlus(offer) &&
    index.byKey.get(offer.relistKey) === offer
  )
    return offer.relistKey;
}

export function relistedMappings(
  mappings: Mapping[],
  previous: Catalog,
  current: Catalog,
  old = relistIndex(previous),
  fresh = relistIndex(current),
  claimed?: ReadonlySet<string>,
): Mapping[] {
  if (previous.supplier !== current.supplier) return [];
  const attached = new Set(
    mappings.filter((m) => m.supplier === current.supplier).map((m) => m.externalId),
  );
  return mappings.flatMap((mapping) => {
    const currentOffer = fresh.byId.get(mapping.externalId);
    if (
      mapping.supplier !== current.supplier ||
      mapping.automaticVerified ||
      (currentOffer && (currentOffer.stock !== 0 || currentOffer.fingerprint !== mapping.fingerprint))
    )
      return [];
    const key = old.byId.has(mapping.externalId) ? knownRelistKey(mapping, old) : mapping.relistKey;
    const next = key && fresh.inStockByKey.get(key);
    if (
      !next ||
      next.flags.length ||
      (old.byId.has(next.externalId) && old.byId.has(mapping.externalId))
    )
      return [];
    if (claimed?.has(next.externalId) || attached.has(next.externalId)) return [];
    attached.add(next.externalId);
    return [{ ...mapping, externalId: next.externalId, fingerprint: next.fingerprint }];
  });
}

async function attachRelistedOffers(
  tx: Prisma.TransactionClient,
  previous: Catalog,
  current: Catalog,
) {
  const old = relistIndex(previous);
  const fresh = relistIndex(current);
  const plans = await tx.productPlan.findMany({
    where: { source: "SUPPLIER", isActive: true, product: { isActive: true } },
    orderBy: { id: "asc" },
    select: {
      id: true,
      variant: true,
      durationDays: true,
      supplierMappings: true,
      updatedAt: true,
    },
  });
  // Claim IDs per supplier across all active plans, including additions from this sync.
  const claimed = new Set(
    plans.flatMap((p) => readMappings(p.supplierMappings)
      .filter((m) => m.supplier === current.supplier)
      .map((m) => m.externalId)),
  );
  for (const plan of plans) {
    const variant = readVariant(plan.variant);
    const mappings = readMappings(plan.supplierMappings);
    if (!variant || !mappings.length || !plan.supplierMappings) continue;
    const signature = variantKey(variant, plan.durationDays);
    const additions = relistedMappings(mappings, previous, current, old, fresh, claimed).filter(
      (mapping) => {
        const offer = fresh.byId.get(mapping.externalId)!;
        return (
          mapping.variantKey === signature &&
          warrantyMatches(offer, variant) &&
          deliveryMatches(offer, variant)
        );
      },
    );
    const nextMappings = [...mappings, ...additions.slice(0, 20 - mappings.length)].map(
      (mapping) => {
        if (
          mapping.supplier !== current.supplier ||
          mapping.relistKey ||
          mapping.automaticVerified ||
          mapping.variantKey !== signature
        )
          return mapping;
        const relistKey = knownRelistKey(mapping, fresh) ?? knownRelistKey(mapping, old);
        return relistKey ? { ...mapping, relistKey } : mapping;
      },
    );
    if (nextMappings.length === mappings.length && mappings.every((m, i) => m === nextMappings[i]))
      continue;
    const updated = await tx.productPlan.updateMany({
      where: {
        id: plan.id,
        source: "SUPPLIER",
        isActive: true,
        product: { isActive: true },
        updatedAt: plan.updatedAt,
        supplierMappings: { equals: plan.supplierMappings },
      },
      data: { supplierMappings: nextMappings },
    });
    if (!updated.count)
      throw new AppError(409, "SYNC_BUSY", "A supplier plan changed during catalog refresh");
    for (const m of nextMappings) if (m.supplier === current.supplier) claimed.add(m.externalId);
  }
}

export function syncCatalog(id: SupplierId): Promise<Catalog> {
  const running = runningSyncs.get(id);
  if (running) return running;
  const sync = refreshCatalog(id).finally(() => runningSyncs.delete(id));
  runningSyncs.set(id, sync);
  return sync;
}
export async function supplierOverview() {
  const [all, plans, pricing, fx] = await Promise.all([
    catalogs(),
    prisma.productPlan.findMany({
      where: { source: "SUPPLIER", isActive: true, product: { isActive: true } },
      select: { supplierMappings: true },
    }),
    getPricing(),
    fxStatus(),
  ]);
  const mappings = plans.flatMap((plan) => readMappings(plan.supplierMappings));
  const now = Date.now();
  return {
    suppliers: supplierIds.map((id) => {
      const catalog = all.get(id);
      const age = catalog ? now - Date.parse(catalog.fetchedAt) : NaN;
      const current = catalog && age >= 0 && age < 60000;
      const offers = new Map(catalog?.offers.map((offer) => [offer.externalId, offer]));
      const mapped = new Set<string>();
      const changed = new Set<string>();
      const missing = new Set<string>();
      for (const mapping of mappings) {
        if (mapping.supplier !== id) continue;
        const offer = offers.get(mapping.externalId);
        if (!offer) missing.add(mapping.externalId);
        else if (offer.fingerprint !== mapping.fingerprint) changed.add(mapping.externalId);
        else mapped.add(mapping.externalId);
      }
      return {
        id,
        label: supplierEndpoints[id].label,
        configured: !!process.env[supplierEndpoints[id].env]?.trim(),
        catalog: catalog ?? null,
        stockAudit: current
          ? {
              missing: missing.size,
              changed: [...changed].filter((externalId) => !mapped.has(externalId)).length,
              stockedUnmapped: catalog.offers.filter(
                (offer) => (offer.stock ?? 0) > 0 && !mapped.has(offer.externalId),
              ).length,
            }
          : null,
      };
    }),
    pricing,
    fx,
  };
}
export async function getPricing(): Promise<Pricing | null> {
  const row = await prisma.siteSetting.findUnique({ where: { key: "suppliers.pricing" } });
  if (!row)
    return process.env.NAVASAN_API_KEY?.trim()
      ? pricingSchema.parse({
          enabled: true,
          rateSource: "NAVASAN_FREE",
          rates: {},
          markupPercent: "40",
          minimumProfitIrr: "0",
          fixedCostIrr: "0",
          ttlSeconds: 60,
          updatedAt: new Date().toISOString(),
        })
      : null;
  try {
    return pricingSchema.parse(JSON.parse(row.value));
  } catch {
    return null;
  }
}
export async function setPricing(input: Omit<Pricing, "updatedAt">) {
  const policy = pricingSchema.parse({ ...input, updatedAt: new Date().toISOString() });
  if (
    policy.enabled &&
    policy.rateSource !== "NAVASAN_FREE" &&
    !policy.rates.USD &&
    !policy.rates.USDT
  )
    throw new AppError(400, "RATE_REQUIRED", "At least one exchange rate is required");
  await prisma.siteSetting.upsert({
    where: { key: "suppliers.pricing" },
    create: { key: "suppliers.pricing", value: JSON.stringify(policy) },
    update: { value: JSON.stringify(policy) },
  });
  return policy;
}
function deliveryMatches(offer: Offer, variant: Variant, automaticVerified?: boolean) {
  const delivery =
    offer.delivery === "UNVERIFIED" ? (automaticVerified ? "AUTOMATIC" : "MANUAL") : offer.delivery;
  return (
    delivery === variant.delivery &&
    !(variant.delivery === "AUTOMATIC" && offer.flags.includes("INPUT_CONFLICT"))
  );
}

function warrantyMatches(offer: Offer, variant: Variant) {
  // The store approved this warranty for the reviewed listing, including its stated exclusions.
  if (isReviewedPremiKeyPlus(offer)) {
    return (
      variant.warranty.kind === "WARRANTED" &&
      variant.warranty.days === 30 &&
      variant.warranty.coverage === "FULL"
    );
  }
  return (
    offer.warranty.kind === variant.warranty.kind &&
    offer.warranty.days === variant.warranty.days &&
    !(variant.warranty.kind === "WARRANTED" && offer.flags.includes("WARRANTY_CONFLICT"))
  );
}

export async function verifyMappings(
  raw: z.infer<typeof mappingSchema>[],
  variant: Variant,
  durationDays: number | null,
): Promise<Mapping[]> {
  const all = await catalogs();
  const signature = variantKey(variant, durationDays);
  const seen = new Set<string>();
  return raw.map((mapping) => {
    const identity = mapping.supplier + "\0" + mapping.externalId;
    if (seen.has(identity))
      throw new AppError(400, "DUPLICATE_MAPPING", "Supplier offer is already mapped");
    seen.add(identity);
    const catalog = all.get(mapping.supplier);
    const offer = catalog?.offers.find((o) => o.externalId === mapping.externalId);
    if (!offer || offer.fingerprint !== mapping.fingerprint)
      throw new AppError(409, "OFFER_CHANGED", "Refresh and review the supplier offer again");
    assertMappable(offer, variant, mapping.automaticVerified);
    return { ...mapping, variantKey: signature };
  });
}

const blockerMessages = {
  OFFER_REQUIRES_REVIEW: "This offer requires a separate supported product flow",
  WARRANTY_MISMATCH: "Warranty duration must match the supplier offer",
  DELIVERY_NOT_VERIFIED: "Supplier delivery must match the selected variant",
} as const;
type MappingBlocker = keyof typeof blockerMessages;
function mappingBlocker(
  offer: Offer,
  variant: Variant,
  automaticVerified?: boolean,
): MappingBlocker | null {
  if (offer.flags.some((f) => ["SENSITIVE_MANUAL_FLOW", "DIFFERENT_PRODUCT_REVIEW"].includes(f)))
    return "OFFER_REQUIRES_REVIEW";
  if (!warrantyMatches(offer, variant)) return "WARRANTY_MISMATCH";
  if (!deliveryMatches(offer, variant, automaticVerified)) return "DELIVERY_NOT_VERIFIED";
  return null;
}
function assertMappable(offer: Offer, variant: Variant, automaticVerified?: boolean) {
  const blocker = mappingBlocker(offer, variant, automaticVerified);
  if (blocker) throw new AppError(409, blocker, blockerMessages[blocker]);
}

function reviewOffer(offer: Offer) {
  return {
    name: offer.name,
    description: offer.description,
    cost: offer.cost,
    currency: offer.currency,
    stock: offer.stock,
    onRequest: offer.onRequest,
    delivery: offer.delivery,
    warranty: offer.warranty,
    flags: offer.flags,
    fingerprint: offer.fingerprint,
  };
}

// Admin queue of mapped offers whose full fingerprint no longer matches. Each item
// stays off sale until reapproveMapping accepts the exact fingerprint shown here.
export async function mappingReview() {
  const [all, drift, plans] = await Promise.all([
    catalogs(),
    readDrift(prisma),
    prisma.productPlan.findMany({
      where: { source: "SUPPLIER", isActive: true, product: { isActive: true } },
      orderBy: [{ productId: "asc" }, { sortOrder: "asc" }],
      select: {
        id: true,
        label: true,
        variant: true,
        durationDays: true,
        supplierMappings: true,
        product: { select: { name: true, slug: true } },
      },
    }),
  ]);
  const items = [];
  for (const plan of plans) {
    const variant = readVariant(plan.variant);
    const signature = variant ? variantKey(variant, plan.durationDays) : null;
    for (const mapping of readMappings(plan.supplierMappings)) {
      const catalog = all.get(mapping.supplier);
      const offer = catalog && offerMapFor(catalog).get(mapping.externalId);
      if (!offer || offer.fingerprint === mapping.fingerprint) continue;
      const previous =
        drift.get(driftId(mapping.supplier, mapping.externalId, mapping.fingerprint))?.previous ??
        null;
      const change = classifyOfferChange(previous, offer);
      items.push({
        planId: plan.id,
        planLabel: plan.label,
        productName: plan.product.name,
        productSlug: plan.product.slug,
        durationDays: plan.durationDays,
        variant,
        supplier: mapping.supplier,
        supplierLabel: supplierEndpoints[mapping.supplier].label,
        externalId: mapping.externalId,
        automaticVerified: !!mapping.automaticVerified,
        kind: change.kind,
        changedFields: change.fields,
        blocker:
          !variant || mapping.variantKey !== signature
            ? ("MAPPING_STALE" as const)
            : mappingBlocker(offer, variant, mapping.automaticVerified),
        previous: previous && reviewOffer(previous),
        current: reviewOffer(offer),
        catalogFetchedAt: catalog!.fetchedAt,
      });
    }
  }
  return { items };
}

export const reapproveInput = z
  .object({
    planId: z.string().min(1).max(100),
    supplier: z.enum(supplierIds),
    externalId: z.string().min(1).max(100),
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();

export async function reapproveMapping(input: z.infer<typeof reapproveInput>) {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM product_plans WHERE id=${input.planId} FOR UPDATE`;
    const plan = rows.length
      ? await tx.productPlan.findUnique({
          where: { id: input.planId },
          select: {
            source: true,
            isActive: true,
            variant: true,
            durationDays: true,
            supplierMappings: true,
          },
        })
      : null;
    if (!plan || plan.source !== "SUPPLIER" || !plan.isActive)
      throw new AppError(404, "NOT_FOUND", "Supplier plan not found");
    const mappings = readMappings(plan.supplierMappings);
    const index = mappings.findIndex(
      (m) => m.supplier === input.supplier && m.externalId === input.externalId,
    );
    if (index < 0) throw new AppError(404, "NOT_FOUND", "Supplier mapping not found");
    const mapping = mappings[index];
    const variant = readVariant(plan.variant);
    if (!variant || mapping.variantKey !== variantKey(variant, plan.durationDays))
      throw new AppError(
        409,
        "MAPPING_STALE",
        "The plan changed after this mapping; remap it in the plan editor",
      );
    const offer = (await catalogs(tx))
      .get(input.supplier)
      ?.offers.find((o) => o.externalId === input.externalId);
    if (!offer || offer.fingerprint !== input.fingerprint)
      throw new AppError(409, "OFFER_CHANGED", "Refresh and review the supplier offer again");
    if (mapping.fingerprint === offer.fingerprint)
      throw new AppError(409, "MAPPING_CURRENT", "This mapping already matches the offer");
    assertMappable(offer, variant, mapping.automaticVerified);
    const next: Mapping = {
      supplier: mapping.supplier,
      externalId: mapping.externalId,
      fingerprint: offer.fingerprint,
      variantKey: mapping.variantKey,
      ...(mapping.automaticVerified ? { automaticVerified: true } : {}),
    };
    await tx.productPlan.update({
      where: { id: input.planId },
      data: { supplierMappings: mappings.map((m, i) => (i === index ? next : m)) },
    });
    const drift = await readDrift(tx);
    if (drift.delete(driftId(mapping.supplier, mapping.externalId, mapping.fingerprint)))
      await writeDrift(tx, drift);
    return { planId: input.planId, mapping: next };
  });
}
export type SourcePlan = {
  supplierInquiryOnly?: boolean;
  productType?: "ACCOUNT" | "LICENSE" | "GIFTCARD";
  id: string;
  source: string;
  variant: unknown;
  supplierMappings: unknown;
  durationDays: number | null;
};
export function supplierStockState(plan: SourcePlan, all: Map<SupplierId, Catalog>, now: number, reviewed?: Offer[]) {
  const offers: Array<{ offer: Offer; expiresAt: number }> = [];
  let stockUnconfirmed = false;
  const variant = readVariant(plan.variant);
  if (plan.source !== "SUPPLIER" || !variant) return { offers, stockUnconfirmed };
  const signature = variantKey(variant, plan.durationDays);
  for (const mapping of readMappings(plan.supplierMappings)) {
    if (mapping.variantKey !== signature) continue;
    const c = all.get(mapping.supplier);
    const fetchedAt = c ? Date.parse(c.fetchedAt) : NaN;
    const expiresAt = fetchedAt + 60000;
    if (!c || !Number.isFinite(fetchedAt) || fetchedAt > now || expiresAt <= now) {
      stockUnconfirmed = true;
      continue;
    }
    const offer = offerMapFor(c).get(mapping.externalId);
    if (!offer) continue;
    if (offer.fingerprint !== mapping.fingerprint) {
      stockUnconfirmed ||= (offer.stock ?? 0) > 0 || offer.onRequest;
      continue;
    }
    if (requiresPersonalSecrets(offer.description)) continue;
    reviewed?.push(offer);
    if (
      !warrantyMatches(offer, variant) ||
      !deliveryMatches(offer, variant, mapping.automaticVerified) ||
      offer.flags.some((f) => ["SENSITIVE_MANUAL_FLOW", "DIFFERENT_PRODUCT_REVIEW"].includes(f)) ||
      (!((offer.stock ?? 0) > 0) &&
        !(offer.stock === null && offer.onRequest && variant.delivery === "MANUAL"))
    )
      continue;
    offers.push({ offer, expiresAt });
  }
  return { offers, stockUnconfirmed: !offers.length && stockUnconfirmed };
}

export function matchingOffers(plan: SourcePlan, all: Map<SupplierId, Catalog>, now = Date.now()) {
  return supplierStockState(plan, all, now).offers;
}

export type SupplierCapabilityLike = {
  capabilities: {
    priceCeiling: boolean;
    walletExposure?: boolean;
    idempotency: boolean;
    lookup: boolean;
    emailInvite?: boolean;
  };
};

export function supplierCapabilitySupported(adapter: SupplierCapabilityLike | undefined) {
  return (
    !!adapter &&
    (adapter.capabilities.priceCeiling === true || adapter.capabilities.walletExposure === true) &&
    adapter.capabilities.idempotency === true &&
    adapter.capabilities.lookup === true
  );
}

export function offerMatchesCheckoutVariant(
  variant: Variant,
  offer: Offer,
  adapter: SupplierCapabilityLike | undefined,
) {
  if (!supplierCapabilitySupported(adapter) || blocksAutomaticPurchase(offer, variant.warranty.kind))
    return false;
  if ((offer.stock ?? 0) < 1 || offer.onRequest) return false;
  if (variant.delivery === "AUTOMATIC" && ["ACCOUNT", "CODE"].includes(variant.fulfillment))
    return true;
  return (
    variant.fulfillment === "INVITE" &&
    offer.requiresCustomerEmail === true &&
    adapter!.capabilities.emailInvite === true
  );
}

export function evaluateSupplierPlanEligibility(
  plan: SourcePlan,
  all: Map<SupplierId, Catalog>,
  registry: ReadonlyMap<SupplierId, SupplierCapabilityLike>,
  now = Date.now(),
) {
  const variant = readVariant(plan.variant);
  if (plan.source !== "SUPPLIER" || plan.supplierInquiryOnly || !variant)
    return { eligible: false, emailRequired: false };
  const matches = matchingOffers(plan, all, now).filter(({ offer }) =>
    offerMatchesCheckoutVariant(variant, offer, registry.get(offer.supplier)),
  );
  if (!matches.length) return { eligible: false, emailRequired: false };
  return { eligible: true, emailRequired: variant.fulfillment === "INVITE" };
}

export type IndicativePrice = { amount: number; currency: "IRR"; expiresAt: string };

function priceOffer(
  { offer, expiresAt }: ReturnType<typeof matchingOffers>[number],
  resolved: Awaited<ReturnType<typeof quotePricing>>,
  now: Date,
) {
  return {
    amount: indicativePrice(offer.cost, offer.currency, resolved.policy, now),
    expiresAt: Math.min(
      expiresAt,
      resolved.rateExpiresAt,
      rateExpiry(resolved.policy),
      now.getTime() + 60000,
    ),
  };
}

const staticCapabilities: ReadonlyMap<SupplierId, SupplierCapabilityLike> = new Map([
  [
    "canboso",
    { capabilities: { priceCeiling: false, walletExposure: true, idempotency: true, lookup: true, emailInvite: true } },
  ],
  [
    "canboso2",
    { capabilities: { priceCeiling: false, walletExposure: true, idempotency: true, lookup: true, emailInvite: true } },
  ],
  [
    "ventebot",
    { capabilities: { priceCeiling: false, walletExposure: true, idempotency: true, lookup: true } },
  ],
]);

import { createHash as termsHash } from "node:crypto";
import { sellerTerms } from "./seller-terms";

export async function sourceStates(plans: SourcePlan[], includeIndicativePrice = false) {
  const result = new Map<
    string,
    {
      inStock: boolean;
      availableStock: number;
      quoteRequired: boolean;
      indicativePrice: IndicativePrice | null;
      stockUnconfirmed: boolean;
      checkoutEligible: boolean;
      emailRequired: boolean;
      equivalentOffer?: string;
      terms: ReturnType<typeof sellerTerms>;
    }
  >();
  if (!plans.some((p) => p.source === "SUPPLIER")) return result;
  const all = await catalogs();
  const registry =
    process.env.OOSTA_SUPPLIER_WALLET_PURCHASES === "true"
      ? liveSupplierRegistry()
      : staticCapabilities;
  const now = new Date();
  const stockedOffers = new Map<string, ReturnType<typeof matchingOffers>>();
  for (const p of plans.filter((p) => p.source === "SUPPLIER")) {
    const reviewed: Offer[] = [];
    const { offers, stockUnconfirmed } = supplierStockState(p, all, now.getTime(), reviewed);
    const variant = !p.supplierInquiryOnly && offers.length > 0 ? readVariant(p.variant) : null;
    const eligible = Boolean(
      variant &&
        offers.some(({ offer }) =>
          offerMatchesCheckoutVariant(variant, offer, registry.get(offer.supplier)),
        ),
    );
    if (includeIndicativePrice) {
      const stocked = offers.filter(({ offer }) => (offer.stock ?? 0) > 0);
      if (stocked.length) stockedOffers.set(p.id, stocked);
    }
    result.set(p.id, {
      equivalentOffer: offers.length === 1 && offers[0].offer.description?.trim()
        ? termsHash("sha256").update(JSON.stringify([offers[0].offer.name, offers[0].offer.description, offers[0].offer.warranty.days])).digest("hex")
        : undefined,
      terms: sellerTerms(offers.length ? offers.map(({ offer }) => offer) : reviewed),
      inStock: offers.length > 0,
      availableStock: Math.max(0, ...offers.map((x) => x.offer.stock ?? 0)),
      quoteRequired: true,
      indicativePrice: null,
      stockUnconfirmed,
      checkoutEligible: eligible,
      emailRequired: eligible && variant!.fulfillment === "INVITE",
    });
  }
  if (!stockedOffers.size) return result;
  const policy = await getPricing();
  if (!policy?.enabled) return result;
  const resolved = await quotePricing(policy, now.getTime()).catch((error: unknown) => {
    if (error instanceof AppError) return null;
    throw error;
  });
  if (!resolved) return result;
  for (const [id, offers] of stockedOffers) {
    let lowest: ReturnType<typeof priceOffer> | null = null;
    for (const offer of offers) {
      try {
        const price = priceOffer(offer, resolved, now);
        if (price.expiresAt <= Date.now()) continue;
        if (
          !lowest ||
          price.amount.lt(lowest.amount) ||
          (price.amount.eq(lowest.amount) && price.expiresAt > lowest.expiresAt)
        )
          lowest = price;
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
      }
    }
    if (lowest)
      result.get(id)!.indicativePrice = {
        amount: Number(lowest.amount),
        currency: "IRR",
        expiresAt: new Date(lowest.expiresAt).toISOString(),
      };
  }
  return result;
}
export async function quote(planId: string, options: { allowSync?: boolean } = {}) {
  const plan = await prisma.productPlan.findFirst({
    where: { id: planId, isActive: true, product: { isActive: true } },
  });
  if (!plan || plan.source !== "SUPPLIER" || !readVariant(plan.variant))
    throw new AppError(404, "NOT_FOUND", "Supplier variant not found");
  if (plan.supplierInquiryOnly)
    throw new AppError(409, "SUPPLIER_INQUIRY_ONLY", "Contact support for this plan");
  const [all, policy] = await Promise.all([catalogs(), getPricing()]);
  if (
    !policy ||
    !policy.enabled ||
    (policy.rateSource !== "NAVASAN_FREE" && rateExpiry(policy) <= Date.now())
  )
    throw new AppError(
      503,
      "PRICING_UNAVAILABLE",
      "Exchange rates and profit policy have not been configured",
    );
  const resolved = await quotePricing(policy);
  let offers = matchingOffers(plan, all);
  if (!offers.length && options.allowSync !== false) {
    const ids = [...new Set(readMappings(plan.supplierMappings).map((m) => m.supplier))];
    await Promise.allSettled(
      ids
        .filter((id) => !!process.env[supplierEndpoints[id].env]?.trim())
        .map((id) => syncCatalog(id)),
    );
    offers = matchingOffers(plan, await catalogs());
  }
  if (!offers.length)
    throw new AppError(409, "NO_CURRENT_OFFER", "No fresh matching supplier offer is available");
  const now = new Date();
  const prices = offers.flatMap((offer) => {
    try {
      return [priceOffer(offer, resolved, now)];
    } catch (e) {
      if (e instanceof AppError && e.code === "PRICING_UNAVAILABLE") return [];
      throw e;
    }
  });
  if (!prices.length)
    throw new AppError(
      503,
      "PRICING_UNAVAILABLE",
      "A fresh exchange rate for this currency is required",
    );
  const min = Prisma.Decimal.min(...prices.map((p) => p.amount));
  const max = Prisma.Decimal.max(...prices.map((p) => p.amount));
  return {
    planId,
    variantKey: variantKey(readVariant(plan.variant)!, plan.durationDays),
    amount: Number(min),
    range: { min: Number(min), max: Number(max) },
    currency: "IRR",
    quotedAt: new Date().toISOString(),
    expiresAt: new Date(Math.min(...prices.map((p) => p.expiresAt))).toISOString(),
    kind: "INDICATIVE" as const,
    checkoutEnabled: false,
    fx: resolved.fx,
  };
}

export function startCatalogRefresh(): () => void {
  const ids = supplierIds.filter((id) => !!process.env[supplierEndpoints[id].env]?.trim());
  const stops = ids.map((id) => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failed = false;
    const refresh = async () => {
      const startedAt = Date.now();
      try {
        await syncCatalog(id);
        if (failed) console.info(`[supplier-stock] ${id} refresh recovered`);
        failed = false;
      } catch (error) {
        const tag =
          error instanceof AppError ? error.code : error instanceof Error ? error.name : "ERROR";
        if (!failed) console.warn(`[supplier-stock] ${id} refresh failed (${tag})`);
        failed = true;
      }
      if (!stopped) {
        timer = setTimeout(
          refresh,
          failed ? 5000 : Math.max(1000, 30000 - (Date.now() - startedAt)),
        );
        timer.unref();
      }
    };
    void refresh();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  });
  return () => stops.forEach((stop) => stop());
}
