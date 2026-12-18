import type { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/httpError";
import { inquireOnlinePayment } from "../payments/provider";
import { getSnappPayStatus, verifyAndSettleSnappPay } from "../payments/snapppay";
import { cancelPendingOnlineOrder, expireOnlineCartOrder } from "./cart-state";
import { handleSnappPayCallback, verifyAndDeliver } from "./orders.service";

// Before an unpaid online session is released (customer cancel or a fresh checkout
// attempt), ask the gateway what happened to it. A paid session is delivered instead,
// and a session the gateway cannot account for is kept for the recovery job.

type Session = {
  id: string;
  paymentProvider: string | null;
  paymentAuthority: string | null;
  paymentMetadata: Prisma.JsonValue;
  paymentStatus: string;
  paidAt: Date | null;
  paymentRefId: string | null;
};

const inProgress = () =>
  new AppError(409, "PAYMENT_IN_PROGRESS", "This payment is still open at the gateway");
const unconfirmed = () =>
  new AppError(
    409,
    "PAYMENT_UNCONFIRMED",
    "The gateway could not confirm this payment yet; try again in a few minutes",
  );

async function checkSession(order: Session, supplier: boolean): Promise<void> {
  if (
    order.paidAt ||
    order.paymentRefId ||
    !["PENDING", "FAILED"].includes(order.paymentStatus) ||
    !order.paymentAuthority
  )
    return;
  const metadata = order.paymentMetadata as Prisma.JsonObject | null;
  if (order.paymentProvider === "DIGIPAY") {
    // DigiPay has no inquiry call here; a session that came back with a tracking code
    // (or is already under review) may hold a real charge.
    if (metadata?.paymentReviewRequired === true || metadata?.digipayTracking) throw unconfirmed();
    return;
  }
  if (order.paymentProvider === "SNAPPPAY") {
    const statusRes = await getSnappPayStatus(order.paymentAuthority).catch(() => null);
    if (!statusRes) throw unconfirmed();
    if (
      statusRes.status === "CANCEL" ||
      statusRes.status === "REVERT" ||
      statusRes.status === "NOT_FOUND"
    )
      return;
    if (statusRes.status === "SETTLE" || statusRes.status === "VERIFY") {
      if (!supplier) {
        if (statusRes.status === "VERIFY") {
          await verifyAndSettleSnappPay(order.paymentAuthority).catch(() => null);
        }
        const snappTxId =
          typeof metadata?.snapppayTransactionId === "string"
            ? metadata.snapppayTransactionId
            : null;
        await (
          snappTxId
            ? handleSnappPayCallback({ transactionId: snappTxId, state: "OK" })
            : verifyAndDeliver(order.paymentAuthority, "OK")
        ).catch(() => null);
      }
      throw new AppError(409, "ORDER_ALREADY_PAID", "This order has already been paid");
    }
    if (statusRes.status === "PENDING") {
      const expiresAtMs =
        typeof metadata?.cartExpiresAt === "string" ? Date.parse(metadata.cartExpiresAt) : NaN;
      if (Number.isFinite(expiresAtMs) && expiresAtMs <= Date.now()) return;
      throw inProgress();
    }
    throw unconfirmed();
  }
  if (order.paymentProvider !== "ZARINPAL" && order.paymentProvider !== "PAYSTAR") return;
  const context = supplier ? metadata?.verificationContext : metadata;
  const status = await inquireOnlinePayment(
    order.paymentProvider,
    order.paymentAuthority,
    context,
  ).catch(() => null);
  if (status === "FAILED" || status === "REVERSED" || status === "INVALID_AUTHORITY") return;
  if (status === "PAID" || status === "VERIFIED") {
    // Supplier sessions are completed by the payment recovery job (it owns the quote).
    if (!supplier) await verifyAndDeliver(order.paymentAuthority, "OK").catch(() => null);
    throw new AppError(409, "ORDER_ALREADY_PAID", "This order has already been paid");
  }
  throw status === "IN_BANK" ? inProgress() : unconfirmed();
}

const sessionSelect = {
  id: true,
  userId: true,
  paymentProvider: true,
  paymentAuthority: true,
  paymentMetadata: true,
  paymentStatus: true,
  paidAt: true,
  paymentRefId: true,
  supplierCheckoutQuotes: { select: { id: true }, take: 1 },
} as const;

export async function cancelOnlineOrder(userId: string, orderId: string) {
  const order = await prisma.order.findFirst({
    where: { id: orderId, userId },
    select: sessionSelect,
  });
  if (!order) throw new AppError(404, "NOT_FOUND", "Order not found");
  await checkSession(order, order.supplierCheckoutQuotes.length > 0);
  // The cancel re-checks the session state under the order lock.
  return cancelPendingOnlineOrder(userId, orderId);
}

/** Releases a FAILED internal cart session that the gateway confirms was not paid. */
export async function releaseFailedCartSession(userId: string, lineIds: string[]) {
  const line = await prisma.cartLine.findFirst({
    where: { id: { in: lineIds }, userId, orderId: { not: null } },
    select: { orderId: true },
  });
  if (!line?.orderId) return;
  const order = await prisma.order.findFirst({
    where: { id: line.orderId, userId, paymentStatus: "FAILED" },
    select: sessionSelect,
  });
  const metadata = order?.paymentMetadata as Prisma.JsonObject | null | undefined;
  if (!order || order.supplierCheckoutQuotes.length || metadata?.cartStockHeld !== true) return;
  await checkSession(order, false);
  await expireOnlineCartOrder(order.id, order.paymentAuthority, [
    "ZARINPAL",
    "PAYSTAR",
    "MANUAL",
    "DIGIPAY",
    "SNAPPPAY",
  ]);
}
