import { readVariant } from "../suppliers/variant";
import { sourceStates, type IndicativePrice } from "../suppliers/suppliers.service";
// Public catalog read model: categories, product listings (filter/sort/paginate),
// bestselling, product detail (gallery, specs, sale price, rating, related), and
// customer review submission.

import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/httpError";
import type { ListProductsQuery } from "./catalog.schemas";
import { searchProducts } from "./catalog.search";

const LOW_STOCK_THRESHOLD = 5;
const availabilityOrder = ["OUT_OF_STOCK", "ON_REQUEST", "SUPPLIER_STOCK", "LOCAL_STOCK"] as const;
type Availability = (typeof availabilityOrder)[number];

function bestAvailability(states: Availability[]): Availability {
  return availabilityOrder[Math.max(0, ...states.map((state) => availabilityOrder.indexOf(state)))];
}

function planAvailability(
  localStock: number,
  supplier?: { inStock: boolean; availableStock: number },
): Availability {
  if (localStock > 0) return "LOCAL_STOCK";
  if (supplier?.inStock) return supplier.availableStock > 0 ? "SUPPLIER_STOCK" : "ON_REQUEST";
  return "OUT_OF_STOCK";
}

// Editorial recognition order, independent of customer ratings and paid sales.
const familiarProducts = [
  "chatgpt",
  "gemini",
  "canva",
  "capcut",
  "claude",
  "netflix",
  "spotify",
  "youtube-premium",
  "microsoft-365",
  "microsoft-office",
  "adobe-creative-cloud",
  "figma",
  "github-education",
  "cursor",
  "perplexity",
  "grok",
  "copilot",
  "windows",
  "notion",
  "discord",
  "prime-video",
  "apple-music",
  "linkedin",
  "zoom",
  "grammarly",
  "duolingo",
  "coursera",
  "udemy",
  "jetbrains",
  "nord",
  "express",
  "surfshark",
  "proton",
  "kaspersky",
  "avira",
  "icloud",
  "deepseek",
  "qwen",
  "runway",
  "elevenlabs",
  "suno",
  "freepik",
  "picsart",
  "framer",
  "replit",
  "lovable",
  "n8n",
  "railway",
  "resend",
  "linear",
  "tradingview",
];

function familiarFirst(a: { slug: string }, b: { slug: string }) {
  const rank = (slug: string) => {
    const index = familiarProducts.indexOf(slug);
    return index === -1 ? familiarProducts.length : index;
  };
  return rank(a.slug) - rank(b.slug);
}

async function paidSales(productIds: string[]) {
  const rows = await prisma.orderItem.groupBy({
    by: ["productId"],
    where: {
      productId: { in: productIds },
      order: { paymentStatus: "PAID", supplierQaAttempt: { is: null } },
    },
    _sum: { quantity: true },
  });
  return new Map(rows.map((row) => [row.productId, row._sum.quantity ?? 0]));
}

// imageData (Bytes) is deliberately omitted from list/detail reads so we never load
// image blobs for catalog pages; bytes are only selected by the image endpoints.
const omitImageData = { imageData: true } as const;

type ProductWithRelations = Prisma.ProductGetPayload<{
  include: { category: true; plans: true };
  omit: { imageData: true };
}>;
// Listings rank every matching product for price and availability sorts, so the
// candidate read leaves out the long text a card never shows.
const omitListingText = {
  imageData: true,
  description: true,
  shortDescription: true,
  specs: true,
  metaTitle: true,
  metaDescription: true,
} as const;
type ListingProduct = Prisma.ProductGetPayload<{
  include: { category: true; plans: true };
  omit: typeof omitListingText;
}>;

type PlanRow = ProductWithRelations["plans"][number];
type Rating = { average: number; count: number };

// Effective price = sale price when it is set and genuinely lower than the regular price.
function priceView(plan: PlanRow) {
  const price = Number(plan.price);
  const sale = plan.salePrice != null ? Number(plan.salePrice) : null;
  const onSale = sale != null && sale < price;
  const effective = onSale ? (sale as number) : price;
  return {
    price,
    salePrice: onSale ? (sale as number) : null,
    effectivePrice: effective,
    onSale,
    discountPercent: onSale ? Math.round((1 - effective / price) * 100) : 0,
  };
}

function specsOf(value: Prisma.JsonValue | null): Array<{ label: string; value: string }> {
  if (!Array.isArray(value)) return [];
  return value
    .map((row) => {
      const r = row as { label?: unknown; value?: unknown };
      return { label: String(r?.label ?? ""), value: String(r?.value ?? "") };
    })
    .filter((r) => r.label || r.value);
}

type ProductSummary = {
  id: string;
  name: string;
  slug: string;
  image: string | null;
  hasImage: boolean;
  imageVersion: string;
  type: ProductWithRelations["type"];
  category: { id: string; name: string; slug: string };
  priceFrom: number | null;
  indicativePriceFrom: IndicativePrice | null;
  supplierStockUnconfirmed: boolean;
  priceDelivery: "AUTOMATIC" | "MANUAL" | "INQUIRY" | null;
  priceNeedsCard: boolean;
  pricePlanId: string | null;
  priceDurationDays: number | null;
  originalPriceFrom: number | null;
  discountPercent: number;
  currency: string;
  availableStock: number;
  availability: Availability;
  inStock: boolean;
  onlineCheckoutAvailable: boolean;
  quoteRequired: boolean;
  lowStock: boolean;
  isFeatured: boolean;
  ratingAverage: number;
  ratingCount: number;
  createdAt: Date;
  updatedAt: Date;
};

