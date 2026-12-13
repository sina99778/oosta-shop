import { randomBytes } from "node:crypto";
import type { ClientRequest, IncomingMessage, RequestOptions } from "node:http";
import https from "node:https";
import { env } from "../../config/env";
import { AppError } from "../../utils/httpError";
import { normalizeIranCellNumber } from "./digipay";

export type SnappPayConfig = {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  username: string;
  password: string;
};

export type SnappPayCartItem = {
  id: number;
  name: string;
  category: string;
  amount: number;
  count: number;
  commissionType: number;
};

export type SnappPayCartListEntry = {
  cartId: number;
  cartItems: SnappPayCartItem[];
  isShipmentIncluded: boolean;
  isTaxIncluded: boolean;
  shippingAmount: number;
  taxAmount: number;
  totalAmount: number;
};

export type SnappPayCartPayload = {
  amount: number;
  cartList: SnappPayCartListEntry[];
  discountAmount: number;
  externalSourceAmount: number;
};

export type SnappPayEligibility =
  | { eligible: true; title: string; description: string }
  | { eligible: false };

export type SnappPayStatusValue =
  | "PENDING"
  | "VERIFY"
  | "SETTLE"
  | "CANCEL"
  | "REVERT"
  // Not a SnappPay value: Get Payment Status answered 404 / errorCode 1007 for the token.
  // The customer never opened the payment, so no money can be held for it.
  | "NOT_FOUND"
  | string;

const DEFAULT_TIMEOUT_MS = 12_000;
// "اطلاعات مورد نظر پیدا نشد" — returned with HTTP 404 for a token SnappPay has no payment for.
const SNAPPPAY_NOT_FOUND_ERROR_CODE = 1007;
const VERIFY_TIMEOUT_MS = 30_000;
const DEFAULT_COMMISSION_TYPE = 100;
const ALPHANUM = "0123456789ABCDEFGHJKLMNPQRSTUVWXYZ";

export function isSnappPayEnabled(): boolean {
  return Boolean(
    env.SNAPPPAY_ENABLED &&
      env.SNAPPPAY_CLIENT_ID &&
      env.SNAPPPAY_CLIENT_SECRET &&
      env.SNAPPPAY_USERNAME &&
      env.SNAPPPAY_PASSWORD,
  );
}

export function snappPayCallbackUrl(): string {
  return `${env.WEB_BASE_URL.replace(/\/$/, "")}/api/payments/snapppay/callback`;
}

function runtimeConfig(override?: Partial<SnappPayConfig>): SnappPayConfig {
  const cfg: SnappPayConfig = {
    baseUrl: (override?.baseUrl ?? env.SNAPPPAY_BASE_URL).replace(/\/$/, ""),
    clientId: override?.clientId ?? env.SNAPPPAY_CLIENT_ID ?? "",
    clientSecret: override?.clientSecret ?? env.SNAPPPAY_CLIENT_SECRET ?? "",
    username: override?.username ?? env.SNAPPPAY_USERNAME ?? "",
    password: override?.password ?? env.SNAPPPAY_PASSWORD ?? "",
  };
  if (!cfg.clientId || !cfg.clientSecret || !cfg.username || !cfg.password) {
    throw new AppError(503, "SNAPPPAY_NOT_CONFIGURED", "SnappPay credentials are not configured");
  }
  if (env.SNAPPPAY_CONNECT_ADDRESS) {
    // Fail closed before any credential leaves the process: a relay only ever carries TLS.
    parseSnappPayConnectAddress(env.SNAPPPAY_CONNECT_ADDRESS);
    if (!cfg.baseUrl.startsWith("https://")) {
      throw new AppError(503, "SNAPPPAY_NOT_CONFIGURED", "SNAPPPAY_CONNECT_ADDRESS requires an https SnappPay base URL");
    }
  }
  return cfg;
}

export type SnappPayConnectAddress = { host: string; port: number };

type SnappPayFetchInit = {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
};

type SnappPayRelayTransport = {
  request(
    options: RequestOptions & { servername?: string; rejectUnauthorized?: boolean },
    callback: (response: IncomingMessage) => void,
  ): ClientRequest;
};

const CONNECT_ADDRESS_PATTERN = /^([A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?):(\d{1,5})$/;
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);
const MAX_RELAY_RESPONSE_BYTES = 1_000_000;

