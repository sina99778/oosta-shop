// Automatic supplier listing: after catalog refreshes, list clear offers, re-approve safe drift,
// queue unclear offers for an administrator and send a daily Telegram summary.
import { createHash } from "node:crypto";
import { z } from "zod";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/httpError";
import { createPlan, updatePlan } from "../admin/admin.service";
import { invalidateCatalogCache } from "../catalog/catalog.service";
import type { Catalog, Offer } from "./catalog";
import { catalogs, mappingReview, reapproveMapping, verifyMappings } from "./suppliers.service";
import { readMappings, readVariant, supplierIds, variantSchema, type Variant } from "./variant";
import {
  autoListingSettingsSchema,
  classifyOffer,
  defaultAutoListingSettings,
  safeDrift,
  sameListing,
  type AutoListingSettings,
} from "./auto-listing-rules";

const SETTINGS_KEY = "suppliers.autoListing.settings";
const STATE_KEY = "suppliers.autoListing.state";
const LOG_LIMIT = 300;
const FRESH_MS = 5 * 60_000;
const REPORT_MS = 24 * 60 * 60_000;
const SUPPLIER_PLAN_PRICE = 10; // Storefront prices for supplier plans come from live quotes.

export type LogAction =
  | "LISTED"
  | "APPENDED"
  | "REAPPROVED"
  | "DELIVERY_SWITCHED"
  | "QUEUED"
  | "APPROVED"
  | "DISMISSED"
  | "FAILED";
export type LogEntry = {
  at: string;
  action: LogAction;
  offer?: string;
  name?: string;
  planId?: string;
  product?: string;
  reason?: string;
};
export type QueueItem = {
  id: string;
  offer: string;
  name: string;
  reason: string;
  slug: string | null;
  label: string;
  days: number | null;
  variant: Variant;
  cost: string;
  currency: string;
  queuedAt: string;
};
type State = {
  lastRunAt: string | null;
  lastReportAt: string | null;
  log: LogEntry[];
  queue: QueueItem[];
  dismissed: string[];
};
const emptyState = (): State => ({
  lastRunAt: null,
  lastReportAt: null,
  log: [],
  queue: [],
  dismissed: [],
});

export const queueId = (offer: string) => createHash("sha256").update(offer).digest("hex").slice(0, 24);
const offerKey = (o: Pick<Offer, "supplier" | "externalId">) => `${o.supplier}:${o.externalId}`;
const stocked = (o: Offer) => (o.stock ?? 0) > 0 || (o.stock === null && o.onRequest);

export async function readAutoListingSettings(): Promise<AutoListingSettings> {
  const row = await prisma.siteSetting.findUnique({ where: { key: SETTINGS_KEY } });
  if (!row) return defaultAutoListingSettings;
  try {
    return autoListingSettingsSchema.parse(JSON.parse(row.value));
  } catch {
    // A corrupt setting must not list anything automatically.
    return { ...defaultAutoListingSettings, enabled: false };
  }
}

export async function saveAutoListingSettings(input: AutoListingSettings) {
  const settings = autoListingSettingsSchema.parse(input);
  await prisma.siteSetting.upsert({
    where: { key: SETTINGS_KEY },
    create: { key: SETTINGS_KEY, value: JSON.stringify(settings) },
    update: { value: JSON.stringify(settings) },
  });
  return settings;
}

async function readState(): Promise<State> {
  const row = await prisma.siteSetting.findUnique({ where: { key: STATE_KEY } });
  if (!row) return emptyState();
  try {
    return { ...emptyState(), ...(JSON.parse(row.value) as Partial<State>) };
  } catch {
    return emptyState();
  }
}

async function writeState(state: State) {
  state.log = state.log.slice(-LOG_LIMIT);
  state.dismissed = state.dismissed.slice(-2000);
  const value = JSON.stringify(state);
  await prisma.siteSetting.upsert({
    where: { key: STATE_KEY },
    create: { key: STATE_KEY, value },
    update: { value },
  });
}

const code = (e: unknown) =>
  e instanceof AppError ? e.code : e instanceof Error ? e.message.slice(0, 120) : "ERROR";

function freshOffers(all: Map<string, Catalog>, now: number) {
  const out = new Map<string, Offer>();
  for (const catalog of all.values()) {
    if (now - Date.parse(catalog.fetchedAt) > FRESH_MS) continue;
    for (const offer of catalog.offers) out.set(offerKey(offer), offer);
  }
  return out;
}

export type RunSummary = {
  ran: boolean;
  listed: number;
  appended: number;
  reapproved: number;
  switched: number;
  queued: number;
  failed: number;
};

