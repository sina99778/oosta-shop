// Runtime payment-gateway configuration. Values live in SiteSetting (pay.* keys)
// so the admin can switch gateways / edit the card-to-card details from the
// admin panel, the Telegram bot or the AI agent — without touching .env or
// restarting. The PAYMENT_* / CARD_* env vars remain the defaults.

import { z } from "zod";
import { prisma } from "./prisma";
import { env } from "../config/env";
import { AppError } from "../utils/httpError";
import { SYSTEM_ACTOR, writeAuditLog, type AuditActor } from "./audit";

export type GatewayConfig = {
  provider: "mock" | "zarinpal" | "paystar";
  zarinpalMerchantId: string;
  zarinpalSandbox: boolean;
  // PayStar credentials are write-only: reads only say whether each one is set.
  paystarGatewayIdSet: boolean;
  paystarSignKeySet: boolean;
  // PayStar offered as its own checkout option next to the main online gateway.
  paystarEnabled: boolean;
  cardEnabled: boolean;
  cardNumber: string;
  cardHolder: string;
  cardBank: string;
};

const KEY_PREFIX = "pay.";
const KEYS = [
  "provider",
  "zarinpalMerchantId",
  "zarinpalSandbox",
  "paystarGatewayId",
  "paystarSignKey",
  "paystarEnabled",
  "cardEnabled",
  "cardNumber",
  "cardHolder",
  "cardBank",
] as const;
type GatewayKey = (typeof KEYS)[number];

const stripPasted = (value: string) =>
  value.replace(/[\s\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]+/g, "");

// PATCH body: booleans accepted as booleans; null (or "") reverts to the env default.
const clearable = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((v) => (v === "" ? null : v), schema.nullable());

export const gatewayPatchSchema = z
  .object({
    provider: z.enum(["mock", "zarinpal", "paystar"]).nullable(),
    zarinpalMerchantId: clearable(z.string().trim().min(8).max(60)),
    zarinpalSandbox: z.boolean().nullable(),
    // Pasted values often carry spaces, line breaks or invisible marks; they are removed.
    paystarGatewayId: clearable(
      z
        .string()
        .transform(stripPasted)
        .pipe(
          z
            .string()
            .regex(/^[A-Za-z0-9_-]{6,64}$/, "PayStar gateway id must be 6-64 letters or digits"),
        ),
    ),
    paystarEnabled: z.boolean().nullable(),
    paystarSignKey: clearable(
      z
        .string()
        .transform(stripPasted)
        .pipe(z.string().min(16, "The signing key is too short").max(512)),
    ),
    cardEnabled: z.boolean().nullable(),
    // Persian/latin digits, spaces and dashes allowed; normalized on save.
    cardNumber: clearable(
      z
        .string()
        .trim()
        .transform((v) =>
          v.replace(/[-\s]/g, "").replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))),
        )
        .pipe(z.string().regex(/^\d{16}$/, "Card number must be 16 digits")),
    ),
    cardHolder: clearable(z.string().trim().min(2).max(100)),
    cardBank: clearable(z.string().trim().min(2).max(60)),
  })
  .partial()
  .refine((d) => Object.keys(d).length > 0, "No fields to update");

export type GatewayPatch = z.infer<typeof gatewayPatchSchema>;

const parseBool = (value: string | undefined, dflt: boolean) =>
  value === undefined ? dflt : value === "true";

async function loadSettingsMap() {
  const rows = await prisma.siteSetting.findMany({
    where: { key: { in: KEYS.map((k) => KEY_PREFIX + k) } },
  });
  return new Map(rows.map((r) => [r.key.slice(KEY_PREFIX.length) as GatewayKey, r.value]));
}

function paystarFrom(map: Map<GatewayKey, string>) {
  return {
    gatewayId: map.get("paystarGatewayId") ?? env.PAYSTAR_GATEWAY_ID ?? "",
    signKey: map.get("paystarSignKey") ?? env.PAYSTAR_SIGN_KEY ?? "",
  };
}