export function parseSnappPayConnectAddress(value: string): SnappPayConnectAddress {
  const match = CONNECT_ADDRESS_PATTERN.exec(value);
  const port = match ? Number(match[2]) : 0;
  if (!match || port < 1 || port > 65_535) {
    throw new AppError(503, "SNAPPPAY_NOT_CONFIGURED", "SNAPPPAY_CONNECT_ADDRESS must be host:port");
  }
  return { host: match[1], port };
}

/**
 * fetch-compatible request that dials `connect` (a local SSH -L forward) instead of resolving the
 * SnappPay hostname. TLS SNI, certificate verification and the Host header all use the URL's real
 * host, so the relay only ever sees encrypted bytes and a wrong forward fails the certificate check.
 */
export function snappPayRelayFetch(
  input: string,
  init: SnappPayFetchInit,
  connect: SnappPayConnectAddress,
  transport: SnappPayRelayTransport = https,
): Promise<Response> {
  const url = new URL(input);
  if (url.protocol !== "https:") {
    return Promise.reject(
      new AppError(503, "SNAPPPAY_NOT_CONFIGURED", "SnappPay relay only carries https requests"),
    );
  }
  return new Promise<Response>((resolve, reject) => {
    const signal = init.signal;
    const fail = (error: unknown) => reject(signal?.aborted ? signal.reason : error);
    const headers: Record<string, string> = { ...(init.headers ?? {}), Host: url.host };
    if (init.body !== undefined) headers["Content-Length"] = String(Buffer.byteLength(init.body));

    const request = transport.request(
      {
        host: connect.host,
        port: connect.port,
        servername: url.hostname,
        method: init.method ?? "GET",
        path: `${url.pathname}${url.search}`,
        headers,
        signal,
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_RELAY_RESPONSE_BYTES) {
            request.destroy(new Error("SnappPay relay response too large"));
            return;
          }
          chunks.push(chunk);
        });
        response.on("error", fail);
        response.on("end", () => {
          try {
            const status = response.statusCode ?? 502;
            const responseHeaders = new Headers();
            for (const [name, value] of Object.entries(response.headers)) {
              if (Array.isArray(value)) value.forEach((item) => responseHeaders.append(name, item));
              else if (value !== undefined) responseHeaders.set(name, value);
            }
            const body = NULL_BODY_STATUSES.has(status) ? null : new Uint8Array(Buffer.concat(chunks));
            resolve(new Response(body, { status, headers: responseHeaders }));
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    request.on("error", fail);
    if (init.body !== undefined) request.write(init.body);
    request.end();
  });
}

function snappPayFetch(input: string, init: SnappPayFetchInit): Promise<Response> {
  const relay = env.SNAPPPAY_CONNECT_ADDRESS;
  if (!relay) return fetch(input, init);
  return snappPayRelayFetch(input, init, parseSnappPayConnectAddress(relay));
}

/**
 * Generates a unique 10-character transactionId containing letters (SnappPay docs v2.1 page 8:
 * 5..10 chars; must contain at least one letter when 10 chars).
 */
export function generateSnappPayTransactionId(): string {
  const bytes = randomBytes(7);
  let suffix = "";
  for (let i = 0; i < 7; i++) {
    suffix += ALPHANUM[bytes[i] % ALPHANUM.length];
  }
  return `OOS${suffix}`;
}

export function buildSnappPayCartPayload(input: {
  cartId?: number;
  items: { id: number; name: string; category?: string; amountIrr: number; count?: number }[];
  discountAmountIrr?: number;
  externalSourceAmountIrr?: number;
}): SnappPayCartPayload {
  if (!input.items.length) {
    throw new AppError(400, "SNAPPPAY_EMPTY_CART", "At least one item is required for SnappPay");
  }
  const cartItems: SnappPayCartItem[] = input.items.map((item, idx) => {
    const count = Math.trunc(item.count ?? 1);
    const amount = Math.round(item.amountIrr);
    if (!Number.isSafeInteger(count) || count <= 0 || !Number.isSafeInteger(amount) || amount <= 0) {
      throw new AppError(400, "INVALID_PAYMENT_AMOUNT", "Invalid SnappPay item amount or count");
    }
    return {
      id: Math.trunc(item.id) || idx + 1,
      name: item.name.trim().slice(0, 120) || `Item ${idx + 1}`,
      category: item.category?.trim().slice(0, 80) || "Digital",
      amount,
      count,
      commissionType: DEFAULT_COMMISSION_TYPE,
    };
  });

  const cartTotal = cartItems.reduce((sum, item) => sum + item.amount * item.count, 0);
  const discountAmount = Math.max(0, Math.round(input.discountAmountIrr ?? 0));
  const externalSourceAmount = Math.max(0, Math.round(input.externalSourceAmountIrr ?? 0));
  const amount = cartTotal - discountAmount - externalSourceAmount;
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new AppError(400, "INVALID_PAYMENT_AMOUNT", "SnappPay final order amount must be positive");
  }

  return {
    amount,
    cartList: [
      {
        cartId: Math.trunc(input.cartId ?? 1) || 1,
        cartItems,
        isShipmentIncluded: true,
        isTaxIncluded: true,
        shippingAmount: 0,
        taxAmount: 0,
        totalAmount: cartTotal,
      },
    ],
    discountAmount,
    externalSourceAmount,
  };
}

class SnappPayHttpError extends Error {
  constructor(
    public readonly kind: "timeout" | "network" | "http" | "api",
    message: string,
    public readonly statusCode?: number,
    public readonly errorCode?: number,
  ) {
    super(message);
  }
}

type SnappPayEnvelope<T> = {
  successful?: boolean;
  response?: T;
  errorData?: { errorCode?: number; message?: string; data?: unknown };
};

/**
 * Requests a fresh OAuth JWT token without caching (docs v2.1 page 27 #5 require not relying
 * on cached tokens that may expire mid-flow).
 */
export async function getSnappPayToken(override?: Partial<SnappPayConfig>): Promise<string> {
  const cfg = runtimeConfig(override);
  const basic = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString("base64");
  const body = new URLSearchParams({
    grant_type: "password",
    scope: "online-merchant",
    username: cfg.username,
    password: cfg.password,
  });

  let response: Response;
  try {
    response = await snappPayFetch(`${cfg.baseUrl}/api/online/v1/oauth/token`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: body.toString(),
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });
  } catch (error) {
    const isTimeout = error instanceof Error && error.name === "TimeoutError";
    throw new AppError(
      502,
      "PAYMENT_GATEWAY_ERROR",
      isTimeout ? "SnappPay auth timed out" : "SnappPay auth request failed",
    );
  }
  if (!response.ok) {
    throw new AppError(502, "PAYMENT_GATEWAY_ERROR", `SnappPay OAuth returned HTTP ${response.status}`);
  }
  const json = (await response.json().catch(() => null)) as { access_token?: string } | null;
  if (!json?.access_token) {
    throw new AppError(502, "PAYMENT_GATEWAY_ERROR", "SnappPay OAuth response missing access_token");
  }
  return json.access_token;
}

