import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { lockOrder } from "../../lib/orderLock";
import { queueOrderEmail } from "../../lib/mailer";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/httpError";
import { invalidateCatalogCache } from "../catalog/catalog.service";
import { requireAdminUser } from "../suppliers/manual-admin";
import { claimAvailableStock } from "./blu-stock";
import { releaseOrderDiscountRedemptions } from "./discount-codes";

// Paid internal-stock orders that could not be delivered automatically (stock ran out,
// a payment confirmed after the invoice expired, or a cancel raced a payment) need an
// explicit admin outcome: deliver from current stock, or record a completed refund.

export const refundTrackingSchema = z
  .object({
    tracking: z
      .string()
      .trim()
      .regex(/^[a-z0-9-]{4,80}$/i),
  })
  .strict();

async function lockedPendingOrder(tx: Prisma.TransactionClient, orderId: string, adminId: string) {
  await requireAdminUser(tx, adminId);
  await lockOrder(tx, orderId);
  const order = await tx.order.findUnique({
    where: { id: orderId },
    include: { items: true, supplierFulfillments: { select: { id: true } } },
  });
  if (!order) throw new AppError(404, "NOT_FOUND", "Order not found");
  if (
    order.paymentStatus !== "PAID_PENDING_FULFILLMENT" ||
    !order.paidAt ||
    !order.paymentRefId?.trim() ||
    // Supplier lines have their own debit-aware tools.
    order.supplierFulfillments.length ||
    !order.items.length ||
    order.items.some((item) => item.refundedAmount.gt(0))
  )
    throw new AppError(
      409,
      "ORDER_NOT_PENDING_FULFILLMENT",
      "Only paid internal orders awaiting fulfilment can be resolved here",
    );
  return order;
}

async function audit(tx: Prisma.TransactionClient, value: Record<string, unknown>) {
  await tx.siteSetting.create({
    data: { key: "orderAudit." + randomUUID(), value: JSON.stringify(value) },
  });
}

export async function deliverPendingOrder(orderId: string, adminId: string) {
  await prisma.$transaction(async (tx) => {
    const order = await lockedPendingOrder(tx, orderId, adminId);
    for (const item of order.items) {
      const held = await tx.inventoryItem.updateMany({
        where: { orderItemId: item.id, status: "RESERVED" },
        data: { status: "SOLD", soldAt: new Date() },
      });
      const sold = await tx.inventoryItem.count({
        where: { orderItemId: item.id, status: "SOLD" },
      });
      if (sold > item.quantity || held.count > item.quantity)
        throw new AppError(409, "INVALID_STOCK_HOLD", "The reserved stock requires review");
      if (sold < item.quantity)
        await claimAvailableStock(tx, { ...item, quantity: item.quantity - sold }, "SOLD");
    }
    // paidAt and the gateway reference stay as recorded at payment time.
    await tx.order.update({ where: { id: orderId }, data: { paymentStatus: "PAID" } });
    await queueOrderEmail(tx, orderId, "ORDER_DELIVERED");
    await audit(tx, { action: "deliver-pending", orderId, adminId });
  });
  invalidateCatalogCache();
  return { paymentStatus: "PAID" as const };
}

export async function refundPendingOrder(orderId: string, adminId: string, tracking: string) {
  await prisma.$transaction(async (tx) => {
    const order = await lockedPendingOrder(tx, orderId, adminId);
    const released = await tx.inventoryItem.updateMany({
      where: { orderItem: { orderId }, status: "RESERVED" },
      data: { status: "AVAILABLE", orderItemId: null },
    });
    if (await tx.inventoryItem.count({ where: { orderItem: { orderId }, status: "SOLD" } }))
      throw new AppError(409, "ORDER_PARTLY_DELIVERED", "Delivered items cannot be refunded here");
    const now = new Date();
    for (const item of order.items)
      await tx.orderItem.update({
        where: { id: item.id },
        data: { refundedAmount: item.lineTotal, refundedAt: now },
      });
    await tx.order.update({ where: { id: orderId }, data: { paymentStatus: "REFUNDED" } });
    await releaseOrderDiscountRedemptions(tx, [orderId]);
    await queueOrderEmail(tx, orderId, "ORDER_REFUNDED", orderId);
    await audit(tx, {
      action: "refund-pending",
      orderId,
      adminId,
      tracking,
      amount: order.totalAmount.toString(),
      releasedStock: released.count,
    });
  });
  invalidateCatalogCache();
  return { paymentStatus: "REFUNDED" as const };
}