// Compare hundredths of a rial in integer arithmetic (prices are Decimal(12, 2)).
function comparablePrice(amount: number, currency: string) {
  return Math.round(amount * 100) * (currency === "IRT" ? 10 : 1);
}

function toSummary(
  product: ListingProduct,
  stock: Map<string, number> | undefined,
  rating: Rating | undefined,
  supplierStates: Awaited<ReturnType<typeof sourceStates>>,
): ProductSummary {
  let cheapest: (ReturnType<typeof priceView> & { plan: PlanRow; amount: number }) | null = null;
  let availableStock = 0;
  for (const plan of product.plans) {
    const count = stock?.get(plan.id) ?? 0;
    if (plan.source === "SUPPLIER" || count === 0) continue;
    availableStock += count;
    const view = priceView(plan);
    const amount = comparablePrice(view.effectivePrice, plan.currency);
    if (
      !cheapest ||
      amount < cheapest.amount ||
      (amount === cheapest.amount && plan.id < cheapest.plan.id)
    )
      cheapest = { ...view, plan, amount };
  }
  const availability = bestAvailability([
    planAvailability(availableStock),
    ...product.plans.map((p) => planAvailability(0, supplierStates.get(p.id))),
  ]);
  const onlineCheckoutAvailable =
    availableStock > 0 ||
    product.plans.some(
      (plan) =>
        plan.source === "SUPPLIER" &&
        !plan.supplierInquiryOnly &&
        Boolean(
          supplierStates.get(plan.id)?.checkoutEligible &&
            supplierStates.get(plan.id)?.inStock &&
            (supplierStates.get(plan.id)?.availableStock ?? 0) > 0,
        ),
    );
  let indicativePriceFrom: IndicativePrice | null = null;
  // The plan the "from" estimate belongs to, so the card links to that exact plan.
  let indicativePlan: (typeof product.plans)[number] | null = null;
  if (availability === "SUPPLIER_STOCK") {
    for (const plan of product.plans) {
      const estimate = supplierStates.get(plan.id)?.indicativePrice;
      if (
        supplierStates.get(plan.id)?.inStock &&
        (supplierStates.get(plan.id)?.availableStock ?? 0) > 0 &&
        estimate &&
        (!indicativePriceFrom ||
          estimate.amount < indicativePriceFrom.amount ||
          (estimate.amount === indicativePriceFrom.amount &&
            estimate.expiresAt > indicativePriceFrom.expiresAt))
      ) {
        indicativePriceFrom = estimate;
        indicativePlan = plan;
      }
    }
  }
  const pricePlan = cheapest?.plan ?? indicativePlan;
  const priceNeedsCard = /(?<!\bno\s)(?<!\bnot\s)\b(?:needs?\s+card|card\s+(?:needed|required))\b/i.test(pricePlan?.label ?? "");
  const inquiry = pricePlan?.source === "SUPPLIER" &&
    (pricePlan.supplierInquiryOnly || !supplierStates.get(pricePlan.id)?.checkoutEligible);
  // Legacy plans can specify delivery without the rest of the variant schema.
  const variant = pricePlan?.variant;
  const mode = variant && typeof variant === "object" && "delivery" in variant ? variant.delivery : null;
  const delivery = mode === "MANUAL" || mode === "AUTOMATIC" ? mode : null;
  return {
    id: product.id,
    name: product.name,
    slug: product.slug,
    image: product.image,
    hasImage: product.imageMimeType != null,
    imageVersion: String(product.updatedAt.getTime()),
    type: product.type,
    category: {
      id: product.category.id,
      name: product.category.name,
      slug: product.category.slug,
    },
    priceFrom: cheapest ? cheapest.effectivePrice : null,
    indicativePriceFrom,
    supplierStockUnconfirmed:
      availability === "OUT_OF_STOCK" &&
      product.plans.some((plan) => supplierStates.get(plan.id)?.stockUnconfirmed),
    priceDelivery: inquiry || availability === "ON_REQUEST" ? "INQUIRY"
      : !pricePlan ? null : delivery ?? (pricePlan.source === "INTERNAL" ? "AUTOMATIC" : null),
    priceNeedsCard,
    pricePlanId: pricePlan?.id ?? null,
    priceDurationDays: pricePlan?.source === "SUPPLIER" ? supplierStates.get(pricePlan.id)?.terms?.duration?.days ?? null : pricePlan?.durationDays ?? null,
    originalPriceFrom: cheapest?.onSale ? cheapest.price : null,
    discountPercent: cheapest?.discountPercent ?? 0,
    currency: cheapest?.plan.currency ?? "IRR",
    availableStock,
    availability,
    inStock: availability !== "OUT_OF_STOCK",
    onlineCheckoutAvailable,
    lowStock: availableStock > 0 && availableStock <= LOW_STOCK_THRESHOLD,
    quoteRequired: availability === "SUPPLIER_STOCK" || availability === "ON_REQUEST",
    isFeatured: product.isFeatured,
    ratingAverage: rating ? Math.round(rating.average * 10) / 10 : 0,
    ratingCount: rating?.count ?? 0,
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
  };
}