let running = false;

/** One pass of automatic listing. Never deletes plans or products. */
export async function runAutoListing(options: { force?: boolean; now?: number } = {}) {
  const summary: RunSummary = {
    ran: false,
    listed: 0,
    appended: 0,
    reapproved: 0,
    switched: 0,
    queued: 0,
    failed: 0,
  };
  const settings = await readAutoListingSettings();
  if ((!settings.enabled && !options.force) || running) return summary;
  running = true;
  try {
    const now = options.now ?? Date.now();
    const at = new Date(now).toISOString();
    const state = await readState();
    const log = (entry: Omit<LogEntry, "at">) => state.log.push({ at, ...entry });
    let budget = settings.maxPerRun;

    // 1. Mapped offers that changed: re-approve when the buyer-facing facts still match.
    const review = await mappingReview();
    const plansById = new Map(
      (
        await prisma.productPlan.findMany({
          where: { id: { in: review.items.map((i) => i.planId) } },
          select: { id: true, label: true, durationDays: true, product: { select: { slug: true } } },
        })
      ).map((p) => [p.id, p]),
    );
    const switchCandidates = new Set<string>();
    for (const item of review.items) {
      if (budget <= 0) break;
      const plan = plansById.get(item.planId);
      if (!plan) continue;
      if (item.blocker === "DELIVERY_NOT_VERIFIED") switchCandidates.add(item.planId);
      if (item.blocker) continue;
      const k = `${item.supplier}:${item.externalId}`;
      if (
        !safeDrift(
          { label: plan.label, durationDays: plan.durationDays, productSlug: plan.product.slug },
          item.previous,
          item.current,
          settings,
        )
      )
        continue;
      try {
        await reapproveMapping({
          planId: item.planId,
          supplier: item.supplier,
          externalId: item.externalId,
          fingerprint: item.current.fingerprint,
        });
        summary.reapproved++;
        budget--;
        log({ action: "REAPPROVED", offer: k, name: item.current.name, planId: item.planId });
      } catch (e) {
        summary.failed++;
        log({ action: "FAILED", offer: k, name: item.current.name, planId: item.planId, reason: code(e) });
      }
    }

    // 2. Manual plans whose offers all became automatic and that have never been sold.
    let all = await catalogs();
    let offers = freshOffers(all, now);
    for (const id of switchCandidates) {
      if (budget <= 0) break;
      const plan = await prisma.productPlan.findUnique({ where: { id } });
      const variant = plan && readVariant(plan.variant);
      if (!plan || !variant || variant.delivery !== "MANUAL") continue;
      const mappings = readMappings(plan.supplierMappings);
      const current = mappings.map((m) => offers.get(`${m.supplier}:${m.externalId}`));
      if (current.some((o) => !o || o.delivery !== "AUTOMATIC")) continue;
      const used =
        (await prisma.orderItem.count({ where: { planId: id } })) +
        (await prisma.inventoryItem.count({ where: { planId: id } }));
      if (used) continue;
      try {
        await updatePlan(id, { variant: { ...variant, delivery: "AUTOMATIC" } });
        await updatePlan(id, {
          supplierMappings: mappings.map((m, i) => ({
            supplier: m.supplier,
            externalId: m.externalId,
            fingerprint: current[i]!.fingerprint,
          })),
        });
        summary.switched++;
        budget--;
        log({ action: "DELIVERY_SWITCHED", planId: id, name: plan.label });
      } catch (e) {
        summary.failed++;
        log({ action: "FAILED", planId: id, name: plan.label, reason: code(e) });
      }
    }

    // 3. In-stock offers no plan uses yet.
    all = await catalogs();
    offers = freshOffers(all, now);
    const products = await prisma.product.findMany({
      select: {
        id: true,
        slug: true,
        plans: {
          where: { source: "SUPPLIER" },
          select: {
            id: true,
            label: true,
            isActive: true,
            durationDays: true,
            variant: true,
            supplierMappings: true,
          },
        },
      },
    });
    const productBySlug = new Map(products.map((p) => [p.slug, p]));
    const mapped = new Set<string>();
    for (const p of products)
      for (const plan of p.plans)
        for (const m of readMappings(plan.supplierMappings)) mapped.add(`${m.supplier}:${m.externalId}`);
    const dismissed = new Set(state.dismissed);
    const queue = new Map(state.queue.map((q) => [q.offer, q]));
    // Plans whose other mappings no longer verify cannot take new offers this run.
    const blockedTargets = new Set<string>();
    for (const [k, offer] of offers) {
      if (!stocked(offer) || mapped.has(k)) {
        queue.delete(k);
        continue;
      }
      if (dismissed.has(k)) continue;
      const decision = classifyOffer(offer, settings, new Set(productBySlug.keys()));
      if (decision.kind === "EXCLUDE") {
        queue.delete(k);
        continue;
      }
      if (decision.kind === "QUEUE") {
        if (!queue.has(k)) {
          queue.set(k, {
            id: queueId(k),
            offer: k,
            name: offer.name,
            reason: decision.reason,
            slug: decision.slug,
            label: decision.label,
            days: decision.days,
            variant: decision.variant,
            cost: offer.cost,
            currency: offer.currency,
            queuedAt: at,
          });
          summary.queued++;
          log({ action: "QUEUED", offer: k, name: offer.name, reason: decision.reason });
        }
        continue;
      }
      if (budget <= 0) continue;
      const product = productBySlug.get(decision.slug)!;
      const mapping = { supplier: offer.supplier, externalId: offer.externalId, fingerprint: offer.fingerprint };
      const target = product.plans.find((plan) => {
        const v = readVariant(plan.variant);
        return (
          plan.isActive &&
          !blockedTargets.has(plan.id) &&
          !!v &&
          readMappings(plan.supplierMappings).length < 20 &&
          sameListing({ label: plan.label, durationDays: plan.durationDays, variant: v }, decision.label, decision.days, decision.variant)
        );
      });
      try {
        let appended = false;
        if (target) {
          const existing = readMappings(target.supplierMappings).map((m) => ({
            supplier: m.supplier,
            externalId: m.externalId,
            fingerprint: m.fingerprint,
            ...(m.automaticVerified ? { automaticVerified: true } : {}),
          }));
          try {
            await updatePlan(target.id, { supplierMappings: [...existing, mapping] });
            appended = true;
          } catch (e) {
            // Another mapping on the target is stale or blocked; list this offer on its own plan.
            if (!(e instanceof AppError && e.statusCode === 409)) throw e;
            blockedTargets.add(target.id);
          }
        }
        if (appended) {
          summary.appended++;
          log({ action: "APPENDED", offer: k, name: offer.name, planId: target!.id, product: product.slug });
        } else {
          const plan = await createPlan(product.id, {
            label: decision.label,
            durationDays: decision.days,
            price: SUPPLIER_PLAN_PRICE,
            source: "SUPPLIER",
            isActive: true,
            sortOrder: 500,
            variant: decision.variant,
            supplierMappings: [mapping],
          });
          product.plans.push({
            id: plan.id,
            label: plan.label,
            isActive: true,
            durationDays: plan.durationDays,
            variant: plan.variant,
            supplierMappings: plan.supplierMappings,
          });
          summary.listed++;
          log({ action: "LISTED", offer: k, name: offer.name, planId: plan.id, product: product.slug });
        }
        budget--;
        mapped.add(k);
        queue.delete(k);
      } catch (e) {
        summary.failed++;
        log({ action: "FAILED", offer: k, name: offer.name, product: product.slug, reason: code(e) });
      }
    }
    // Drop queued offers that disappeared from a fresh catalog; keep them while a catalog is stale.
    const freshSuppliers = new Set(
      [...all.values()].filter((c) => now - Date.parse(c.fetchedAt) <= FRESH_MS).map((c) => c.supplier),
    );
    state.queue = [...queue.values()].filter(
      (q) => offers.has(q.offer) || !freshSuppliers.has(q.offer.split(":")[0] as Catalog["supplier"]),
    );
    state.lastRunAt = at;
    await writeState(state);
    if (summary.listed || summary.appended || summary.reapproved || summary.switched)
      invalidateCatalogCache();
    summary.ran = true;
    return summary;
  } finally {
    running = false;
  }
}

