import type { Locale } from "./i18n";
import { planDedupeKey } from "./product-variant";
import type { Availability, PaymentConfig, PlanDetail, ProductSummary } from "./types";

export function availabilityOf(
  item: Pick<ProductSummary, "availability" | "availableStock" | "inStock" | "quoteRequired">,
): Availability {
  if (item.availability) return item.availability;
  // Server-rendered lists can still contain the earlier API shape during rollout.
  if (!item.inStock) return "OUT_OF_STOCK";
  if (item.quoteRequired) return item.availableStock > 0 ? "SUPPLIER_STOCK" : "ON_REQUEST";
  return item.availableStock > 0 ? "LOCAL_STOCK" : "ON_REQUEST";
}

const labels: Record<Availability, Record<Locale, string>> = {
  LOCAL_STOCK: { fa: "موجودی فروشگاه", en: "In store stock" },
  SUPPLIER_STOCK: { fa: "موجود", en: "In stock" },
  ON_REQUEST: { fa: "خرید با استعلام", en: "Available on request" },
  OUT_OF_STOCK: { fa: "ناموجود", en: "Out of stock" },
};

export function availabilityLabel(
  item: Parameters<typeof availabilityOf>[0] & {
    supplierStockUnconfirmed?: boolean;
    onlineCheckoutAvailable?: boolean;
  },
  locale: Locale,
) {
  const availability = availabilityOf(item);
  if (availability === "OUT_OF_STOCK" && item.supplierStockUnconfirmed)
    return locale === "fa" ? "موجودی تأیید نشده" : "Stock unconfirmed";
  if (availability === "SUPPLIER_STOCK" && item.onlineCheckoutAvailable === false)
    return locale === "fa" ? "سفارش با هماهنگی" : "Order via support";
  return labels[availability][locale];
}

const stockRank: Record<Availability, number> = {
  LOCAL_STOCK: 2,
  SUPPLIER_STOCK: 2,
  ON_REQUEST: 1,
  OUT_OF_STOCK: 0,
};

export function isStockedPlan(plan: PlanDetail) {
  return stockRank[availabilityOf(plan)] === 2;
}

const planPrice = (p: PlanDetail) =>
  p.indicativePrice?.amount ?? (p.effectivePrice > 0 ? p.effectivePrice : Number.MAX_SAFE_INTEGER);

export function plansByAvailability(plans: PlanDetail[]) {
  return [...plans].sort((a, b) => {
    const first = availabilityOf(a);
    const second = availabilityOf(b);
    return (
      stockRank[second] - stockRank[first] ||
      Number(b.supplierCheckoutEligible !== false) - Number(a.supplierCheckoutEligible !== false) ||
      (b.sortOrder ?? 0) - (a.sortOrder ?? 0) ||
      Number(second === "LOCAL_STOCK") - Number(first === "LOCAL_STOCK") ||
      planPrice(a) - planPrice(b)
    );
  });
}

/** Keep one best-priced plan per normalized variant key while preserving an explicit selection. */
export function dedupePlans(sorted: PlanDetail[], selectedId?: string | null): PlanDetail[] {
  const rankDiff = (candidate: PlanDetail, current: PlanDetail) =>
    stockRank[availabilityOf(candidate)] - stockRank[availabilityOf(current)] ||
    Number(candidate.supplierCheckoutEligible !== false) -
      Number(current.supplierCheckoutEligible !== false) ||
    planPrice(current) - planPrice(candidate) ||
    (candidate.sortOrder ?? 0) - (current.sortOrder ?? 0);
  const indexByKey = new Map<string, number>();
  const unique: PlanDetail[] = [];
  for (const plan of sorted) {
    const key = planDedupeKey(plan);
    const existingIndex = indexByKey.get(key);
    if (existingIndex === undefined) {
      indexByKey.set(key, unique.length);
      unique.push(plan);
      continue;
    }
    const existing = unique[existingIndex];
    if (plan.id === selectedId) {
      if (rankDiff(plan, existing) >= 0) unique[existingIndex] = plan;
      else unique.push(plan);
      continue;
    }
    if (existing.id !== selectedId && rankDiff(plan, existing) > 0) {
      unique[existingIndex] = plan;
    }
  }
  return unique;
}

export function purchaseKey(p: PlanDetail) {

    if (!p.equivalentOffer || !p.variant || !p.supplierCheckoutEligible || !p.indicativePrice || !isStockedPlan(p)) return p.id;
    return JSON.stringify([p.equivalentOffer,p.label,p.durationDays,p.sellerTerms,
      {...p.variant,plan:undefined},p.supplierEmailRequired,p.indicativePrice.currency]);
}

// Only collapse independently listed offers with matching catalog copy and purchase conditions.
export function purchaseChoices(sorted: PlanDetail[], selectedId?: string | null) {
  const best = new Map<string, PlanDetail>();
  const key = purchaseKey;
  for (const p of sorted) {
    const k=key(p), previous=best.get(k);
    if (!previous || planPrice(p)<planPrice(previous)) best.set(k,p);
  }
  return dedupePlans([...best.values()], selectedId);
}

export type CheckoutMethods = Pick<PaymentConfig, "online" | "digipay" | "paystar" | "cardToCard">;

export function canBuyPlan(plan: PlanDetail, payment: CheckoutMethods | null | undefined) {
  if (plan.quoteRequired || plan.source === "SUPPLIER" || availabilityOf(plan) !== "LOCAL_STOCK")
    return false;
  return Boolean(payment?.online || payment?.digipay || payment?.paystar || payment?.cardToCard);
}