async function availableCountByProduct(productIds: string[]) {
  const counts = new Map<string, Map<string, number>>();
  if (productIds.length === 0) return counts;
  const rows = await prisma.inventoryItem.groupBy({
    by: ["productId", "planId"],
    where: {
      status: "AVAILABLE",
      productId: { in: productIds },
      plan: { isActive: true, source: { not: "SUPPLIER" } },
    },
    _count: { _all: true },
  });
  for (const row of rows) {
    if (!row.planId) continue;
    const plans = counts.get(row.productId) ?? new Map<string, number>();
    plans.set(row.planId, row._count._all);
    counts.set(row.productId, plans);
  }
  return counts;
}

async function ratingByProduct(productIds: string[]): Promise<Map<string, Rating>> {
  if (productIds.length === 0) return new Map();
  const rows = await prisma.review.groupBy({
    by: ["productId"],
    where: { status: "APPROVED", productId: { in: productIds } },
    _avg: { rating: true },
    _count: { _all: true },
  });
  return new Map(
    rows.map((r) => [r.productId, { average: r._avg.rating ?? 0, count: r._count._all }]),
  );
}

const categoriesCache = new Map<string, { expiresAt: number; value: unknown }>();
const categoriesInFlight = new Map<string, Promise<unknown>>();
const bestsellingCache = new Map<string, { expiresAt: number; value: unknown }>();
const bestsellingInFlight = new Map<string, Promise<unknown>>();
const listProductsCache = new Map<string, { expiresAt: number; value: unknown }>();
const listProductsInFlight = new Map<string, Promise<unknown>>();
const productDetailCache = new Map<string, { expiresAt: number; value: unknown }>();
const productDetailInFlight = new Map<string, Promise<unknown>>();
const compareCache = new Map<string, { expiresAt: number; value: unknown }>();
const compareInFlight = new Map<string, Promise<unknown>>();

function cachedRead<T>(
  store: Map<string, { expiresAt: number; value: unknown }>,
  inFlight: Map<string, Promise<unknown>>,
  key: string,
  ttlMs: number,
  loader: () => Promise<T>,
): Promise<T> {
  const cacheEnabled =
    process.env.CATALOG_CACHE === "on" ||
    (process.env.NODE_ENV === "production" && process.env.CATALOG_CACHE !== "off");
  if (!cacheEnabled) return loader();
  const hit = store.get(key);
  if (hit && hit.expiresAt > Date.now()) return Promise.resolve(hit.value as T);
  const existing = inFlight.get(key);
  if (existing) return existing as Promise<T>;
  const promise = loader()
    .then((value) => {
      if (inFlight.get(key) === promise) {
        if (store.size >= 100) store.clear();
        store.set(key, { expiresAt: Date.now() + ttlMs, value });
      }
      return value;
    })
    .finally(() => {
      if (inFlight.get(key) === promise) inFlight.delete(key);
    });
  inFlight.set(key, promise);
  return promise;
}

export function listCategories() {
  return cachedRead(categoriesCache, categoriesInFlight, "categories", 60_000, async () => {
    const categories = await prisma.category.findMany({
      where: { slug: { not: "internal-supplier-qa" } },
      orderBy: { name: "asc" },
    });
    const counts = await prisma.product.groupBy({
      by: ["categoryId"],
      where: { isActive: true },
      _count: { _all: true },
    });
    const countMap = new Map(counts.map((c) => [c.categoryId, c._count._all]));
    return categories.map((category) => ({
      id: category.id,
      name: category.name,
      slug: category.slug,
      productCount: countMap.get(category.id) ?? 0,
    }));
  });
}

export function listProducts(query: ListProductsQuery) {
  const key = JSON.stringify(query);
  return cachedRead(listProductsCache, listProductsInFlight, key, 15_000, () =>
    computeListProducts(query),
  );
}

