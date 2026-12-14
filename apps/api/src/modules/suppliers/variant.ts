import { createHash } from "node:crypto";
import { z } from "zod";

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .transform((s) => s.normalize("NFC"));
const warranty = z.preprocess(
  (v) => v ?? { kind: "UNKNOWN" },
  z
    .object({
      kind: z.enum(["NONE", "UNKNOWN", "WARRANTED"]),
      days: z.number().int().min(0).max(3650).optional(),
      coverage: z.enum(["NONE", "LOGIN", "FULL"]).optional(),
    })
    .strict()
    .superRefine((v, ctx) => {
      if (
        v.kind === "WARRANTED" &&
        (!(v.days && v.days > 0) || !v.coverage || v.coverage === "NONE")
      )
        ctx.addIssue({ code: "custom", message: "A warranty requires its duration and coverage" });
    })
    .transform((v) =>
      v.kind === "WARRANTED"
        ? { kind: "WARRANTED" as const, days: v.days!, coverage: v.coverage! }
        : { kind: "NONE" as const, days: 0, coverage: "NONE" as const },
    ),
);

export const variantSchema = z
  .object({
    plan: text(100),
    access: z.enum(["PERSONAL", "SHARED", "TEAM"]),
    fulfillment: z.enum(["ACCOUNT", "INVITE", "CODE", "UPGRADE"]),
    delivery: z.enum(["AUTOMATIC", "MANUAL"]),
    warranty,
    region: text(60),
    quota: text(100),
  })
  .strict();
export type Variant = z.output<typeof variantSchema>;

const VARIANT_CACHE_LIMIT = 2000;
const variantCache = new Map<string, Variant | null>();
const variantKeyCache = new Map<string, string>();
const mappingsCache = new Map<string, Mapping[]>();

function cacheSet<T>(cache: Map<string, T>, key: string, val: T): T {
  if (cache.size >= VARIANT_CACHE_LIMIT) cache.clear();
  cache.set(key, val);
  return val;
}

export function supplierDeliveryType(
  supplier: string,
  productType: "ACCOUNT" | "LICENSE" | "GIFTCARD",
  variant: unknown,
) {
  return ["ventebot", "canboso", "canboso2"].includes(supplier) &&
    productType === "ACCOUNT" &&
    readVariant(variant)?.fulfillment === "CODE"
    ? "LICENSE"
    : productType;
}

export function readVariant(value: unknown): Variant | null {
  if (!value || typeof value !== "object") return null;
  const key = JSON.stringify(value);
  if (variantCache.has(key)) return variantCache.get(key) ?? null;
  const result = variantSchema.safeParse(value);
  const frozen = result.success
    ? Object.freeze({ ...result.data, warranty: Object.freeze(result.data.warranty) })
    : null;
  return cacheSet(variantCache, key, frozen);
}
export function variantKey(value: Variant, durationDays: number | null): string {
  const key = JSON.stringify([value, durationDays]);
  const cached = variantKeyCache.get(key);
  if (cached !== undefined) return cached;
  const v = variantSchema.parse(value);
  const hash = createHash("sha256")
    .update(
      JSON.stringify([
        v.plan.toUpperCase(),
        durationDays,
        v.access,
        v.fulfillment,
        v.delivery,
        v.warranty.kind,
        v.warranty.days,
        v.warranty.coverage,
        v.region.toUpperCase(),
        v.quota.toUpperCase(),
      ]),
    )
    .digest("hex");
  return cacheSet(variantKeyCache, key, hash);
}
export const supplierIds = [
  "toolsmarket",
  "aitoolify",
  "canboso",
  "canboso2",
  "ventebot",
  "getdigitaltools",
] as const;
export const mappingSchema = z
  .object({
    supplier: z.enum(supplierIds),
    externalId: text(100),
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    automaticVerified: z.boolean().optional(),
  })
  .strict();
export type Mapping = z.infer<typeof mappingSchema> & { variantKey: string; relistKey?: string };
const mappingsArraySchema = z
  .array(
    mappingSchema.extend({
      variantKey: z.string().regex(/^[a-f0-9]{64}$/),
      relistKey: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
    }),
  )
  .max(20);
export function readMappings(value: unknown): Mapping[] {
  if (!Array.isArray(value) || value.length === 0) return [];
  const key = JSON.stringify(value);
  const cached = mappingsCache.get(key);
  if (cached) return [...cached];
  const result = mappingsArraySchema.safeParse(value);
  const parsed = result.success ? result.data.map((m) => Object.freeze(m)) : [];
  cacheSet(mappingsCache, key, parsed);
  return [...parsed];
}
