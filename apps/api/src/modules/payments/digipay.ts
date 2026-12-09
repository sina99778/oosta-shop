import { env } from "../../config/env";
import { AppError } from "../../utils/httpError";

export type DigipayConfig = {
  baseUrl: string;
  username: string;
  password: string;
  clientId: string;
  clientSecret: string;
  isProduction: boolean;
};

export type DigipayBasketItem = {
  productCode: string;
  brand: string;
  count: number;
};

const DIGIPAY_VERSION = "2026-11-30";
const REQUEST_TIMEOUT_MS = 10_000;

const tokenCache = new Map<string, { token: string; expiresAt: number }>();

const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

/** Normalizes Iranian mobile numbers to DigiPay's required `09xxxxxxxxx` format. */
export function normalizeIranCellNumber(raw?: string | null): string | null {
  if (!raw) return null;
  const ascii = raw
    .trim()
    .replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)))
    .replace(/[\s()-]/g, "");
  let normalized = ascii;
  if (normalized.startsWith("+98")) normalized = "0" + normalized.slice(3);
  else if (normalized.startsWith("0098")) normalized = "0" + normalized.slice(4);
  else if (normalized.startsWith("98") && normalized.length === 12)
    normalized = "0" + normalized.slice(2);
  else if (normalized.startsWith("9") && normalized.length === 10)
    normalized = "0" + normalized;
  return /^09\d{9}$/.test(normalized) ? normalized : null;
}

export function isDigipayEnabled(): boolean {
  return Boolean(
    env.DIGIPAY_ENABLED &&
      env.DIGIPAY_USERNAME &&
      env.DIGIPAY_PASSWORD &&
      env.DIGIPAY_CLIENT_ID &&
      env.DIGIPAY_CLIENT_SECRET,
  );
}

function runtimeConfig(override?: Partial<DigipayConfig>): DigipayConfig {
  const cfg: DigipayConfig = {
    baseUrl: (override?.baseUrl ?? env.DIGIPAY_BASE_URL).replace(/\/$/, ""),
    username: override?.username ?? env.DIGIPAY_USERNAME ?? "",
    password: override?.password ?? env.DIGIPAY_PASSWORD ?? "",
    clientId: override?.clientId ?? env.DIGIPAY_CLIENT_ID ?? "",
    clientSecret: override?.clientSecret ?? env.DIGIPAY_CLIENT_SECRET ?? "",
    isProduction: override?.isProduction ?? env.isProduction,
  };
  if (!cfg.username || !cfg.password || !cfg.clientId || !cfg.clientSecret) {
    throw new AppError(503, "DIGIPAY_NOT_CONFIGURED", "DigiPay credentials are not configured");
  }
  return cfg;
}

export function digipayCallbackUrl(): string {
  return `${env.WEB_BASE_URL.replace(/\/$/, "")}/api/payments/digipay/callback`;
}

export function clearDigipayTokenCache(): void {
  tokenCache.clear();
}