async function computeListProducts(query: ListProductsQuery) {
  const where: Prisma.ProductWhereInput = { isActive: true };
  if (query.category) where.category = { slug: query.category };
  if (query.featured) where.isFeatured = true;
  const planFilters: Prisma.ProductPlanWhereInput[] = [];
  if (query.access) planFilters.push({ variant: { path: ["access"], equals: query.access } });
  if (query.delivery === "MANUAL")
    planFilters.push({ variant: { path: ["delivery"], equals: "MANUAL" } });
  if (query.delivery === "AUTOMATIC")
    // Plans without variant metadata are local stock, which is delivered automatically.
    planFilters.push({
      OR: [
        { variant: { path: ["delivery"], equals: "AUTOMATIC" } },
        { variant: { equals: Prisma.AnyNull }, source: "INTERNAL" },
      ],
    });
  if (query.duration === "30") planFilters.push({ durationDays: { gte: 25, lte: 35 } });
  if (query.duration === "90") planFilters.push({ durationDays: { gte: 80, lte: 100 } });
  if (query.duration === "365") planFilters.push({ durationDays: { gte: 350, lte: 370 } });
  const matchingPlans = { isActive: true, AND: planFilters } satisfies Prisma.ProductPlanWhereInput;
  if (planFilters.length) where.plans = { some: matchingPlans };
  const rankSets =
    query.inStock || query.sort === "recommended"
      ? await purchasableRankSets(where, matchingPlans)
      : null;
  if (query.inStock && rankSets) where.id = { in: [...rankSets.inStockIds] };
  const filtered = Boolean(planFilters.length || query.inStock);

  // For these orders, stock and ratings are display data rather than sort inputs.
  // Rank lightweight candidates and load the richer data only for the visible page.
  const orderBy = [
    { sortOrder: "desc" },
    { createdAt: "desc" },
    { id: "asc" },
  ] satisfies Prisma.ProductOrderByWithRelationInput[];
  const start = (query.page - 1) * query.pageSize;
  const searchMatches = query.q ? await searchProducts(query.q, query) : null;
  const rankedSort = ["recommended", "newest", "popular", "bestselling"].includes(query.sort);
  const allowed =
    filtered && searchMatches
      ? new Set(
          (await prisma.product.findMany({ where, select: { id: true } })).map((row) => row.id),
        )
      : null;
  const ranked = rankedSort
    ? (searchMatches?.filter((item) => !allowed || allowed.has(item.id)) ??
      (await prisma.product.findMany({
        where,
        orderBy,
        select: { id: true, slug: true, createdAt: true, sortOrder: true },
      })))
    : null;
  if (ranked) {
    if (query.sort === "popular") {
      const ratings = await ratingByProduct(ranked.map((item) => item.id));
      ranked.sort((a, b) => {
        const left = ratings.get(a.id);
        const right = ratings.get(b.id);
        return (
          Number((right?.count ?? 0) > 0) - Number((left?.count ?? 0) > 0) ||
          Math.round((right?.average ?? 0) * 10) - Math.round((left?.average ?? 0) * 10) ||
          (right?.count ?? 0) - (left?.count ?? 0) ||
          familiarFirst(a, b)
        );
      });
    } else if (query.sort === "bestselling") {
      const sales = await paidSales(ranked.map((item) => item.id));
      ranked.sort((a, b) => (sales.get(b.id) ?? 0) - (sales.get(a.id) ?? 0) || familiarFirst(a, b));
    } else {
      const onlineSet =
        query.sort === "recommended" && rankSets ? new Set(rankSets.onlineIds) : null;
      const inStockSet =
        query.sort === "recommended" && rankSets ? new Set(rankSets.inStockIds) : null;
      const rankOf = (id: string) =>
        onlineSet?.has(id) ? 2 : inStockSet?.has(id) ? 1 : 0;
      const exactOf = (item: { id: string; exactMatch?: number }) => item.exactMatch ?? 0;
      ranked.sort(
        (a, b) =>
          (query.q ? exactOf(b) - exactOf(a) : 0) ||
          (onlineSet ? rankOf(b.id) - rankOf(a.id) : 0) ||
          (query.sort === "recommended"
            ? Math.max(0, b.sortOrder) - Math.max(0, a.sortOrder) || familiarFirst(a, b)
            : 0) ||
          b.createdAt.getTime() - a.createdAt.getTime() ||
          a.id.localeCompare(b.id),
      );
    }
  }
  const pageIds =
    ranked && !query.maxPrice && !query.delivery ? ranked.slice(start, start + query.pageSize).map((item) => item.id) : null;
  const matchingIds = pageIds ?? (ranked ?? searchMatches)?.map((item) => item.id);
  const products = await prisma.product.findMany({
    // AND keeps filter id sets (in stock only) intact when search narrows the page.
    where: matchingIds ? { AND: [where, { id: { in: matchingIds } }] } : where,
    include: { category: true, plans: { where: matchingPlans } },
    omit: omitListingText,
    orderBy,
  });

  const ids = products.map((p) => p.id);
  const [sourceStatus, availMap] = await Promise.all([
    sourceStates(
      products.flatMap((p) => p.plans),
      true,
    ),
    availableCountByProduct(ids),
  ]);
  const displayedPrice = (product: ProductSummary) => {
    if (product.priceFrom !== null) return comparablePrice(product.priceFrom, product.currency);
    const estimate = product.indicativePriceFrom;
    return estimate ? comparablePrice(estimate.amount, estimate.currency) : null;
  };
  let summaries = products.map((product) =>
    toSummary(product, availMap.get(product.id), undefined, sourceStatus),
  );
  if (query.delivery) summaries = summaries.filter(item => item.priceDelivery === query.delivery || item.availability === "OUT_OF_STOCK");
  if (query.maxPrice !== undefined) {
    const cap = comparablePrice(query.maxPrice, "IRR");
    summaries = summaries.filter((product) => {
      const price = displayedPrice(product);
      return price !== null && price <= cap;
    });
  }

  if (query.sort === "price_asc" || query.sort === "price_desc") {
    const direction = query.sort === "price_asc" ? 1 : -1;
    summaries.sort((a, b) => {
      const left = displayedPrice(a);
      const right = displayedPrice(b);
      if (left === null || right === null)
        return Number(left === null) - Number(right === null) || a.id.localeCompare(b.id);
      return direction * (left - right) || a.id.localeCompare(b.id);
    });
  } else if (query.sort === "available") {
    summaries.sort(
      (a, b) =>
        availabilityOrder.indexOf(b.availability) - availabilityOrder.indexOf(a.availability) ||
        familiarFirst(a, b),
    );
  } else if (ranked && !pageIds) {
    const rankIndex = new Map(ranked.map((item, i) => [item.id, i]));
    summaries.sort((a, b) => (rankIndex.get(a.id) ?? 0) - (rankIndex.get(b.id) ?? 0));
  }

  const total = pageIds && ranked ? ranked.length : summaries.length;
  const totalPages = Math.max(1, Math.ceil(total / query.pageSize));
  const byId = pageIds ? new Map(summaries.map((item) => [item.id, item])) : null;
  const pageItems =
    pageIds && byId
      ? pageIds.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []))
      : summaries.slice(start, start + query.pageSize);
  // Ratings are display data on these sorts; read them for the visible page only.
  const ratingMap = await ratingByProduct(pageItems.map((item) => item.id));
  const items = pageItems.map((item) => {
    const rating = ratingMap.get(item.id);
    return {
      ...item,
      ratingAverage: rating ? Math.round(rating.average * 10) / 10 : 0,
      ratingCount: rating?.count ?? 0,
    };
  });

  return {
    items,
    pagination: { page: query.page, pageSize: query.pageSize, total, totalPages },
  };
}

