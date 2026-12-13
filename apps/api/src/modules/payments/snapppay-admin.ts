import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { auditActorFromReq, writeAuditLog } from "../../lib/audit";
import { queueOrderEmail } from "../../lib/mailer";
import { lockOrder } from "../../lib/orderLock";
import { prisma } from "../../lib/prisma";
import { validate } from "../../middleware/validate";
import { AppError } from "../../utils/httpError";
import { invalidateCatalogCache } from "../catalog/catalog.service";
import { releaseOrderDiscountRedemptions } from "../orders/discount-codes";
import {
  cancelSnappPayPayment,
  getSnappPayStatus,
  updateSnappPayPayment,
  type SnappPayCartPayload,
} from "./snapppay";

const idParamSchema = z
  .object({ id: z.string().trim().min(1).max(100) })
  .strict();

const cancelSchema = z
  .object({
    confirm: z.literal(true),
  })
  .strict();

const updateSchema = z
  .object({
    confirm: z.literal(true),
    removeItemIds: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
    removeQuantities: z
      .record(z.string().trim().min(1).max(100), z.coerce.number().int().min(1).max(20))
      .optional(),
    additionalDiscountToman: z.coerce.number().int().min(0).max(500_000_000).optional(),
  })
  .strict()
  .refine(
    (v) =>
      (v.removeItemIds && v.removeItemIds.length > 0) ||
      (v.removeQuantities && Object.keys(v.removeQuantities).length > 0) ||
      (v.additionalDiscountToman ?? 0) > 0,
    "Select at least one item to remove, reduce a quantity, or enter a positive discount reduction",
  );

const sessionOnly: RequestHandler = (req, _res, next) => {
  if (req.authMethod === "api-key") {
    next(new AppError(403, "FORBIDDEN", "Administrator session required"));
    return;
  }
  next();
};

function readSnappPayload(metadata: Prisma.JsonObject | null): SnappPayCartPayload | null {
  const raw = metadata?.snapppayPayload;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.cartList) || typeof obj.amount !== "number") return null;
  return raw as unknown as SnappPayCartPayload;
}

function readSnappItemMap(metadata: Prisma.JsonObject | null): Record<string, number> | null {
  const raw = metadata?.snapppayItemMap;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const map: Record<string, number> = {};
  for (const [orderItemId, snappId] of Object.entries(raw)) {
    if (typeof snappId !== "number" || !Number.isSafeInteger(snappId)) return null;
    map[orderItemId] = snappId;
  }
  return map;
}

export const snapppayAdminRouter = Router();

snapppayAdminRouter.get(
  "/:id/snapppay/status",
  // The response carries the live paymentToken: like cancel/update, session only.
  sessionOnly,
  validate({ params: idParamSchema }),
  async (req, res) => {
    const orderId = String(req.params.id);
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        paymentProvider: true,
        paymentStatus: true,
        paymentAuthority: true,
        paymentMetadata: true,
        totalAmount: true,
      },
    });
    if (!order || order.paymentProvider !== "SNAPPPAY") {
      throw new AppError(404, "NOT_FOUND", "SnappPay order not found");
    }
    const metadata = (order.paymentMetadata as Prisma.JsonObject | null) ?? {};
    const paymentToken = order.paymentAuthority;
    const transactionId =
      typeof metadata.snapppayTransactionId === "string" ? metadata.snapppayTransactionId : null;
    const gateway = paymentToken
      ? await getSnappPayStatus(paymentToken).catch((error) => ({
          status: "UNAVAILABLE",
          transactionId,
          amount: null,
          error: error instanceof Error ? error.message : "Status unavailable",
        }))
      : null;
    res.json({
      paymentToken,
      transactionId,
      localStatus: order.paymentStatus,
      snapppayStatus: typeof metadata.snapppayStatus === "string" ? metadata.snapppayStatus : null,
      amountIrr: Math.round(Number(order.totalAmount)),
      gateway,
      payload: readSnappPayload(metadata),
      itemMap: readSnappItemMap(metadata),
    });
  },
);