export async function getDigipayToken(override?: Partial<DigipayConfig>): Promise<string> {
  const cfg = runtimeConfig(override);
  const cacheKey = `${cfg.baseUrl}|${cfg.clientId}|${cfg.username}`;
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.token;

  const form = new FormData();
  form.set("username", cfg.username);
  form.set("password", cfg.password);
  form.set("grant_type", "password");

  const basic = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString("base64");
  let response: Response;
  try {
    response = await fetch(`${cfg.baseUrl}/oauth/token`, {
      method: "POST",
      headers: { Authorization: `Basic ${basic}` },
      body: form,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new AppError(502, "PAYMENT_GATEWAY_ERROR", "DigiPay token request failed or timed out");
  }
  if (!response.ok) {
    throw new AppError(502, "PAYMENT_GATEWAY_ERROR", `DigiPay OAuth returned HTTP ${response.status}`);
  }
  const json = (await response.json().catch(() => null)) as {
    access_token?: string;
    expires_in?: number;
  } | null;
  if (!json?.access_token) {
    throw new AppError(502, "PAYMENT_GATEWAY_ERROR", "DigiPay OAuth response missing token");
  }
  const ttlSeconds = Math.max(60, Number(json.expires_in ?? 3600) - 60);
  tokenCache.set(cacheKey, { token: json.access_token, expiresAt: Date.now() + ttlSeconds * 1000 });
  return json.access_token;
}

async function digipayPost<T>(
  path: string,
  body: Record<string, unknown>,
  override?: Partial<DigipayConfig>,
): Promise<T> {
  const cfg = runtimeConfig(override);
  const send = async (token: string) => {
    try {
      return await fetch(`${cfg.baseUrl}${path}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json; charset=UTF-8",
          Agent: "WEB",
          "Digipay-Version": DIGIPAY_VERSION,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new AppError(502, "PAYMENT_GATEWAY_ERROR", "DigiPay request failed or timed out");
    }
  };
  let response = await send(await getDigipayToken(cfg));
  if (response.status === 401) {
    // A token revoked before its expiry would otherwise fail every payment for up to an
    // hour; drop it and retry once with a fresh token.
    tokenCache.delete(`${cfg.baseUrl}|${cfg.clientId}|${cfg.username}`);
    response = await send(await getDigipayToken(cfg));
  }
  if (!response.ok) {
    throw new AppError(502, "PAYMENT_GATEWAY_ERROR", `DigiPay returned HTTP ${response.status}`);
  }
  const json = (await response.json().catch(() => null)) as T | null;
  if (!json) {
    throw new AppError(502, "PAYMENT_GATEWAY_ERROR", "Invalid JSON response from DigiPay");
  }
  return json;
}

export async function createDigipayTicket(
  input: {
    orderId: string;
    amountIrr: number;
    cellNumber: string;
    callbackUrl: string;
    items: DigipayBasketItem[];
  },
  override?: Partial<DigipayConfig>,
): Promise<{ ticket: string; redirectUrl: string }> {
  const cfg = runtimeConfig(override);
  const cell = normalizeIranCellNumber(input.cellNumber);
  if (!cell) {
    throw new AppError(400, "INVALID_CELL_NUMBER", "A valid Iranian mobile number (09xxxxxxxxx) is required");
  }
  if (!Number.isSafeInteger(input.amountIrr) || input.amountIrr <= 0) {
    throw new AppError(400, "INVALID_PAYMENT_AMOUNT", "Amount must be a positive integer in IRR");
  }
  const json = await digipayPost<{
    result?: { status?: number; message?: string };
    ticket?: string;
    redirectUrl?: string;
  }>(
    "/tickets/business?type=11",
    {
      amount: input.amountIrr,
      cellNumber: cell,
      providerId: input.orderId.slice(0, 100),
      callbackUrl: input.callbackUrl,
      basketDetailsDto: {
        basketId: input.orderId.slice(0, 30),
        items: input.items.map((item) => ({
          productCode: item.productCode.slice(0, 100),
          brand: item.brand.slice(0, 100) || "Oosta",
          productType: 3, // Service
          count: Math.max(1, Math.trunc(item.count)),
        })),
      },
    },
    cfg,
  );
  if (json.result?.status !== 0 || !json.ticket || !json.redirectUrl) {
    throw new AppError(502, "PAYMENT_INIT_FAILED", "Failed to initialize DigiPay payment ticket");
  }
  let parsed: URL;
  try {
    parsed = new URL(json.redirectUrl);
  } catch {
    throw new AppError(502, "PAYMENT_INIT_FAILED", "Invalid redirect URL from DigiPay");
  }
  const allowedProtocols = cfg.isProduction ? ["https:"] : ["https:", "http:"];
  if (!allowedProtocols.includes(parsed.protocol)) {
    throw new AppError(502, "PAYMENT_INIT_FAILED", "Unsafe redirect URL from DigiPay");
  }
  return { ticket: json.ticket, redirectUrl: parsed.toString() };
}

export async function verifyDigipayPurchase(
  input: {
    trackingCode: string;
    providerId: string;
    type: number;
    expectedAmountIrr: number;
  },
  override?: Partial<DigipayConfig>,
): Promise<{
  verified: boolean;
  trackingCode: string;
  rrn?: string;
  psp?: number | null;
  type: number;
}> {
  if (!Number.isInteger(input.type) || input.type < 0) {
    throw new AppError(400, "INVALID_PAYMENT_TYPE", "Invalid DigiPay purchase type");
  }
  const json = await digipayPost<{
    result?: { status?: number; message?: string };
    trackingCode?: string;
    providerId?: string;
    amount?: number;
    rrn?: string;
    psp?: number | null;
  }>(
    `/purchases/verify?type=${encodeURIComponent(String(input.type))}`,
    {
      trackingCode: input.trackingCode,
      providerId: input.providerId,
    },
    override,
  );
  if (json.result?.status !== 0) {
    return { verified: false, trackingCode: input.trackingCode, type: input.type };
  }
  if (
    String(json.providerId ?? "") !== input.providerId ||
    Number(json.amount) !== input.expectedAmountIrr
  ) {
    return { verified: false, trackingCode: input.trackingCode, type: input.type };
  }
  return {
    verified: true,
    trackingCode: json.trackingCode || input.trackingCode,
    rrn: json.rrn,
    psp: json.psp,
    type: input.type,
  };
}

export async function deliverDigipayPurchase(
  input: {
    trackingCode: string;
    invoiceNumber: string;
    type: number;
    products: string[];
  },
  override?: Partial<DigipayConfig>,
): Promise<boolean> {
  if (!Number.isInteger(input.type) || input.type < 0) return false;
  const json = await digipayPost<{ result?: { status?: number } }>(
    `/purchases/deliver?type=${encodeURIComponent(String(input.type))}`,
    {
      deliveryDate: Date.now(),
      invoiceNumber: input.invoiceNumber,
      trackingCode: input.trackingCode,
      products: input.products.length ? input.products : ["Oosta Digital Subscription"],
    },
    override,
  );
  return json.result?.status === 0;
}