type PurchasableRankSets = {
  inStockIds: readonly string[];
  onlineIds: readonly string[];
};
const PURCHASABLE_CACHE_TTL_MS = 5_000;
const purchasableCache = new Map<string, { expiresAt: number; sets: PurchasableRankSets }>();
const purchasableInFlight = new Map<string, Promise<PurchasableRankSets>>();

// Ids of active products with at least one purchasable plan, plus the subset
// supporting online checkout directly on the storefront.
async function computePurchasableRankSets(
  where: Prisma.ProductWhereInput,
  matchingPlans: Prisma.ProductPlanWhereInput,
): Promise<PurchasableRankSets> {
  const products = await prisma.product.findMany({
    where,
    select: {
      id: true,
      plans: {
        where: matchingPlans,
        select: {
          id: true,
          source: true,
          variant: true,
          supplierMappings: true,
          durationDays: true,
          supplierInquiryOnly: true,
        },
      },
    },
  });
  if (!products.length) return { inStockIds: [], onlineIds: [] };
  const [sourceStatus, availMap] = await Promise.all([
    sourceStates(
      products.flatMap((p) => p.plans),
      false,
    ),
    availableCountByProduct(products.map((p) => p.id)),
  ]);
  const inStockIds: string[] = [];
  const onlineIds: string[] = [];
  for (const product of products) {
    const local = availMap.get(product.id);
    let hasStock = false;
    let hasOnline = false;
    for (const plan of product.plans) {
      if (plan.source !== "SUPPLIER") {
        if ((local?.get(plan.id) ?? 0) > 0) {
          hasStock = true;
          hasOnline = true;
        }
        continue;
      }
      const s = sourceStatus.get(plan.id);
      // Inquiry-only plans cannot be bought now, so they never count as "in stock".
      if (s?.inStock && !plan.supplierInquiryOnly) {
        hasStock = true;
        if (s.checkoutEligible && s.availableStock > 0) {
          hasOnline = true;
        }
      }
    }
    if (hasStock) inStockIds.push(product.id);
    if (hasOnline) onlineIds.push(product.id);
  }
  return { inStockIds, onlineIds };
}

// shortcut: 5s in-memory TTL for stock-order ranking; upgrade to invalidation on inventory/catalog mutations if multi-instance API is added.
async function purchasableRankSets(
  where: Prisma.ProductWhereInput,
  matchingPlans: Prisma.ProductPlanWhereInput,
): Promise<PurchasableRankSets> {
  if (process.env.NODE_ENV !== "production") {
    return computePurchasableRankSets(where, matchingPlans);
  }
  const key = JSON.stringify([where, matchingPlans]);
  const hit = purchasableCache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.sets;
  const inflight = purchasableInFlight.get(key);
  if (inflight) return inflight;
  const promise = computePurchasableRankSets(where, matchingPlans)
    .then((sets) => {
      const frozen: PurchasableRankSets = {
        inStockIds: Object.freeze([...sets.inStockIds]),
        onlineIds: Object.freeze([...sets.onlineIds]),
      };
      if (purchasableInFlight.get(key) === promise) {
        if (purchasableCache.size >= 50) purchasableCache.clear();
        purchasableCache.set(key, { expiresAt: Date.now() + PURCHASABLE_CACHE_TTL_MS, sets: frozen });
      }
      return frozen;
    })
    .finally(() => {
      if (purchasableInFlight.get(key) === promise) purchasableInFlight.delete(key);
    });
  purchasableInFlight.set(key, promise);
  return promise;
}

export function getBestselling(limit: number) {
  return cachedRead(bestsellingCache, bestsellingInFlight, String(limit), 60_000, () =>
    computeBestselling(limit),
  );
}

async function computeBestselling(limit: number) {
  const products = await prisma.product.findMany({
    where: { isActive: true },
    include: { category: true, plans: { where: { isActive: true } } },
    omit: omitImageData,
  });
  const ids = products.map((p) => p.id);
  const sourceStatus = await sourceStates(
    products.flatMap((p) => p.plans),
    true,
  );

  const [availMap, ratingMap, soldRows] = await Promise.all([
    availableCountByProduct(ids),
    ratingByProduct(ids),
    paidSales(ids),
  ]);
  const soldMap = soldRows;

  return products
    .map((product) => ({
      summary: toSummary(
        product,
        availMap.get(product.id),
        ratingMap.get(product.id),
        sourceStatus,
      ),
      sold: soldMap.get(product.id) ?? 0,
    }))
    .sort(
      (a, b) =>
        b.sold - a.sold ||
        familiarFirst(a.summary, b.summary) ||
        a.summary.id.localeCompare(b.summary.id),
    )
    .slice(0, limit)
    .map((ranked) => ({ ...ranked.summary, soldCount: ranked.sold }));
}

