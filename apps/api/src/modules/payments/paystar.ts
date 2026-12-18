// PayStar (pardakht-yari) internet payment gateway.
// Reference: docs/paystar-gateway-reference-fa.md (official docs: docs.paystar.ir/docs/gateway).
//
// Flow: create() -> buyer pays on PayStar -> PayStar returns the buyer to
// /api/payments/paystar/callback -> we record the return fields and verify at once
// (PayStar refunds a transaction that is not verified within 10 minutes) -> deliver.
// A lost or ambiguous verify is settled later by the recovery job through inquiry().

import { createHmac } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { env } from "../../config/env";
import { getPaystarCredentials } from "../../lib/gatewayConfig";
import { lockOrder } from "../../lib/orderLock";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/httpError";

const REQUEST_TIMEOUT_MS = 15_000;
export const PAYSTAR_MIN_IRR = 100_000;
export const PAYSTAR_MAX_IRR = 500_000_000;

const REF_NUM = /^[A-Za-z0-9_-]{1,100}$/;
const TRACKING_CODE = /^[A-Za-z0-9_-]{1,64}$/;
const CARD_NUMBER = /^[0-9*]{6,19}$/;
const TRANSACTION_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function isPaystarRefNum(value: string): boolean {
  return REF_NUM.test(value);
}

export function paystarCallbackUrl(): string {
  return `${env.WEB_BASE_URL.replace(/\/$/, "")}/api/payments/paystar/callback`;
}

function baseUrl(): string {
  return env.PAYSTAR_BASE_URL.replace(/\/$/, "");
}

/** Hex HMAC-SHA512 of the `#`-joined fields, as PayStar defines for create and verify. */
export function paystarSign(signKey: string, parts: (string | number)[]): string {
  return createHmac("sha512", signKey).update(parts.join("#"), "utf8").digest("hex");
}

/** Order amounts are stored in IRR or IRT (toman); PayStar takes whole rials. */
export function paystarAmountIrr(amount: number, currency: string): number {
  let irr: number;
  if (currency === "IRR") irr = amount;
  else if (currency === "IRT") irr = amount * 10;
  else throw new AppError(400, "UNSUPPORTED_CURRENCY", "Unsupported payment currency");
  if (!Number.isSafeInteger(irr) || irr <= 0)
    throw new AppError(400, "INVALID_PAYMENT_AMOUNT", "Amount must be a whole positive rial value");
  return irr;
}

async function credentials() {
  const creds = await getPaystarCredentials();
  if (!creds.gatewayId || !creds.signKey)
    throw new AppError(503, "PAYSTAR_NOT_CONFIGURED", "PayStar credentials are not configured");
  return creds;
}

type Envelope<T> = { status?: unknown; message?: unknown; data?: T };