async function snappPayRequest<T>(
  method: "GET" | "POST",
  path: string,
  options: {
    body?: Record<string, unknown>;
    timeoutMs?: number;
    override?: Partial<SnappPayConfig>;
  } = {},
): Promise<SnappPayEnvelope<T>> {
  const cfg = runtimeConfig(options.override);
  const token = await getSnappPayToken(cfg);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  let response: Response;
  try {
    response = await snappPayFetch(`${cfg.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(options.body ? { "Content-Type": "application/json" } : {}),
      },
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const isTimeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    throw new SnappPayHttpError(
      isTimeout ? "timeout" : "network",
      isTimeout ? "SnappPay request timed out" : "SnappPay network request failed",
    );
  }

  const json = (await response.json().catch(() => null)) as SnappPayEnvelope<T> | null;
  if (!response.ok) {
    throw new SnappPayHttpError(
      response.status >= 500 ? "http" : "api",
      json?.errorData?.message || `SnappPay HTTP ${response.status}`,
      response.status,
      json?.errorData?.errorCode,
    );
  }
  if (!json) {
    throw new SnappPayHttpError("http", "SnappPay returned non-JSON response", response.status);
  }
  return json;
}

export async function checkSnappPayEligibility(
  amountIrr: number,
  override?: Partial<SnappPayConfig>,
): Promise<SnappPayEligibility> {
  const amount = Math.round(amountIrr);
  if (!Number.isSafeInteger(amount) || amount <= 0) return { eligible: false };

  try {
    const res = await snappPayRequest<{
      eligible?: boolean;
      title_message?: string;
      description?: string;
    }>("GET", `/api/online/offer/v1/eligible?amount=${amount}`, { override });
    if (
      res.successful &&
      res.response?.eligible === true &&
      typeof res.response.title_message === "string" &&
      res.response.title_message.trim() &&
      typeof res.response.description === "string"
    ) {
      return {
        eligible: true,
        title: res.response.title_message.trim(),
        description: res.response.description.trim(),
      };
    }
  } catch {
    // Graceful degrade: cart checkout remains usable via other gateways.
  }
  return { eligible: false };
}

/** SnappPay's token API only accepts mobile numbers as `+98` followed by 10 digits. */
export function toSnappPayMobile(raw?: string | null): string | null {
  const local = normalizeIranCellNumber(raw);
  return local ? `+98${local.slice(1)}` : null;
}

export async function requestSnappPayToken(
  input: SnappPayCartPayload & {
    mobile: string;
    returnURL: string;
    transactionId: string;
    forcedPaymentMethodTypes?: ("POSTPAID" | "INSTALLMENT" | "FINANCING")[];
  },
  override?: Partial<SnappPayConfig>,
): Promise<{ paymentToken: string; paymentPageUrl: string }> {
  const mobile = toSnappPayMobile(input.mobile);
  if (!mobile) {
    throw new AppError(400, "INVALID_CELL_NUMBER", "A valid Iranian mobile number is required for SnappPay");
  }
  let res: SnappPayEnvelope<{ paymentToken?: string; paymentPageUrl?: string }>;
  try {
    res = await snappPayRequest("POST", "/api/online/payment/v1/token", {
      body: {
        amount: input.amount,
        cartList: input.cartList,
        discountAmount: input.discountAmount,
        externalSourceAmount: input.externalSourceAmount,
        mobile,
        returnURL: input.returnURL,
        transactionId: input.transactionId,
        ...(input.forcedPaymentMethodTypes?.length
          ? { forcedPaymentMethodTypes: input.forcedPaymentMethodTypes }
          : {}),
      },
      override,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "SnappPay payment token error";
    throw new AppError(502, "PAYMENT_GATEWAY_ERROR", msg);
  }

  if (!res.successful || !res.response?.paymentToken || !res.response?.paymentPageUrl) {
    throw new AppError(
      409,
      "SNAPPPAY_NOT_ELIGIBLE",
      res.errorData?.message || "SnappPay payment could not be initiated",
    );
  }
  return {
    paymentToken: res.response.paymentToken,
    paymentPageUrl: res.response.paymentPageUrl,
  };
}

export async function getSnappPayStatus(
  paymentToken: string,
  override?: Partial<SnappPayConfig>,
): Promise<{ status: SnappPayStatusValue; transactionId: string | null; amount: number | null }> {
  let res: SnappPayEnvelope<{ transactionId?: string; status?: string; amount?: number }>;
  try {
    res = await snappPayRequest(
      "GET",
      `/api/online/payment/v1/status?paymentToken=${encodeURIComponent(paymentToken)}`,
      { override },
    );
  } catch (error) {
    if (
      error instanceof SnappPayHttpError &&
      error.statusCode === 404 &&
      error.errorCode === SNAPPPAY_NOT_FOUND_ERROR_CODE
    ) {
      return { status: "NOT_FOUND", transactionId: null, amount: null };
    }
    const msg = error instanceof Error ? error.message : "SnappPay status query failed";
    throw new AppError(502, "PAYMENT_GATEWAY_ERROR", msg);
  }
  if (!res.successful || !res.response?.status) {
    throw new AppError(502, "PAYMENT_GATEWAY_ERROR", res.errorData?.message || "Invalid SnappPay status");
  }
  return {
    status: res.response.status.trim().toUpperCase(),
    transactionId: res.response.transactionId ?? null,
    amount: typeof res.response.amount === "number" ? res.response.amount : null,
  };
}

export async function verifySnappPayPayment(
  paymentToken: string,
  override?: Partial<SnappPayConfig>,
): Promise<{ ok: boolean; transactionId: string | null; ambiguous: boolean }> {
  try {
    const res = await snappPayRequest<{ transactionId?: string }>(
      "POST",
      "/api/online/payment/v1/verify",
      {
        body: { paymentToken },
        timeoutMs: VERIFY_TIMEOUT_MS,
        override,
      },
    );
    if (res.successful) {
      return { ok: true, transactionId: res.response?.transactionId ?? null, ambiguous: false };
    }
    return { ok: false, transactionId: null, ambiguous: false };
  } catch (error) {
    if (error instanceof SnappPayHttpError && error.kind === "api") {
      return { ok: false, transactionId: null, ambiguous: false };
    }
    return { ok: false, transactionId: null, ambiguous: true };
  }
}

export async function settleSnappPayPayment(
  paymentToken: string,
  override?: Partial<SnappPayConfig>,
): Promise<{ ok: boolean; transactionId: string | null }> {
  try {
    const res = await snappPayRequest<{ transactionId?: string }>(
      "POST",
      "/api/online/payment/v1/settle",
      { body: { paymentToken }, override },
    );
    return {
      ok: Boolean(res.successful),
      transactionId: res.response?.transactionId ?? null,
    };
  } catch {
    return { ok: false, transactionId: null };
  }
}

/**
 * Implements the mandatory verify/settle timeout & status-inquiry recovery state machine
 * documented in SnappPay REST API v2.1 pages 20-21.
 */
export async function verifyAndSettleSnappPay(
  paymentToken: string,
  override?: Partial<SnappPayConfig>,
): Promise<{ settled: boolean; status: SnappPayStatusValue; transactionId: string | null }> {
  const verifyRes = await verifySnappPayPayment(paymentToken, override);
  if (!verifyRes.ok) {
    if (!verifyRes.ambiguous) {
      return { settled: false, status: "FAILED", transactionId: null };
    }
    const statusRes = await getSnappPayStatus(paymentToken, override).catch(() => null);
    if (!statusRes) {
      return { settled: false, status: "PENDING", transactionId: null };
    }
    if (statusRes.status === "SETTLE") {
      return { settled: true, status: "SETTLE", transactionId: statusRes.transactionId };
    }
    if (statusRes.status === "PENDING") {
      const retryVerify = await verifySnappPayPayment(paymentToken, override);
      if (!retryVerify.ok) {
        return { settled: false, status: "PENDING", transactionId: statusRes.transactionId };
      }
    } else if (statusRes.status !== "VERIFY") {
      return { settled: false, status: statusRes.status, transactionId: statusRes.transactionId };
    }
  }

  const settleRes = await settleSnappPayPayment(paymentToken, override);
  if (settleRes.ok) {
    return { settled: true, status: "SETTLE", transactionId: settleRes.transactionId };
  }

  // Page 21: When Settle returns False or fails to respond, check Get Payment Status.
  const statusAfterSettle = await getSnappPayStatus(paymentToken, override).catch(() => null);
  if (!statusAfterSettle) {
    return { settled: false, status: "VERIFY", transactionId: null };
  }
  if (statusAfterSettle.status === "SETTLE") {
    return { settled: true, status: "SETTLE", transactionId: statusAfterSettle.transactionId };
  }
  if (statusAfterSettle.status === "VERIFY") {
    const retrySettle = await settleSnappPayPayment(paymentToken, override);
    if (retrySettle.ok) {
      return {
        settled: true,
        status: "SETTLE",
        transactionId: retrySettle.transactionId ?? statusAfterSettle.transactionId,
      };
    }
    return { settled: false, status: "VERIFY", transactionId: statusAfterSettle.transactionId };
  }
  return {
    settled: false,
    status: statusAfterSettle.status,
    transactionId: statusAfterSettle.transactionId,
  };
}

export async function cancelSnappPayPayment(
  paymentToken: string,
  override?: Partial<SnappPayConfig>,
): Promise<{ transactionId: string | null }> {
  let res: SnappPayEnvelope<{ transactionId?: string }>;
  try {
    res = await snappPayRequest("POST", "/api/online/payment/v1/cancel", {
      body: { paymentToken },
      override,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "SnappPay cancel failed";
    throw new AppError(502, "SNAPPPAY_CANCEL_FAILED", msg);
  }
  if (!res.successful) {
    throw new AppError(
      409,
      "SNAPPPAY_CANCEL_FAILED",
      res.errorData?.message || "SnappPay refused cancel request",
    );
  }
  return { transactionId: res.response?.transactionId ?? null };
}

export async function updateSnappPayPayment(
  input: SnappPayCartPayload & { paymentToken: string },
  override?: Partial<SnappPayConfig>,
): Promise<{ transactionId: string | null }> {
  let res: SnappPayEnvelope<{ transactionId?: string }>;
  try {
    res = await snappPayRequest("POST", "/api/online/payment/v1/update", {
      body: {
        amount: input.amount,
        cartList: input.cartList,
        discountAmount: input.discountAmount,
        externalSourceAmount: input.externalSourceAmount,
        paymentToken: input.paymentToken,
      },
      override,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "SnappPay update failed";
    throw new AppError(502, "SNAPPPAY_UPDATE_INVALID", msg);
  }
  if (!res.successful) {
    throw new AppError(
      409,
      "SNAPPPAY_UPDATE_INVALID",
      res.errorData?.message || "SnappPay refused order update request",
    );
  }
  return { transactionId: res.response?.transactionId ?? null };
}