export async function getPublicCartPlans(planIds: string[]) {
  const plans = await prisma.productPlan.findMany({
    where: { id: { in: planIds }, isActive: true, product: { isActive: true } },
    include: {
      product: { select: { id: true, name: true, slug: true, image: true, imageMimeType: true } },
    },
  });
  const [stock, suppliers] = await Promise.all([
    availableCountByProduct([...new Set(plans.map((plan) => plan.productId))]),
    sourceStates(plans, true),
  ]);
  return plans.map((plan) => {
    const supplier = suppliers.get(plan.id);
    const localStock =
      plan.source === "SUPPLIER" ? 0 : (stock.get(plan.productId)?.get(plan.id) ?? 0);
    return {
      planId: plan.id,
      productId: plan.product.id,
      product: plan.product.name,
      slug: plan.product.slug,
      image: plan.product.image,
      hasImage: Boolean(plan.product.imageMimeType),
      label: plan.label,
      variant: readVariant(plan.variant),
      durationDays: plan.durationDays,
      sellerTerms: supplier?.terms,
      availability: planAvailability(localStock, supplier),
      currency: plan.currency,
      amount: localStock > 0 ? priceView(plan).effectivePrice : null,
      indicativePrice: supplier?.indicativePrice ?? null,
    };
  });
}

import { activationCopy } from "../suppliers/seller-terms";

function serializePlans(
  product: { slug: string; plans: PlanRow[] },
  planAvail: Map<string, number> | undefined,
  external: Awaited<ReturnType<typeof sourceStates>>,
) {
  const plans = product.plans.map((plan) => {
    const source = external.get(plan.id);
    const localStock = plan.source === "SUPPLIER" ? 0 : (planAvail?.get(plan.id) ?? 0);
    const availableStock = source?.availableStock ?? localStock;
    const availability = planAvailability(localStock, source);
    const view = priceView(plan);
    return {
      id: plan.id,
      label: plan.label,
      sellerTerms: source?.terms,
      equivalentOffer: source?.equivalentOffer,
      durationDays: source?.terms ? source.terms.duration?.days ?? null : plan.durationDays,
      sortOrder: plan.sortOrder,
      activationTerms: activationCopy(plan.activationTerms, source?.terms),
      variant: readVariant(plan.variant),
      source: plan.source,
      quoteRequired: plan.source === "SUPPLIER",
      supplierInquiryOnly: plan.supplierInquiryOnly,
      supplierCheckoutEligible:
        plan.source === "SUPPLIER" ? (source?.checkoutEligible ?? false) : true,
      supplierEmailRequired:
        plan.source === "SUPPLIER" ? (source?.emailRequired ?? false) : false,
      indicativePrice: source?.indicativePrice ?? null,
      supplierStockUnconfirmed: source?.stockUnconfirmed ?? false,
      price: plan.source === "SUPPLIER" ? 0 : view.price,
      salePrice: plan.source === "SUPPLIER" ? null : view.salePrice,
      effectivePrice: plan.source === "SUPPLIER" ? 0 : view.effectivePrice,
      onSale: plan.source === "SUPPLIER" ? false : view.onSale,
      discountPercent: plan.source === "SUPPLIER" ? 0 : view.discountPercent,
      currency: plan.currency,
      availableStock,
      availability,
      inStock: availability !== "OUT_OF_STOCK",
    };
  });
  if (product.slug === "chatgpt") {
    const isBuyable = (plan: (typeof plans)[number]) =>
      plan.inStock && plan.availability !== "ON_REQUEST" && plan.supplierCheckoutEligible !== false;
    const planPrice = (plan: (typeof plans)[number]) =>
      plan.indicativePrice?.amount ??
      (plan.effectivePrice > 0 ? plan.effectivePrice : Number.MAX_SAFE_INTEGER);
    const preferred = plans
      .filter(
        (plan) =>
          plan.durationDays === 30 &&
          plan.variant?.plan === "ChatGPT Plus" &&
          plan.variant.access === "PERSONAL" &&
          plan.variant.fulfillment === "ACCOUNT" &&
          plan.variant.warranty.kind === "WARRANTED" &&
          plan.variant.warranty.days === 30 &&
          plan.variant.warranty.coverage === "FULL",
      )
      .sort(
        (a, b) => Number(isBuyable(b)) - Number(isBuyable(a)) || planPrice(a) - planPrice(b),
      )[0];
    if (preferred)
      plans.sort((a, b) => Number(b.id === preferred.id) - Number(a.id === preferred.id));
  }
  return plans;
}

export function getCompareProducts(slugs: string[]) {
  return cachedRead(compareCache, compareInFlight, slugs.join(","), 15_000, () =>
    computeCompareProducts(slugs),
  );
}

async function computeCompareProducts(slugs: string[]) {
  const rows = await prisma.product.findMany({
    where: { slug: { in: slugs }, isActive: true },
    select: {
      id: true,
      name: true,
      slug: true,
      plans: { where: { isActive: true }, orderBy: [{ price: "asc" }, { id: "asc" }] },
    },
  });
  const ids = rows.map((p) => p.id);
  const [counts, external] = await Promise.all([
    availableCountByProduct(ids),
    sourceStates(
      rows.flatMap((p) => p.plans),
      true,
    ),
  ]);
  const bySlug = new Map(rows.map((p) => [p.slug, p]));
  return slugs.flatMap((slug) => {
    const product = bySlug.get(slug);
    if (!product) return [];
    return [
      {
        id: product.id,
        name: product.name,
        slug: product.slug,
        plans: serializePlans(product, counts.get(product.id), external),
      },
    ];
  });
}