async function paystarPost<T>(
  path: string,
  body: Record<string, unknown>,
  gatewayId: string,
): Promise<Envelope<T>> {
  let response: Response;
  try {
    response = await fetch(`${baseUrl()}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${gatewayId}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new AppError(502, "PAYMENT_GATEWAY_ERROR", "PayStar request failed or timed out");
  }
  // PayStar reports validation errors with a JSON body, sometimes on a 4xx status.
  const json = (await response.json().catch(() => null)) as Envelope<T> | null;
  if (!json || typeof json !== "object")
    throw new AppError(502, "PAYMENT_GATEWAY_ERROR", `PayStar returned HTTP ${response.status}`);
  if (json.status === "unauthenticated")
    throw new AppError(502, "PAYMENT_GATEWAY_ERROR", "PayStar rejected the gateway credentials");
  return json;
}

const code = (value: unknown) => (typeof value === "number" ? value : Number(value));

export async function createPaystarPayment(input: {
  orderId: string;
  amount: number;
  currency: string;
  description: string;
  callbackUrl: string;
}): Promise<{
  authority: string;
  redirectUrl: string;
  verificationContext: Record<string, string | boolean | number>;
}> {
  const { gatewayId, signKey } = await credentials();
  const amountIrr = paystarAmountIrr(input.amount, input.currency);
  if (amountIrr < PAYSTAR_MIN_IRR || amountIrr > PAYSTAR_MAX_IRR)
    throw new AppError(400, "INVALID_PAYMENT_AMOUNT", "Amount is outside PayStar's allowed range");
  if (!/^[A-Za-z0-9]{1,50}$/.test(input.orderId))
    throw new AppError(400, "INVALID_ORDER_ID", "Order id is not accepted by PayStar");
  const json = await paystarPost<{
    token?: unknown;
    ref_num?: unknown;
    order_id?: unknown;
    payment_amount?: unknown;
  }>(
    "/create",
    {
      amount: amountIrr,
      order_id: input.orderId,
      callback: input.callbackUrl,
      sign: paystarSign(signKey, [amountIrr, input.orderId, input.callbackUrl]),
      description: input.description.slice(0, 200),
    },
    gatewayId,
  );
  const token = typeof json.data?.token === "string" ? json.data.token : "";
  const refNum = typeof json.data?.ref_num === "string" ? json.data.ref_num : "";
  if (
    code(json.status) !== 1 ||
    !token ||
    !REF_NUM.test(refNum) ||
    String(json.data?.order_id ?? "") !== input.orderId
  )
    throw new AppError(502, "PAYMENT_INIT_FAILED", "Failed to initialize PayStar payment");
  const redirect = new URL(`${env.PAYSTAR_PAYMENT_BASE_URL.replace(/\/$/, "")}/payment`);
  redirect.searchParams.set("token", token);
  if (env.isProduction && redirect.protocol !== "https:")
    throw new AppError(502, "PAYMENT_INIT_FAILED", "Unsafe PayStar redirect URL");
  return {
    authority: refNum,
    redirectUrl: redirect.toString(),
    verificationContext: { paystar: true, amountIrr },
  };
}

type InquiryData = {
  ref_num?: unknown;
  order_id?: unknown;
  status?: unknown;
  payment_amount?: unknown;
  tracking_code?: unknown;
};

async function inquiry(refNum: string, gatewayId: string) {
  return paystarPost<InquiryData>("/inquiry", { ref_num: refNum }, gatewayId);
}

export type OnlineInquiryStatus =
  | "FAILED"
  | "REVERSED"
  | "PAID"
  | "VERIFIED"
  | "IN_BANK"
  | "INVALID_AUTHORITY";

/** Maps PayStar's transaction state onto the vocabulary the recovery job uses. */
export async function inquirePaystarPayment(refNum: string): Promise<OnlineInquiryStatus | null> {
  if (!REF_NUM.test(refNum)) return "INVALID_AUTHORITY";
  const { gatewayId } = await credentials();
  const json = await inquiry(refNum, gatewayId);
  if (code(json.status) === -5) return "INVALID_AUTHORITY";
  if (code(json.status) !== 1) return null;
  switch (json.data?.status) {
    case "INIT":
      return "IN_BANK";
    case "VERIFY_PENDING":
      return "PAID";
    case "SUCCEED":
      return "VERIFIED";
    case "FAILED":
    case "CANCELED":
    case "UNVERIFIED":
      return "FAILED";
    case "REVERSED":
      return "REVERSED";
    default:
      return null;
  }
}

type PaystarReturn = { status: string; cardNumber?: string; trackingCode?: string; at: string };

/**
 * Stores what PayStar sent back with the buyer. Verify signs card_number and
 * tracking_code from this return, so it must be saved before verification.
 * Returns the order id, or null when the reference does not belong to an open PayStar order.
 */
export async function recordPaystarReturn(input: {
  refNum: string;
  orderId: string;
  status: string;
  cardNumber: string;
  trackingCode: string;
  transactionId: string;
}): Promise<string | null> {
  if (!REF_NUM.test(input.refNum)) return null;
  const order = await prisma.order.findUnique({
    where: { paymentAuthority: input.refNum },
    select: { id: true, paymentProvider: true },
  });
  if (!order || order.paymentProvider !== "PAYSTAR") return null;
  if (input.orderId && input.orderId !== order.id) return null;
  const saved: PaystarReturn = {
    status: input.status.slice(0, 8),
    ...(CARD_NUMBER.test(input.cardNumber) ? { cardNumber: input.cardNumber } : {}),
    ...(TRACKING_CODE.test(input.trackingCode) ? { trackingCode: input.trackingCode } : {}),
    at: new Date().toISOString(),
  };
  await prisma.$transaction(async (tx) => {
    await lockOrder(tx, order.id);
    const current = await tx.order.findUniqueOrThrow({
      where: { id: order.id },
      select: { paymentStatus: true, paidAt: true, paymentMetadata: true },
    });
    if (current.paidAt || !["PENDING", "FAILED", "EXPIRED"].includes(current.paymentStatus)) return;
    const metadata = (current.paymentMetadata as Prisma.JsonObject | null) ?? {};
    await tx.order.update({
      where: { id: order.id },
      data: {
        paymentMetadata: {
          ...metadata,
          paystarReturn: {
            ...saved,
            ...(TRANSACTION_ID.test(input.transactionId)
              ? { transactionId: input.transactionId }
              : {}),
          },
        },
      },
    });
  });
  return order.id;
}

/**
 * Confirms a PayStar payment for the stored order amount. A definite "not paid" returns
 * success=false; an answer that cannot be known yet throws, so the order stays open for
 * the recovery job instead of being marked failed.
 */
export async function verifyPaystarPayment(input: {
  authority: string;
  amount: number;
  currency: string;
  verificationContext?: unknown;
}): Promise<{ success: boolean; refId: string | null }> {
  if (!REF_NUM.test(input.authority)) return { success: false, refId: null };
  const order = await prisma.order.findUnique({
    where: { paymentAuthority: input.authority },
    select: { id: true, paymentMetadata: true },
  });
  const invoice = order
    ? null
    : await prisma.customInvoice.findUnique({
        where: { paymentAuthority: input.authority },
        select: { id: true, paymentMetadata: true },
      });
  const topup =
    order || invoice
      ? null
      : await prisma.walletTopup.findUnique({
          where: { paymentAuthority: input.authority },
          select: { id: true, paymentMetadata: true },
        });
  const target = order ?? invoice ?? topup;
  if (!target) return { success: false, refId: null };
  const metadata = (target.paymentMetadata as Prisma.JsonObject | null) ?? {};
  const context =
    input.verificationContext && typeof input.verificationContext === "object"
      ? (input.verificationContext as Record<string, unknown>)
      : {};
  const savedIrr = context.amountIrr ?? metadata.amountIrr;
  const amountIrr =
    typeof savedIrr === "number" && Number.isSafeInteger(savedIrr) && savedIrr > 0
      ? savedIrr
      : paystarAmountIrr(input.amount, input.currency);
  const { gatewayId, signKey } = await credentials();
  const returned = metadata.paystarReturn as Partial<PaystarReturn> | undefined;

  if (returned?.cardNumber && returned.trackingCode) {
    const json = await paystarPost<{ price?: unknown; ref_num?: unknown }>(
      "/verify",
      {
        ref_num: input.authority,
        amount: amountIrr,
        sign: paystarSign(signKey, [
          amountIrr,
          input.authority,
          returned.cardNumber,
          returned.trackingCode,
        ]),
      },
      gatewayId,
    );
    if (code(json.status) === 1) {
      const refMatches =
        json.data?.ref_num === undefined || String(json.data.ref_num) === input.authority;
      if (Number(json.data?.price) === amountIrr && refMatches)
        return { success: true, refId: returned.trackingCode };
      return { success: false, refId: null };
    }
    // -6 (already verified) and every other answer are settled by the transaction state.
  }

  const state = await inquiry(input.authority, gatewayId);
  if (code(state.status) === -5) return { success: false, refId: null };
  if (code(state.status) !== 1)
    throw new AppError(502, "PAYMENT_GATEWAY_ERROR", "PayStar inquiry failed");
  const data = state.data ?? {};
  switch (data.status) {
    case "SUCCEED": {
      const paid = Number(data.payment_amount);
      if (
        String(data.order_id ?? "") !== target.id ||
        (data.ref_num !== undefined && String(data.ref_num) !== input.authority) ||
        !Number.isFinite(paid) ||
        paid < amountIrr
      )
        return { success: false, refId: null };
      const tracking =
        typeof data.tracking_code === "string" && data.tracking_code
          ? data.tracking_code
          : input.authority;
      return { success: true, refId: tracking };
    }
    case "VERIFY_PENDING":
      // Paid but not verified, and we hold no usable return data (or verify was refused).
      // PayStar refunds it if it stays unverified; keep the order open until then.
      throw new AppError(409, "PAYMENT_UNCONFIRMED", "PayStar payment is awaiting verification");
    case "INIT":
    case "FAILED":
    case "CANCELED":
    case "UNVERIFIED":
    case "REVERSED":
      return { success: false, refId: null };
    default:
      throw new AppError(502, "PAYMENT_GATEWAY_ERROR", "Unknown PayStar transaction state");
  }
}
