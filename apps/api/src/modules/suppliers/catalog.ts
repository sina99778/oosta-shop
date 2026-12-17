import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { AppError } from "../../utils/httpError";
import { supplierIds } from "./variant";

export type SupplierId = (typeof supplierIds)[number];
export const supplierEndpoints: Record<
  SupplierId,
  { url: string; header: string; env: string; label: string }
> = {
  toolsmarket: {
    url: "https://toolsmarket.online/api/v1/products",
    header: "X-API-Key",
    env: "TOOLSMARKET_API_KEY",
    label: "ToolsMarket",
  },
  aitoolify: {
    url: "https://bot.aitoolifystudio.io/api/reseller/v1/products",
    header: "X-API-Key",
    env: "AITOOLIFY_API_KEY",
    label: "AItoolify",
  },
  canboso: {
    url: "https://canboso.com/api/v2/telegram-buyer/products",
    header: "x-buyer-key",
    env: "CANBOSO_API_KEY",
    label: "shop_cron191_en_bot",
  },
  canboso2: {
    url: "https://canboso.com/api/v2/telegram-buyer/products",
    header: "x-buyer-key",
    env: "CANBOSO2_API_KEY",
    label: "PremiKeyBot",
  },
  ventebot: {
    url: "https://batman.sarl/api/reseller/products",
    header: "X-Reseller-Key",
    env: "VENTEBOT_API_KEY",
    label: "VenteBot",
  },
  getdigitaltools: {
    url: "https://shop-bot-production-07f9.up.railway.app/api/products",
    header: "x-api-key",
    env: "GETDIGITALTOOLS_API_KEY",
    label: "GetDigitalTools",
  },
};
export const offerSchema = z
  .object({
    supplier: z.enum(supplierIds),
    externalId: z.string().min(1).max(100),
    name: z.string().min(1).max(300),
    description: z.string().max(4000),
    cost: z.string().regex(/^\d+(\.\d{1,6})?$/),
    currency: z.enum(["USD", "USDT"]),
    stock: z.number().int().min(0).max(10000000).nullable(),
    onRequest: z.boolean(),
    delivery: z.enum(["AUTOMATIC", "MANUAL", "UNVERIFIED"]),
    requiresCustomerEmail: z.boolean().optional(),
    warranty: z.object({
      kind: z.enum(["NONE", "WARRANTED"]),
      days: z.number().int().min(0).max(3650),
    }),
    flags: z.array(z.string()).max(10),
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    // Identity without the free-text description. Used only to classify drift for review;
    // purchases and stock still require the full fingerprint.
    coreFingerprint: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    relistKey: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  })
  .strict();
export type Offer = z.infer<typeof offerSchema>;
export function isReviewedPremiKeyBestSeller(offer: Offer) {
  return (
    offer.supplier === "canboso2" &&
    offer.externalId === "6a66defc3619f83cd25cc17d" &&
    offer.fingerprint === "5ae771c066854b1015cde6a65eac8ef86e45232e948824d76829e288a0715aaf"
  );
}
export function isReviewedPremiKeyPlus(offer: Offer) {
  return (
    isReviewedPremiKeyBestSeller(offer) ||
    (offer.supplier === "canboso2" &&
      ((offer.externalId === "6a7347f6b1446d1a93c12cdf" &&
        offer.fingerprint === "4aa7403e67eac18477ea506ddbfd8210138c4c2b82caf7ff45ae323e4c29b3c2") ||
        (offer.externalId === "6b15545cbd48cd54f6cc6ec3" &&
          offer.fingerprint === "72d700b9e3d44b75767b307c1e64733f3a95253c8018f08799799b2a47e407f4")))
  );
}

// Distinguish an upgrade asking for a personal secret from a delivered account's field list.
export function requiresPersonalSecrets(description: string) {
  return (
    /(?:send (?:your )?account|provide your account information|you need prepare)/i.test(description) &&
    /gmail\s*\|\s*password\s*\|\s*2fa/i.test(description)
  );
}