export async function getProductPrices(slug: string) {
  const product = await prisma.product.findFirst({
    where: { slug, isActive: true },
    include: {
      category: true,
      plans: { where: { isActive: true }, orderBy: [{ price: "asc" }, { id: "asc" }] },
    },
    omit: omitImageData,
  });
  if (!product) {
    throw new AppError(404, "NOT_FOUND", "Product not found");
  }
  const [counts, external] = await Promise.all([
    availableCountByProduct([product.id]),
    sourceStates(product.plans, true),
  ]);
  const planAvail = counts.get(product.id);
  const plans = serializePlans(product, planAvail, external);
  const summary = toSummary(product, planAvail, undefined, external);
  return {
    slug: summary.slug,
    availability: summary.availability,
    availableStock: summary.availableStock,
    inStock: summary.inStock,
    onlineCheckoutAvailable: summary.onlineCheckoutAvailable,
    priceFrom: summary.priceFrom,
    indicativePriceFrom: summary.indicativePriceFrom,
    supplierStockUnconfirmed: summary.supplierStockUnconfirmed,
    plans: plans.map(
      ({
        id,
        price,
        salePrice,
        effectivePrice,
        onSale,
        discountPercent,
        currency,
        availableStock,
        availability,
        inStock,
        indicativePrice,
        supplierStockUnconfirmed,
        supplierCheckoutEligible,
        supplierEmailRequired,
        sellerTerms,
        equivalentOffer,
      }) => ({
        id,
        price,
        salePrice,
        effectivePrice,
        onSale,
        discountPercent,
        currency,
        availableStock,
        availability,
        inStock,
        indicativePrice,
        supplierStockUnconfirmed,
        supplierCheckoutEligible,
        supplierEmailRequired,
        sellerTerms,
        equivalentOffer,
      }),
    ),
  };
}

export function getProductBySlug(slug: string) {
  return cachedRead(productDetailCache, productDetailInFlight, slug, 15_000, () =>
    computeProductBySlug(slug),
  );
}

async function computeProductBySlug(slug: string) {
  const product = await prisma.product.findFirst({
    where: { slug, isActive: true },
    include: {
      category: true,
      plans: { where: { isActive: true }, orderBy: [{ price: "asc" }, { id: "asc" }] },
      images: { orderBy: { sortOrder: "asc" }, select: { id: true } },
    },
    omit: omitImageData,
  });
  if (!product) {
    throw new AppError(404, "NOT_FOUND", "Product not found");
  }

  const [counts, external] = await Promise.all([
    availableCountByProduct([product.id]),
    sourceStates(product.plans, true),
  ]);
  const planAvail = counts.get(product.id);
  const plans = serializePlans(product, planAvail, external);

  // Approved reviews + rating, and related products from the same category.
  const buyableIrr = plans
    .filter((p) => p.availability !== "OUT_OF_STOCK")
    .map(
      (p) =>
        p.indicativePrice?.amount ??
        (p.effectivePrice > 0
          ? p.currency === "IRT"
            ? p.effectivePrice * 10
            : p.effectivePrice
          : null),
    )
    .filter((v): v is number => v !== null && v > 0);
  const currentPriceIrr = buyableIrr.length ? Math.min(...buyableIrr) : null;
  const [reviews, ratingAgg, related] = await Promise.all([
    prisma.review.findMany({
      where: { productId: product.id, status: "APPROVED" },
      orderBy: { createdAt: "desc" },
      take: 20,
      include: { user: { select: { name: true } } },
    }),
    prisma.review.aggregate({
      where: { productId: product.id, status: "APPROVED" },
      _avg: { rating: true },
      _count: { _all: true },
    }),
    getRelated(product.id, product.categoryId, 4, currentPriceIrr),
  ]);

  const rating = { average: ratingAgg._avg.rating ?? 0, count: ratingAgg._count._all };
  const summary = toSummary(product, planAvail, rating, external);
  return {
    ...summary,
    shortDescription: product.shortDescription,
    description: product.description,
    metaTitle: product.metaTitle,
    metaDescription: product.metaDescription,
    specs: specsOf(product.specs),
    galleryImageIds: product.images.map((img) => img.id),
    plans,
    rating: {
      average: summary.ratingAverage,
      count: summary.ratingCount,
    },
    reviews: reviews.map((r) => ({
      id: r.id,
      rating: r.rating,
      comment: r.comment,
      userName: r.user.name,
      createdAt: r.createdAt,
    })),
    related,
  };
}

type RelatedCandidate = Pick<
  ProductSummary,
  "id" | "category" | "availability" | "priceFrom" | "currency" | "indicativePriceFrom" | "onlineCheckoutAvailable"
>;

function summaryPriceIrr(p: RelatedCandidate): number | null {
  if (p.indicativePriceFrom?.amount && p.indicativePriceFrom.amount > 0) {
    return p.indicativePriceFrom.amount;
  }
  if (p.priceFrom !== null && p.priceFrom > 0) {
    return p.currency === "IRT" ? p.priceFrom * 10 : p.priceFrom;
  }
  return null;
}