/** Daily Telegram summary of automatic changes and pending decisions. */
export async function autoListingReport(now = Date.now()) {
  const state = await readState();
  const since = state.lastReportAt ? Date.parse(state.lastReportAt) : now - REPORT_MS;
  const recent = state.log.filter((e) => Date.parse(e.at) > since);
  const count = (a: LogAction) => recent.filter((e) => e.action === a).length;
  const settings = await readAutoListingSettings();
  const lines = [
    "📦 گزارش روزانهٔ لیست خودکار تأمین‌کننده‌ها",
    settings.enabled ? "وضعیت: فعال" : "وضعیت: خاموش",
    `پلن جدید: ${count("LISTED")}`,
    `اضافه به پلن موجود: ${count("APPENDED")}`,
    `نگاشت تأییدشده خودکار: ${count("REAPPROVED")}`,
    `تغییر به تحویل خودکار: ${count("DELIVERY_SWITCHED")}`,
    `ناموفق: ${count("FAILED")}`,
    `در صف تأیید شما: ${state.queue.length}`,
  ];
  const listed = recent.filter((e) => e.action === "LISTED").slice(0, 10);
  if (listed.length) lines.push("", "نمونهٔ اضافه‌شده‌ها:", ...listed.map((e) => `• ${e.product}: ${e.name}`));
  return lines.join("\n");
}