export function blocksAutomaticPurchase(
  offer: Offer,
  variantWarrantyKind?: "NONE" | "WARRANTED",
) {
  if (requiresPersonalSecrets(offer.description)) return true;
  return offer.flags.some(
    (flag) =>
      flag !== "WARRANTY_CONFLICT" ||
      (variantWarrantyKind !== "NONE" && !isReviewedPremiKeyPlus(offer)),
  );
}
export const catalogSchema = z.object({
  supplier: z.enum(supplierIds),
  fetchedAt: z.string().datetime(),
  offers: z.array(offerSchema).max(5000),
  rejected: z.number().int().min(0),
});
export type Catalog = z.infer<typeof catalogSchema>;
const record = z.record(z.string(), z.unknown());
function obj(v: unknown): Record<string, unknown> {
  return record.safeParse(v).data ?? {};
}
function clean(v: unknown, max: number): string {
  let s =
    typeof v === "string"
      ? // Strip non-printing upstream characters before storing/displaying descriptions.
        // eslint-disable-next-line no-control-regex
        v.slice(0, max).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
      : "";
  for (const config of Object.values(supplierEndpoints)) {
    const key = process.env[config.env]?.trim();
    if (key) s = s.replaceAll(key, "[redacted]");
  }
  return s;
}
export function normalizeCatalog(supplier: SupplierId, body: unknown, now = new Date()): Catalog {
  const data = obj(body);
  const digital = supplier === "getdigitaltools";
  const successful = digital
    ? data.success !== false && data.ok !== false
    : data.success === true || data.ok === true;
  if (!successful || !Array.isArray(data.products) || data.products.length > 5000)
    throw new AppError(502, "SUPPLIER_RESPONSE_INVALID", "Supplier catalog format is invalid");
  const offers: Offer[] = [];
  let rejected = 0;
  const seen = new Set<string>();
  for (const entry of data.products) {
    try {
      const p = obj(entry);
      if (
        digital &&
        (p.min_qty !== 1 ||
          typeof p.max_qty !== "number" ||
          !Number.isSafeInteger(p.max_qty) ||
          p.max_qty < 1 ||
          typeof p.stock !== "number")
      )
        throw new Error();
      if (
        typeof p.name !== "string" ||
        p.name.length > 300 ||
        (typeof p.description === "string" && p.description.length > 4000)
      )
        throw new Error();
      const rawId = p.product_id ?? p.productId ?? p.id;
      if (typeof rawId !== "string" && !(typeof rawId === "number" && Number.isSafeInteger(rawId)))
        throw new Error();
      const externalId = String(rawId);
      if (seen.has(externalId)) throw new Error();
      const price = obj(p.price);
      const available = obj(p.availability);
      const amount =
        supplier === "aitoolify"
          ? p.your_cost
          : supplier === "ventebot"
            ? p.price_usd
            : supplier.startsWith("canboso")
              ? price.amount
              : p.price;
      if (!["string", "number"].includes(typeof amount)) throw new Error();
      const decimal = new Prisma.Decimal(String(amount));
      if (
        !decimal.isFinite() ||
        decimal.lte(0) ||
        decimal.gt(1_000_000_000) ||
        decimal.decimalPlaces() > 6
      )
        throw new Error();
      const currency = digital
        ? p.currency
        : supplier === "aitoolify"
          ? "USDT"
          : supplier.startsWith("canboso")
            ? price.currency
            : "USD";
      const rawStock = digital
        ? p.stock
        : (p.stock_quantity ?? p.stock ?? available.available ?? null);
      const name = clean(p.name, 300);
      const description = clean(p.description, 4000);
      const rawType = p.productType ?? p.type ?? p.delivery_type;
      const flags: string[] = [];
      if (/\btrial\b|\botp\b|\bsms\b|50%.*(?:off|discount)|gemini.*\bapi\b/i.test(name))
        flags.push("DIFFERENT_PRODUCT_REVIEW");
      if (/full warranty/i.test(name) && /no warranty|without warranty/i.test(description))
        flags.push("WARRANTY_CONFLICT");
      if (/activation on your mail/i.test(name) && p.requires_email === false)
        flags.push("INPUT_CONFLICT");
      if (
        /send.{0,70}(?:email|mail).{0,30}(?:pas|password)/i.test(description) ||
        (digital &&
          /automatic.{0,45}(?:sheerid|student verification)|(?:submit|paste).{0,60}(?:sheerid|verification link)/i.test(
            description,
          ))
      )
        flags.push("SENSITIVE_MANUAL_FLOW");
      const delivery =
        supplier === "aitoolify" && p.requires_email === false && !flags.includes("INPUT_CONFLICT")
          ? "AUTOMATIC"
          : supplier === "aitoolify" && p.requires_email === true
            ? "MANUAL"
            : (supplier === "canboso" || supplier === "canboso2") &&
                rawType === "account" &&
                !flags.includes("SENSITIVE_MANUAL_FLOW")
              ? "AUTOMATIC"
              : supplier === "ventebot" && rawType === "stock"
                ? "AUTOMATIC"
                : supplier === "toolsmarket"
                  ? p.delivery_type === "codes" && p.auto_delivery === 1
                    ? "AUTOMATIC"
                    : "MANUAL"
                  : "UNVERIFIED";
      const days =
        typeof p.warranty_days === "number" &&
        Number.isInteger(p.warranty_days) &&
        p.warranty_days > 0
          ? p.warranty_days
          : 0;
      // Unknown warranty is NONE by explicit store policy; raw source text remains visible to reviewers.
      const warranty = { kind: days > 0 ? ("WARRANTED" as const) : ("NONE" as const), days };
      const identity = [
        name,
        description,
        currency,
        rawType,
        p.delivery_type ?? null,
        delivery,
        p.is_unlimited ?? null,
        flags,
        p.requires_email ?? null,
        p.auto_delivery ?? null,
        days,
        ...(digital ? [p.min_qty, p.max_qty] : []),
      ];
      const fingerprint = createHash("sha256")
        .update(JSON.stringify([supplier, externalId, ...identity]))
        .digest("hex");
      const coreFingerprint = createHash("sha256")
        .update(
          JSON.stringify([
            "core",
            supplier,
            externalId,
            ...identity.slice(0, 1), // name
            ...identity.slice(2), // everything after description (identity[1])
          ]),
        )
        .digest("hex");
      const relistKey = createHash("sha256")
        .update(JSON.stringify([supplier, ...identity]))
        .digest("hex");
      const reqs = obj(p.purchaseRequirements);
      const requiresCustomerEmail =
        supplier.startsWith("canboso") &&
        p.productType === "slot" &&
        reqs.customerEmail === true &&
        !reqs.allowedMonths &&
        !flags.includes("SENSITIVE_MANUAL_FLOW")
          ? true
          : undefined;
      const offer = offerSchema.parse({
        supplier,
        externalId,
        name,
        description,
        cost: decimal.toString(),
        currency,
        stock: rawStock,
        onRequest:
          rawStock === null &&
          (p.is_unlimited === true ||
            rawType === "slot" ||
            rawType === "upgrade_account" ||
            rawType === "activation"),
        delivery,
        ...(requiresCustomerEmail ? { requiresCustomerEmail } : {}),
        warranty,
        flags,
        fingerprint,
        coreFingerprint,
        relistKey,
      });
      if (p.api_test === true) {
        rejected++;
        continue;
      }
      offers.push(offer);
      seen.add(externalId);
    } catch {
      rejected++;
    }
  }
  return { supplier, fetchedAt: now.toISOString(), offers, rejected };
}
export async function fetchCatalog(supplier: SupplierId): Promise<Catalog> {
  const config = supplierEndpoints[supplier];
  const key = process.env[config.env]?.trim();
  if (!key) throw new AppError(503, "SUPPLIER_NOT_CONFIGURED", "Supplier access is not configured");
  try {
    const response = await fetch(config.url, {
      method: "GET",
      headers: { [config.header]: key, Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok || response.headers.get("X-Catalog-Stale") === "true") throw new Error();
    const reader = response.body?.getReader();
    if (!reader) throw new Error();
    const chunks: Uint8Array[] = [];
    let length = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > 2_000_000) {
        await reader.cancel();
        throw new Error();
      }
      chunks.push(value);
    }
    return normalizeCatalog(supplier, JSON.parse(Buffer.concat(chunks).toString("utf8")));
  } catch {
    // Never propagate response bodies, upstream URLs/headers or reflected credentials.
    throw new AppError(502, "SUPPLIER_UNAVAILABLE", "Supplier catalog is temporarily unavailable");
  }
}