snapppayAdminRouter.post(
  "/:id/snapppay/cancel",
  sessionOnly,
  validate({ params: idParamSchema, body: cancelSchema }),
  async (req, res) => {
    const orderId = String(req.params.id);
    const actor = auditActorFromReq(req);

    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        paymentProvider: true,
        paymentStatus: true,
        paymentAuthority: true,
        paymentMetadata: true,
      },
    });
    if (!order || order.paymentProvider !== "SNAPPPAY" || !order.paymentAuthority) {
      throw new AppError(404, "NOT_FOUND", "SnappPay order not found");
    }
    if (!["PAID", "PAID_PENDING_FULFILLMENT"].includes(order.paymentStatus)) {
      throw new AppError(409, "SNAPPPAY_CANCEL_FAILED", "Only settled SnappPay orders can be cancelled");
    }

    try {
      await cancelSnappPayPayment(order.paymentAuthority);
    } catch (error) {
      // A timeout can hide an applied cancel, and a retry after a failed database write is
      // refused by SnappPay as already cancelled. Only Get Payment Status decides.
      const probed = await getSnappPayStatus(order.paymentAuthority).catch(() => null);
      if (probed?.status !== "CANCEL" && probed?.status !== "REVERT") throw error;
    }

    const updated = await prisma.$transaction(async (tx) => {
      await lockOrder(tx, orderId);
      const current = await tx.order.findUniqueOrThrow({
        where: { id: orderId },
        include: { items: true },
      });
      if (current.paymentStatus === "REFUNDED") {
        return { order: current, released: 0 };
      }
      const released = await tx.inventoryItem.updateMany({
        where: { orderItem: { orderId }, status: "RESERVED" },
        data: { status: "AVAILABLE", orderItemId: null },
      });
      const now = new Date();
      const openItemIds = current.items
        .filter((item) => item.refundedAmount.lt(item.lineTotal))
        .map((item) => item.id);
      for (const item of current.items) {
        if (item.refundedAmount.lt(item.lineTotal)) {
          await tx.orderItem.update({
            where: { id: item.id },
            data: { refundedAmount: item.lineTotal, refundedAt: now },
          });
        }
      }
      const curMeta = (current.paymentMetadata as Prisma.JsonObject | null) ?? {};
      const row = await tx.order.update({
        where: { id: orderId },
        data: {
          paymentStatus: "REFUNDED",
          paymentMetadata: { ...curMeta, snapppayStatus: "CANCEL" },
        },
      });
      await releaseOrderDiscountRedemptions(tx, [orderId]);
      // SnappPay returns the whole remaining amount to the customer.
      const refund = await tx.orderRefund.create({
        data: {
          orderId,
          userId: current.userId,
          amountIrr: current.totalAmount,
          destination: "GATEWAY",
          reference: current.paymentRefId,
          reason: "SnappPay cancel",
          itemIds: openItemIds,
          actorId: actor.actorId,
          idempotencyKey: `snapppay-cancel:${orderId}`,
        },
      });
      await queueOrderEmail(tx, orderId, "ORDER_REFUNDED", refund.id);
      await writeAuditLog(tx, {
        actor,
        action: "order.snapppay.cancel",
        entityType: "order",
        entityId: orderId,
        before: { paymentStatus: current.paymentStatus, totalAmount: Number(current.totalAmount) },
        after: { paymentStatus: row.paymentStatus, snapppayStatus: "CANCEL" },
      });
      return { order: row, released: released.count };
    });

    if (updated.released > 0) invalidateCatalogCache();
    res.json({ ok: true, paymentStatus: updated.order.paymentStatus });
  },
);