async function maybeReport(notify: (text: string) => Promise<void>, now = Date.now()) {
  const state = await readState();
  if (state.lastReportAt && now - Date.parse(state.lastReportAt) < REPORT_MS) return false;
  const text = await autoListingReport(now);
  await notify(text);
  const latest = await readState();
  latest.lastReportAt = new Date(now).toISOString();
  await writeState(latest);
  return true;
}

export async function autoListingStatus() {
  const [settings, state] = await Promise.all([readAutoListingSettings(), readState()]);
  return {
    settings,
    lastRunAt: state.lastRunAt,
    lastReportAt: state.lastReportAt,
    queue: state.queue,
    log: state.log.slice(-100).reverse(),
  };
}

export const approveQueueInput = z
  .object({
    productId: z.string().min(1).max(100),
    label: z.string().trim().min(1).max(100),
    durationDays: z.number().int().min(1).nullable(),
    variant: variantSchema,
  })
  .strict();

/** Administrator lists one queued offer with the terms they chose. */
export async function approveQueued(id: string, input: z.infer<typeof approveQueueInput>) {
  const state = await readState();
  const item = state.queue.find((q) => q.id === id);
  if (!item) throw new AppError(404, "NOT_FOUND", "Queued offer not found");
  const [supplier, ...rest] = item.offer.split(":");
  const externalId = rest.join(":");
  if (!(supplierIds as readonly string[]).includes(supplier))
    throw new AppError(404, "NOT_FOUND", "Queued offer not found");
  const offer = (await catalogs()).get(supplier as (typeof supplierIds)[number])?.offers.find(
    (o) => o.externalId === externalId,
  );
  if (!offer || !stocked(offer)) throw new AppError(409, "OFFER_CHANGED", "The offer is no longer available");
  const mapping = { supplier: offer.supplier, externalId, fingerprint: offer.fingerprint };
  await verifyMappings([mapping], input.variant, input.durationDays);
  const plan = await createPlan(input.productId, {
    label: input.label,
    durationDays: input.durationDays,
    price: SUPPLIER_PLAN_PRICE,
    source: "SUPPLIER",
    isActive: true,
    sortOrder: 500,
    variant: input.variant,
    supplierMappings: [mapping],
  });
  const latest = await readState();
  latest.queue = latest.queue.filter((q) => q.id !== id);
  latest.log.push({ at: new Date().toISOString(), action: "APPROVED", offer: item.offer, name: item.name, planId: plan.id });
  await writeState(latest);
  return { planId: plan.id };
}

/** Administrator rejects a queued offer; it will not be queued again. */
export async function dismissQueued(id: string) {
  const state = await readState();
  const item = state.queue.find((q) => q.id === id);
  if (!item) throw new AppError(404, "NOT_FOUND", "Queued offer not found");
  state.queue = state.queue.filter((q) => q.id !== id);
  state.dismissed.push(item.offer);
  state.log.push({ at: new Date().toISOString(), action: "DISMISSED", offer: item.offer, name: item.name });
  await writeState(state);
  return { dismissed: item.offer };
}

/** Background schedule: one pass every 10 minutes, first pass after catalogs warm up. */
export function startAutoListing(notify: (text: string) => Promise<void>): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    try {
      const summary = await runAutoListing();
      if (summary.ran)
        console.info(
          `[auto-listing] listed=${summary.listed} appended=${summary.appended} reapproved=${summary.reapproved} switched=${summary.switched} queued=${summary.queued} failed=${summary.failed}`,
        );
      await maybeReport(notify);
    } catch (e) {
      console.warn(`[auto-listing] run failed (${code(e)})`);
    }
    if (!stopped) {
      timer = setTimeout(() => void tick(), 10 * 60_000);
      timer.unref();
    }
  };
  timer = setTimeout(() => void tick(), 2 * 60_000);
  timer.unref();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

export const __test = { maybeReport, readState };