/** Server-side only: never return these values in an API, bot or agent response. */
export async function getPaystarCredentials(): Promise<{ gatewayId: string; signKey: string }> {
  return paystarFrom(await loadSettingsMap());
}

async function loadGatewayConfig(): Promise<GatewayConfig> {
  const map = await loadSettingsMap();
  const provider = map.get("provider");
  const paystar = paystarFrom(map);
  return {
    provider:
      provider === "zarinpal" || provider === "mock" || provider === "paystar"
        ? provider
        : env.PAYMENT_PROVIDER,
    zarinpalMerchantId: map.get("zarinpalMerchantId") ?? env.ZARINPAL_MERCHANT_ID,
    zarinpalSandbox: parseBool(map.get("zarinpalSandbox"), env.ZARINPAL_SANDBOX),
    paystarGatewayIdSet: Boolean(paystar.gatewayId),
    paystarSignKeySet: Boolean(paystar.signKey),
    paystarEnabled: parseBool(map.get("paystarEnabled"), false),
    cardEnabled: parseBool(map.get("cardEnabled"), env.CARD_TO_CARD_ENABLED),
    cardNumber: map.get("cardNumber") ?? env.CARD_NUMBER ?? "",
    cardHolder: map.get("cardHolder") ?? env.CARD_HOLDER ?? "",
    cardBank: map.get("cardBank") ?? env.CARD_BANK ?? "",
  };
}

// True when the configured online provider is the test "mock" gateway but the
// environment forbids it (production without ALLOW_MOCK_PAYMENTS_IN_PRODUCTION).
// Enforced only when actually STARTING an online payment — never on reads, so the
// public checkout config, card-to-card flow and the admin/bot/agent recovery
// screens keep working and can switch the provider back.
export function isOnlinePaymentBlocked(config: GatewayConfig): boolean {
  if (config.provider === "paystar")
    return !config.paystarGatewayIdSet || !config.paystarSignKeySet;
  return (
    env.isProduction &&
    ((config.provider === "mock" &&
      (!env.ALLOW_MOCK_PAYMENTS_IN_PRODUCTION || env.BLU_STOCK_CHECKOUT_ENABLED)) ||
      (config.provider === "zarinpal" && config.zarinpalSandbox))
  );
}

/** PayStar as a separate checkout option (not needed when it is already the online gateway). */
export function isPaystarCheckoutAvailable(config: GatewayConfig): boolean {
  return (
    config.paystarEnabled &&
    config.paystarGatewayIdSet &&
    config.paystarSignKeySet &&
    config.provider !== "paystar"
  );
}

export function assertOnlinePaymentAllowed(config: GatewayConfig): void {
  if (isOnlinePaymentBlocked(config)) {
    throw new AppError(
      503,
      "UNSAFE_PAYMENT_CONFIG",
      "Online payments are unavailable (gateway not configured, or test gateway disabled in production)",
    );
  }
}

// Read path — never throws on an unsafe provider. Callers that EXECUTE an online
// payment must additionally call assertOnlinePaymentAllowed(config).
export async function getGatewayConfig(): Promise<GatewayConfig> {
  return loadGatewayConfig();
}

const PLACEHOLDER_MERCHANT = "00000000-0000-0000-0000-000000000000";

// Audit view of a patch: secrets are never stored, card and merchant are masked.
function auditValues(patch: GatewayPatch) {
  return Object.fromEntries(
    Object.entries(patch).map(([key, value]) => {
      if (value === null || value === undefined) return [key, "[default]"];
      if (key === "paystarGatewayId" || key === "paystarSignKey") return [key, "[set]"];
      if (key === "cardNumber") return [key, maskCard(String(value))];
      if (key === "zarinpalMerchantId") return [key, String(value).slice(0, 8) + "…"];
      if (key === "cardHolder" || key === "cardBank") return [key, "[changed]"];
      return [key, value as string | boolean];
    }),
  );
}