export function selectRelatedByPrice<T extends RelatedCandidate>(
  candidates: T[],
  currentPriceIrr: number | null,
  categoryId: string,
  limit: number,
): T[] {
  const hasRef = currentPriceIrr != null && currentPriceIrr > 0;
  const inBand = (p: T) => {
    if (!hasRef) return false;
    const price = summaryPriceIrr(p);
    return price !== null && price >= currentPriceIrr * 0.3 && price <= currentPriceIrr * 3;
  };
  const ratioDistance = (a: T, b: T) => {
    if (!hasRef) return 0;
    const pa = summaryPriceIrr(a);
    const pb = summaryPriceIrr(b);
    if (pa === null || pb === null) return Number(pa === null) - Number(pb === null);
    return Math.abs(Math.log(pa / currentPriceIrr)) - Math.abs(Math.log(pb / currentPriceIrr));
  };
  return [...candidates]
    .sort(
      (a, b) =>
        Number(inBand(b)) - Number(inBand(a)) ||
        Number(b.category.id === categoryId && Boolean(b.onlineCheckoutAvailable)) -
          Number(a.category.id === categoryId && Boolean(a.onlineCheckoutAvailable)) ||
        Number(Boolean(b.onlineCheckoutAvailable)) - Number(Boolean(a.onlineCheckoutAvailable)) ||
        Number(b.category.id === categoryId) - Number(a.category.id === categoryId) ||
        availabilityOrder.indexOf(b.availability) - availabilityOrder.indexOf(a.availability) ||
        ratioDistance(a, b),
    )
    .slice(0, limit);
}

async function getRelated(
  productId: string,
  categoryId: string,
  limit: number,
  currentPriceIrr: number | null = null,
) {
  const sameCategory = await prisma.product.findMany({
    where: { isActive: true, categoryId, id: { not: productId } },
    include: { category: true, plans: { where: { isActive: true } } },
    omit: omitImageData,
    orderBy: [{ sortOrder: "desc" }, { createdAt: "desc" }],
  });
  const crossCategory =
    currentPriceIrr != null && currentPriceIrr > 0
      ? await prisma.product.findMany({
          where: { isActive: true, categoryId: { not: categoryId }, id: { not: productId } },
          include: { category: true, plans: { where: { isActive: true } } },
          omit: omitImageData,
          orderBy: [{ sortOrder: "desc" }, { createdAt: "desc" }],
          take: 24,
        })
      : [];
  const selected = [
    ...sameCategory.sort(familiarFirst),
    ...crossCategory.sort(familiarFirst),
  ];
  const ids = selected.map((p) => p.id);
  const [sourceStatus, availMap, ratingMap] = await Promise.all([
    sourceStates(
      selected.flatMap((p) => p.plans),
      true,
    ),
    availableCountByProduct(ids),
    ratingByProduct(ids),
  ]);
  const summaries = selected.map((p) =>
    toSummary(p, availMap.get(p.id), ratingMap.get(p.id), sourceStatus),
  );
  return selectRelatedByPrice(summaries, currentPriceIrr, categoryId, limit);
}

// Public: raw bytes of a product's primary image (the only query that selects imageData).
export function invalidateCatalogCache() {
  categoriesCache.clear();
  bestsellingCache.clear();
  listProductsCache.clear();
  productDetailCache.clear();
  compareCache.clear();
  purchasableCache.clear();
  categoriesInFlight.clear();
  bestsellingInFlight.clear();
  listProductsInFlight.clear();
  productDetailInFlight.clear();
  compareInFlight.clear();
  purchasableInFlight.clear();
}

export async function getProductImage(id: string) {
  const product = await prisma.product.findUnique({
    where: { id },
    select: { imageData: true, imageMimeType: true },
  });
  if (!product?.imageData || !product.imageMimeType) {
    throw new AppError(404, "NOT_FOUND", "Image not found");
  }
  return { data: Buffer.from(product.imageData), mimeType: product.imageMimeType };
}

// Public: raw bytes of a single gallery image.
export async function getGalleryImage(imageId: string) {
  const image = await prisma.productImage.findUnique({
    where: { id: imageId },
    select: { imageData: true, mimeType: true },
  });
  if (!image) throw new AppError(404, "NOT_FOUND", "Image not found");
  return { data: Buffer.from(image.imageData), mimeType: image.mimeType };
}

// Authenticated buyer: submit/update a star rating + review (held for admin approval).
export async function submitReview(
  userId: string,
  productId: string,
  rating: number,
  comment?: string,
) {
  const product = await prisma.product.findUnique({
    where: { id: productId, isActive: true },
    select: { id: true },
  });
  if (!product) throw new AppError(404, "NOT_FOUND", "Product not found");

  const purchase = await prisma.orderItem.findFirst({
    where: { productId, order: { userId, paymentStatus: "PAID" } },
    select: { id: true },
  });
  if (!purchase) {
    throw new AppError(403, "REVIEW_REQUIRES_PURCHASE", "Only buyers can review this product");
  }

  await prisma.review.upsert({
    where: { productId_userId: { productId, userId } },
    create: { productId, userId, rating, comment: comment?.trim() || null, status: "PENDING" },
    // Re-submitting resets to PENDING for re-moderation.
    update: { rating, comment: comment?.trim() || null, status: "PENDING" },
  });
  return { ok: true, status: "PENDING" as const };
}