snapppayAdminRouter.post(
  "/:id/snapppay/update",
  sessionOnly,
  validate({ params: idParamSchema, body: updateSchema }),
  async (req, res) => {
    const orderId = String(req.params.id);
    const body = req.body as z.infer<typeof updateSchema>;
    const actor = auditActorFromReq(req);

    // The order row stays locked across the gateway call so two concurrent admin updates
    // cannot both compute from the same stale amount and leave SnappPay and the database apart.
    const { releasedCount, newAmountIrr, nextPayload } = await prisma.$transaction(
      async (tx) => {
        await lockOrder(tx, orderId);
        const order = await tx.order.findUnique({
          where: { id: orderId },
          include: { items: true },
        });
        if (!order || order.paymentProvider !== "SNAPPPAY" || !order.paymentAuthority) {
          throw new AppError(404, "NOT_FOUND", "SnappPay order not found");
        }
        if (!["PAID", "PAID_PENDING_FULFILLMENT"].includes(order.paymentStatus)) {
          throw new AppError(
            409,
            "SNAPPPAY_UPDATE_INVALID",
            "Only settled SnappPay orders can be updated",
          );
        }

        const metadata = (order.paymentMetadata as Prisma.JsonObject | null) ?? {};
        const currentPayload = readSnappPayload(metadata);
        const currentCart = currentPayload?.cartList[0];
        const itemMap = readSnappItemMap(metadata);
        if (!currentPayload || !currentCart || !currentCart.cartItems.length || !itemMap) {
          throw new AppError(
            409,
            "SNAPPPAY_UPDATE_INVALID",
            "Missing SnappPay cart payload on order",
          );
        }

        const removeSet = new Set(body.removeItemIds ?? []);
        const removeQtyMap = body.removeQuantities ?? {};
        const activeItems = order.items.filter((item) => item.refundedAmount.lt(item.lineTotal));
        const activeIds = new Set(activeItems.map((item) => item.id));
        if (
          [...removeSet].some((id) => !activeIds.has(id)) ||
          Object.keys(removeQtyMap).some((id) => !activeIds.has(id))
        ) {
          throw new AppError(
            400,
            "SNAPPPAY_UPDATE_INVALID",
            "Invalid or already refunded item selected",
          );
        }

        const survivingCartItems: SnappPayCartPayload["cartList"][number]["cartItems"] = [];
        const fullRemovals: typeof activeItems = [];
        const partialUpdates: { item: (typeof activeItems)[number]; deltaIrr: number; unitsToRemove: number }[] = [];
        let removedNetIrr = 0;

        for (const item of activeItems) {
          const snappId = itemMap[item.id];
          const entry =
            snappId !== undefined
              ? currentCart.cartItems.find((candidate) => candidate.id === snappId)
              : undefined;
          if (snappId === undefined || !entry) {
            throw new AppError(
              409,
              "SNAPPPAY_UPDATE_INVALID",
              "SnappPay cart does not match the order items",
            );
          }
          const unitsToRemove = removeSet.has(item.id)
            ? entry.count
            : (removeQtyMap[item.id] ?? 0);
          if (unitsToRemove < 0 || unitsToRemove > entry.count) {
            throw new AppError(
              400,
              "SNAPPPAY_UPDATE_INVALID",
              "Cannot remove more units than remain on the order item",
            );
          }
          const remainingNetIrr = Math.round(Number(item.lineTotal) - Number(item.refundedAmount));
          if (unitsToRemove === 0) {
            survivingCartItems.push(entry);
          } else if (unitsToRemove < entry.count) {
            const unitNetIrr = Math.round(remainingNetIrr / entry.count);
            const deltaIrr = Math.min(remainingNetIrr - 10, unitNetIrr * unitsToRemove);
            survivingCartItems.push({ ...entry, count: entry.count - unitsToRemove });
            partialUpdates.push({ item, deltaIrr, unitsToRemove });
            removedNetIrr += deltaIrr;
          } else {
            fullRemovals.push(item);
            removedNetIrr += remainingNetIrr;
          }
        }

        if (!survivingCartItems.length) {
          throw new AppError(
            409,
            "SNAPPPAY_UPDATE_INVALID",
            "At least one item must remain; use cancel to refund the full order",
          );
        }

        const extraReductionIrr = Math.round((body.additionalDiscountToman ?? 0) * 10);
        const currentAmountIrr = Math.round(Number(order.totalAmount));
        const amountIrr = currentAmountIrr - removedNetIrr - extraReductionIrr;

        if (!Number.isSafeInteger(amountIrr) || amountIrr <= 0 || amountIrr >= currentAmountIrr) {
          throw new AppError(
            409,
            "SNAPPPAY_UPDATE_INVALID",
            "Updated SnappPay amount must be positive and strictly less than current order amount",
          );
        }

        const newCartTotalIrr = survivingCartItems.reduce(
          (sum, entry) => sum + entry.amount * entry.count,
          0,
        );
        const newDiscountAmountIrr = newCartTotalIrr - amountIrr;
        if (!Number.isSafeInteger(newDiscountAmountIrr) || newDiscountAmountIrr < 0) {
          throw new AppError(
            409,
            "SNAPPPAY_UPDATE_INVALID",
            "Cannot lower item subtotal below remaining payable amount",
          );
        }

        const payload: SnappPayCartPayload = {
          amount: amountIrr,
          cartList: [
            {
              cartId: currentCart.cartId,
              cartItems: survivingCartItems,
              isShipmentIncluded: true,
              isTaxIncluded: true,
              shippingAmount: 0,
              taxAmount: 0,
              totalAmount: newCartTotalIrr,
            },
          ],
          discountAmount: newDiscountAmountIrr,
          externalSourceAmount: 0,
        };

        // A gateway refusal throws here and rolls back without touching the order. A lost
        // response may hide an applied update (or one applied before a failed database
        // write): continue only when Get Payment Status already shows this amount.
        try {
          await updateSnappPayPayment({ ...payload, paymentToken: order.paymentAuthority });
        } catch (error) {
          const probed = await getSnappPayStatus(order.paymentAuthority).catch(() => null);
          if (probed?.status !== "SETTLE" || probed.amount !== amountIrr) throw error;
        }

        const now = new Date();
        let released = 0;
        if (fullRemovals.length) {
          const resRel = await tx.inventoryItem.updateMany({
            where: { orderItemId: { in: fullRemovals.map((i) => i.id) }, status: "RESERVED" },
            data: { status: "AVAILABLE", orderItemId: null },
          });
          released += resRel.count;
          for (const rm of fullRemovals) {
            await tx.orderItem.update({
              where: { id: rm.id },
              data: { refundedAmount: rm.lineTotal, refundedAt: now },
            });
          }
        }
        for (const partial of partialUpdates) {
          const reservedRows = await tx.inventoryItem.findMany({
            where: { orderItemId: partial.item.id, status: "RESERVED" },
            select: { id: true },
            take: partial.unitsToRemove,
          });
          if (reservedRows.length) {
            const rel = await tx.inventoryItem.updateMany({
              where: { id: { in: reservedRows.map((r) => r.id) }, status: "RESERVED" },
              data: { status: "AVAILABLE", orderItemId: null },
            });
            released += rel.count;
          }
          await tx.orderItem.update({
            where: { id: partial.item.id },
            data: {
              refundedAmount: partial.item.refundedAmount.add(partial.deltaIrr),
              refundedAt: now,
            },
          });
        }
        await tx.order.update({
          where: { id: orderId },
          data: {
            totalAmount: new Prisma.Decimal(amountIrr),
            paymentMetadata: {
              ...metadata,
              amountIrr,
              snapppayPayload: payload as unknown as Prisma.InputJsonValue,
              snapppayStatus: "SETTLE",
            },
          },
        });
        // The money SnappPay returns: removed lines/units plus any extra reduction. An extra
        // reduction stays an order-level entry (no items): a partial line refund would hide
        // that line's credentials from the customer.
        const touchedItems = [
          ...fullRemovals.map((item) => item.id),
          ...partialUpdates.map((p) => p.item.id),
        ];
        const refund = await tx.orderRefund.create({
          data: {
            orderId,
            userId: order.userId,
            amountIrr: new Prisma.Decimal(currentAmountIrr - amountIrr),
            destination: "GATEWAY",
            reference: order.paymentRefId,
            reason: touchedItems.length
              ? "SnappPay update: items/quantities reduced"
              : "SnappPay update: price reduced",
            itemIds: touchedItems,
            actorId: actor.actorId,
            idempotencyKey: `snapppay-update:${orderId}:${randomUUID()}`,
          },
        });
        await queueOrderEmail(tx, orderId, "ORDER_REFUNDED", refund.id);
        await writeAuditLog(tx, {
          actor,
          action: "order.snapppay.update",
          entityType: "order",
          entityId: orderId,
          before: { totalAmount: currentAmountIrr },
          after: {
            totalAmount: amountIrr,
            removedItemIds: fullRemovals.map((r) => r.id),
            removeQuantities: removeQtyMap,
            additionalDiscountIrr: extraReductionIrr,
          },
        });
        return { releasedCount: released, newAmountIrr: amountIrr, nextPayload: payload };
      },
      { maxWait: 10_000, timeout: 90_000 },
    );

    if (releasedCount > 0) invalidateCatalogCache();
    res.json({
      ok: true,
      totalAmount: newAmountIrr,
      payload: nextPayload,
    });
  },
);