export async function patchGatewayConfig(
  patch: GatewayPatch,
  actor: AuditActor = SYSTEM_ACTOR,
): Promise<GatewayConfig> {
  // Refuse a state where the REAL gateway is active with the placeholder merchant
  // (mirrors the env.ts production boot guard — one mis-tap in the bot would
  // otherwise break every online checkout).
  const current = await loadGatewayConfig();
  const next = {
    sandbox:
      patch.zarinpalSandbox === undefined
        ? current.zarinpalSandbox
        : (patch.zarinpalSandbox ?? env.ZARINPAL_SANDBOX),
    provider:
      patch.provider === undefined ? current.provider : (patch.provider ?? env.PAYMENT_PROVIDER),
    merchant:
      patch.zarinpalMerchantId === undefined
        ? current.zarinpalMerchantId
        : (patch.zarinpalMerchantId ?? env.ZARINPAL_MERCHANT_ID),
  };
  if (env.isProduction && next.provider === "zarinpal" && next.sandbox) {
    throw new AppError(400, "SANDBOX_DISABLED", "Sandbox payments are disabled in production");
  }
  if (next.provider === "zarinpal" && (!next.merchant || next.merchant === PLACEHOLDER_MERCHANT)) {
    throw new AppError(
      400,
      "MERCHANT_REQUIRED",
      "Set a real Zarinpal merchant id before enabling the Zarinpal gateway",
    );
  }
  if (
    env.isProduction &&
    next.provider === "zarinpal" &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(next.merchant)
  ) {
    throw new AppError(400, "MERCHANT_REQUIRED", "A valid production merchant UUID is required");
  }
  const paystarOn =
    patch.paystarEnabled === undefined ? current.paystarEnabled : patch.paystarEnabled === true;
  if (next.provider === "paystar" || paystarOn) {
    const saved = await getPaystarCredentials();
    const pick = (value: string | null | undefined, current: string, fallback?: string) =>
      value === undefined ? current : (value ?? fallback ?? "");
    if (
      !pick(patch.paystarGatewayId, saved.gatewayId, env.PAYSTAR_GATEWAY_ID) ||
      !pick(patch.paystarSignKey, saved.signKey, env.PAYSTAR_SIGN_KEY)
    ) {
      throw new AppError(
        400,
        "PAYSTAR_CREDENTIALS_REQUIRED",
        "Set the PayStar gateway id and signing key before enabling PayStar",
      );
    }
  }
  if (env.isProduction && next.provider === "mock" && !env.ALLOW_MOCK_PAYMENTS_IN_PRODUCTION) {
    throw new AppError(400, "MOCK_DISABLED", "Mock payments are disabled in production");
  }

  const changed = Object.keys(patch).filter(
    (key) => patch[key as keyof GatewayPatch] !== undefined,
  );
  await prisma.$transaction(async (tx) => {
    for (const [key, value] of Object.entries(patch)) {
      const dbKey = KEY_PREFIX + key;
      if (value === null) await tx.siteSetting.deleteMany({ where: { key: dbKey } });
      else
        await tx.siteSetting.upsert({
          where: { key: dbKey },
          create: { key: dbKey, value: String(value) },
          update: { value: String(value) },
        });
    }
    await writeAuditLog(tx, {
      actor,
      action: "payment_settings.update",
      entityType: "PaymentSettings",
      entityId: "gateway",
      before: {
        provider: current.provider,
        zarinpalSandbox: current.zarinpalSandbox,
        paystarEnabled: current.paystarEnabled,
        cardEnabled: current.cardEnabled,
      },
      after: { changed, values: auditValues(patch) },
    });
  });
  return getGatewayConfig();
}

// "6219861012345678" -> "6219 86** **** 5678" (for status displays).
export function maskCard(number: string): string {
  if (!/^\d{16}$/.test(number)) return number || "—";
  return `${number.slice(0, 4)} ${number.slice(4, 6)}** **** ${number.slice(12)}`;
}
