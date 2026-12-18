// Admin order actions: gateway-checked cancel, gateway-verified payment confirmation,
// defective unit replacement, internal notes and per-order activity.
//
// Money rules: an admin never marks an online order paid by hand. "Check payment" asks
// the gateway and, only when it reports a paid session, runs the same verify-and-deliver
// path the gateway callback uses (amount and session are checked by the gateway).
// Cancelling is refused unless the gateway confirms the session was not paid.
import { Prisma } from "@prisma/client";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { auditActorFromReq, writeAuditLog } from "../../lib/audit";
import { lockOrder } from "../../lib/orderLock";
import { prisma } from "../../lib/prisma";
import { validate } from "../../middleware/validate";
import { AppError } from "../../utils/httpError";
import { invalidateCatalogCache } from "../catalog/catalog.service";
import { inquireOnlinePayment } from "../payments/provider";
import { getSnappPayStatus } from "../payments/snapppay";
import { queueOrderEmail } from "../../lib/mailer";
import { claimAvailableStock } from "./blu-stock";
import { expireCartOrders } from "./cart-state";
import { releaseOrderDiscountRedemptions } from "./discount-codes";
import { handleSnappPayCallback, verifyAndDeliver } from "./orders.service";

const idParams = z.object({ id: z.string().trim().min(1).max(100) }).strict();
const itemParams = z
  .object({ id: z.string().trim().min(1).max(100), itemId: z.string().trim().min(1).max(100) })
  .strict();
const reasonText = z.string().trim().min(3).max(300);
const cancelInput = z.object({ reason: reasonText }).strict();
const checkInput = z.object({}).strict();
const replaceInput = z
  .object({ inventoryItemId: z.string().trim().min(1).max(100), reason: reasonText })
  .strict();
const noteInput = z.object({ note: z.string().trim().max(2000).nullable() }).strict();
const refundInput = z
  .object({
    itemIds: z.array(z.string().trim().min(1).max(100)).min(1).max(50),
    destination: z.enum(["WALLET", "CARD"]),
    // Bank transfer tracking number for CARD refunds (the money moves outside the system).
    reference: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9/_-]{4,80}$/)
      .optional(),
    reason: reasonText,
    idempotencyKey: z.uuid(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.destination === "CARD" && !value.reference)
      ctx.addIssue({ code: "custom", path: ["reference"], message: "Card refunds need a reference" });
    if (value.destination === "WALLET" && value.reference)
      ctx.addIssue({ code: "custom", path: ["reference"], message: "Wallet refunds take no reference" });
    if (new Set(value.itemIds).size !== value.itemIds.length)
      ctx.addIssue({ code: "custom", path: ["itemIds"], message: "Duplicate item" });
  });

const sessionOnly: RequestHandler = (req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.authMethod === "api-key") {
    next(new AppError(403, "FORBIDDEN", "Administrator session required"));
    return;
  }
  next();
};

const paidAtGateway = () =>
  new AppError(
    409,
    "ORDER_PAID_AT_GATEWAY",
    "The gateway reports this payment as paid; use payment check instead of cancel",
  );
const unconfirmed = () =>
  new AppError(
    409,
    "PAYMENT_UNCONFIRMED",
    "The gateway could not confirm this payment was unpaid; try again later",
  );

type GatewayOutcome = "paid" | "unpaid" | "unknown";

async function gatewayOutcome(order: {
  paymentProvider: string | null;
  paymentAuthority: string | null;
  paymentMetadata: Prisma.JsonValue;
}): Promise<{ outcome: GatewayOutcome; status: string }> {
  const authority = order.paymentAuthority;
  if (!authority) return { outcome: "unpaid", status: "NO_SESSION" };
  if (order.paymentProvider === "ZARINPAL" || order.paymentProvider === "PAYSTAR") {
    const state = await inquireOnlinePayment(
      order.paymentProvider,
      authority,
      order.paymentMetadata,
    ).catch(() => null);
    if (state === "PAID" || state === "VERIFIED") return { outcome: "paid", status: state };
    if (state === "FAILED" || state === "REVERSED" || state === "INVALID_AUTHORITY")
      return { outcome: "unpaid", status: state };
    return { outcome: "unknown", status: state ?? "UNAVAILABLE" };
  }
  if (order.paymentProvider === "SNAPPPAY") {
    const res = await getSnappPayStatus(authority).catch(() => null);
    if (!res) return { outcome: "unknown", status: "UNAVAILABLE" };
    if (res.status === "SETTLE" || res.status === "VERIFY") return { outcome: "paid", status: res.status };
    if (res.status === "CANCEL" || res.status === "REVERT" || res.status === "NOT_FOUND")
      return { outcome: "unpaid", status: res.status };
    return { outcome: "unknown", status: res.status };
  }
  // The mock provider never moves real money.
  if (order.paymentProvider === "MANUAL") return { outcome: "unpaid", status: "MOCK" };
  // DigiPay and others have no inquiry call here.
  return { outcome: "unknown", status: "NO_INQUIRY" };
}

async function actorNames(ids: (string | null)[]) {
  const unique = [...new Set(ids.filter((v): v is string => !!v))];
  if (!unique.length) return new Map<string, string>();
  const rows = await prisma.user.findMany({
    where: { id: { in: unique } },
    select: { id: true, name: true },
  });
  return new Map(rows.map((row) => [row.id, row.name]));
}

export const adminOrderActionsRouter = Router();

adminOrderActionsRouter.post(
  "/:id/cancel",
  sessionOnly,
  validate({ params: idParams, body: cancelInput }),
  async (req, res) => {
    const id = String(req.params.id);
    const { reason } = req.body as z.infer<typeof cancelInput>;
    const actor = auditActorFromReq(req);
    const order = await prisma.order.findUnique({
      where: { id },
      select: {
        paymentStatus: true,
        paymentProvider: true,
        paymentAuthority: true,
        paymentMetadata: true,
        paidAt: true,
        paymentRefId: true,
        bluInvoiceKey: true,
        _count: {
          select: {
            supplierCheckoutQuotes: true,
            receipts: { where: { status: "PENDING" } },
          },
        },
      },
    });
    if (!order) throw new AppError(404, "NOT_FOUND", "Order not found");
    const cancellable = (o: { paymentStatus: string; paidAt: Date | null; paymentRefId: string | null }) =>
      !o.paidAt && !o.paymentRefId && ["PENDING", "FAILED", "REJECTED"].includes(o.paymentStatus);
    if (!cancellable(order) || order.bluInvoiceKey || order._count.supplierCheckoutQuotes > 0) {
      throw new AppError(409, "ORDER_CANNOT_CANCEL", "This order can no longer be cancelled here");
    }
    if (order._count.receipts > 0) {
      throw new AppError(
        409,
        "RECEIPT_PENDING_REVIEW",
        "Review the pending receipt before cancelling this order",
      );
    }
    // Ask the gateway before releasing stock: a paid session must be delivered, not cancelled.
    const gateway = await gatewayOutcome(order);
    if (gateway.outcome === "paid") throw paidAtGateway();
    if (gateway.outcome === "unknown") throw unconfirmed();

    const result = await prisma.$transaction(async (tx) => {
      await lockOrder(tx, id);
      const current = await tx.order.findUniqueOrThrow({ where: { id } });
      if (
        !cancellable(current) ||
        current.paymentAuthority !== order.paymentAuthority ||
        current.paymentProvider !== order.paymentProvider
      ) {
        throw new AppError(409, "ORDER_CANNOT_CANCEL", "This order changed; reload and try again");
      }
      const released = await expireCartOrders(tx, [id]);
      const metadata = (current.paymentMetadata as Prisma.JsonObject | null) ?? {};
      await tx.order.update({
        where: { id },
        data: {
          paymentMetadata: {
            ...metadata,
            adminCancel: {
              reason,
              actorId: actor.actorId ?? null,
              at: new Date().toISOString(),
              gatewayStatus: gateway.status,
            },
          },
        },
      });
      await writeAuditLog(tx, {
        actor,
        action: "order.admin_cancel",
        entityType: "order",
        entityId: id,
        before: { paymentStatus: current.paymentStatus },
        after: { paymentStatus: "EXPIRED", reason, gatewayStatus: gateway.status },
      });
      return { released };
    });
    if (result.released) invalidateCatalogCache();
    res.json({ paymentStatus: "EXPIRED", gatewayStatus: gateway.status });
  },
);

adminOrderActionsRouter.post(
  "/:id/check-payment",
  sessionOnly,
  validate({ params: idParams, body: checkInput }),
  async (req, res) => {
    const id = String(req.params.id);
    const actor = auditActorFromReq(req);
    const order = await prisma.order.findUnique({
      where: { id },
      select: {
        paymentStatus: true,
        paymentProvider: true,
        paymentAuthority: true,
        paymentMetadata: true,
        paidAt: true,
        _count: { select: { supplierCheckoutQuotes: true } },
      },
    });
    if (!order) throw new AppError(404, "NOT_FOUND", "Order not found");
    if (order.paidAt || !["PENDING", "FAILED", "EXPIRED"].includes(order.paymentStatus)) {
      throw new AppError(409, "ORDER_NOT_PENDING", "This order is not waiting for payment");
    }
    if (
      !order.paymentAuthority ||
      !["ZARINPAL", "PAYSTAR", "SNAPPPAY"].includes(order.paymentProvider ?? "") ||
      order._count.supplierCheckoutQuotes > 0
    ) {
      throw new AppError(
        409,
        "CHECK_NOT_SUPPORTED",
        "This order has no gateway session that can be checked here",
      );
    }

    const gateway = await gatewayOutcome(order);
    let result: "paid" | "pending" | "failed" | "not_paid" = "not_paid";
    if (gateway.outcome === "paid") {
      const metadata = (order.paymentMetadata as Prisma.JsonObject | null) ?? {};
      const outcome =
        order.paymentProvider === "SNAPPPAY"
          ? typeof metadata.snapppayTransactionId === "string"
            ? await handleSnappPayCallback({
                transactionId: metadata.snapppayTransactionId,
                state: "OK",
              })
            : null
          : await verifyAndDeliver(order.paymentAuthority, "OK");
      result = outcome?.status ?? "pending";
    }
    await writeAuditLog(prisma, {
      actor,
      action: "order.payment_check",
      entityType: "order",
      entityId: id,
      before: { paymentStatus: order.paymentStatus },
      after: { gatewayStatus: gateway.status, result },
    });
    const latest = await prisma.order.findUniqueOrThrow({
      where: { id },
      select: { paymentStatus: true },
    });
    res.json({ result, gatewayStatus: gateway.status, paymentStatus: latest.paymentStatus });
  },
);

adminOrderActionsRouter.post(
  "/:id/items/:itemId/replace",
  sessionOnly,
  validate({ params: itemParams, body: replaceInput }),
  async (req, res) => {
    const id = String(req.params.id);
    const itemId = String(req.params.itemId);
    const { inventoryItemId, reason } = req.body as z.infer<typeof replaceInput>;
    const actor = auditActorFromReq(req);
    const replaced = await prisma.$transaction(async (tx) => {
      await lockOrder(tx, id);
      const order = await tx.order.findUnique({
        where: { id },
        select: { paymentStatus: true },
      });
      if (!order) throw new AppError(404, "NOT_FOUND", "Order not found");
      if (order.paymentStatus !== "PAID") {
        throw new AppError(409, "ORDER_NOT_PAID", "Only delivered orders can have units replaced");
      }
      const item = await tx.orderItem.findFirst({
        where: { id: itemId, orderId: id },
        select: {
          id: true,
          planId: true,
          productId: true,
          refundedAt: true,
          refundedAmount: true,
        },
      });
      if (!item) throw new AppError(404, "NOT_FOUND", "Order item not found");
      // A refunded line gets no new credential: the customer would keep both.
      if (item.refundedAt || Number(item.refundedAmount) > 0) {
        throw new AppError(409, "ITEM_ALREADY_REFUNDED", "This item was refunded and cannot be replaced");
      }
      const unit = await tx.inventoryItem.findFirst({
        where: { id: inventoryItemId, orderItemId: item.id, status: "SOLD" },
        select: { id: true },
      });
      if (!unit) throw new AppError(404, "NOT_FOUND", "Delivered unit not found on this item");

      // The defective unit stays SOLD (never resold) and is detached from the order;
      // a fresh unit of the same plan is claimed. No stock rolls the whole change back.
      await tx.inventoryItem.update({ where: { id: unit.id }, data: { orderItemId: null } });
      const before = await tx.inventoryItem.findMany({
        where: { orderItemId: item.id },
        select: { id: true },
      });
      await claimAvailableStock(
        tx,
        { id: item.id, planId: item.planId, productId: item.productId, quantity: 1 },
        "SOLD",
      );
      const after = await tx.inventoryItem.findMany({
        where: { orderItemId: item.id },
        select: { id: true },
      });
      const known = new Set(before.map((row) => row.id));
      const fresh = after.find((row) => !known.has(row.id));
      if (!fresh) throw new AppError(409, "OUT_OF_STOCK", "No replacement unit available");
      await writeAuditLog(tx, {
        actor,
        action: "order.item_replace",
        entityType: "order",
        entityId: id,
        before: { orderItemId: item.id, inventoryItemId: unit.id },
        after: { orderItemId: item.id, inventoryItemId: fresh.id, reason },
      });
      return { oldUnitId: unit.id, newUnitId: fresh.id };
    });
    invalidateCatalogCache();
    res.json(replaced);
  },
);

adminOrderActionsRouter.patch(
  "/:id/note",
  sessionOnly,
  validate({ params: idParams, body: noteInput }),
  async (req, res) => {
    const id = String(req.params.id);
    const note = (req.body as z.infer<typeof noteInput>).note || null;
    const actor = auditActorFromReq(req);
    const saved = await prisma.$transaction(async (tx) => {
      const before = await tx.order.findUnique({ where: { id }, select: { adminNote: true } });
      if (!before) throw new AppError(404, "NOT_FOUND", "Order not found");
      const updated = await tx.order.update({
        where: { id },
        data: { adminNote: note },
        select: { adminNote: true },
      });
      await writeAuditLog(tx, {
        actor,
        action: "order.note.update",
        entityType: "order",
        entityId: id,
        before: { adminNote: before.adminNote },
        after: { adminNote: updated.adminNote },
      });
      return updated;
    });
    res.json({ adminNote: saved.adminNote });
  },
);

adminOrderActionsRouter.get(
  "/:id/activity",
  sessionOnly,
  validate({ params: idParams }),
  async (req, res) => {
    const id = String(req.params.id);
    const exists = await prisma.order.findUnique({ where: { id }, select: { id: true } });
    if (!exists) throw new AppError(404, "NOT_FOUND", "Order not found");
    const rows = await prisma.auditLog.findMany({
      where: { entityType: "order", entityId: id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 30,
      select: { id: true, action: true, actorId: true, actorType: true, after: true, createdAt: true },
    });
    const names = await actorNames(rows.map((row) => row.actorId));
    res.json({
      items: rows.map(({ actorId, ...row }) => ({
        ...row,
        actor: actorId ? { id: actorId, name: names.get(actorId) ?? null } : null,
      })),
    });
  },
);

const sameItems = (a: string[], b: string[]) =>
  a.length === b.length && [...a].sort().join("|") === [...b].sort().join("|");

adminOrderActionsRouter.post(
  "/:id/refund",
  sessionOnly,
  validate({ params: idParams, body: refundInput }),
  async (req, res) => {
    const id = String(req.params.id);
    const input = req.body as z.infer<typeof refundInput>;
    const reference = input.reference ?? null;
    const actor = auditActorFromReq(req);
    const run = () =>
      prisma.$transaction(async (tx) => {
        await lockOrder(tx, id);
        // A retried request (same key) returns the first result instead of paying twice.
        const existing = await tx.orderRefund.findUnique({
          where: { idempotencyKey: input.idempotencyKey },
        });
        if (existing) {
          if (
            existing.orderId !== id ||
            existing.destination !== input.destination ||
            existing.reference !== reference ||
            !sameItems(existing.itemIds, input.itemIds)
          )
            throw new AppError(409, "IDEMPOTENCY_KEY_REUSED", "This request key was used for another refund");
          const current = await tx.order.findUniqueOrThrow({
            where: { id },
            select: { paymentStatus: true },
          });
          return { refund: existing, paymentStatus: current.paymentStatus, replayed: true };
        }

        const order = await tx.order.findUnique({
          where: { id },
          include: { items: { include: { supplierFulfillment: { select: { id: true } } } } },
        });
        if (!order) throw new AppError(404, "NOT_FOUND", "Order not found");
        if (order.paymentStatus !== "PAID" || !order.paidAt || order.currency !== "IRR")
          throw new AppError(409, "ORDER_NOT_REFUNDABLE", "Only paid, delivered orders can be refunded here");
        if (order.paymentProvider === "SNAPPPAY")
          throw new AppError(
            409,
            "USE_SNAPPPAY_ACTIONS",
            "SnappPay orders are refunded through the SnappPay amount update or cancel",
          );
        const byId = new Map(order.items.map((item) => [item.id, item]));
        const lines = input.itemIds.map((itemId) => byId.get(itemId));
        if (lines.some((line) => !line)) throw new AppError(404, "NOT_FOUND", "Order item not found");
        const chosen = lines as NonNullable<(typeof lines)[number]>[];
        if (chosen.some((line) => line.supplierFulfillment))
          throw new AppError(
            409,
            "SUPPLIER_LINE",
            "Supplier lines are refunded from the supplier job tools",
          );
        if (chosen.some((line) => line.refundedAt || line.refundedAmount.gt(0)))
          throw new AppError(409, "ITEM_ALREADY_REFUNDED", "A selected line was already refunded");
        const amount = chosen.reduce((sum, line) => sum.add(line.lineTotal), new Prisma.Decimal(0));
        if (amount.lte(0)) throw new AppError(409, "NOTHING_TO_REFUND", "The selected lines were free");
        const refundedSoFar = order.items.reduce(
          (sum, item) => sum.add(item.refundedAmount),
          new Prisma.Decimal(0),
        );
        // Line totals add up to the paid amount, discount included; never pay back more.
        if (refundedSoFar.add(amount).gt(order.totalAmount))
          throw new AppError(409, "REFUND_EXCEEDS_PAID", "The refund would exceed the amount paid");

        const now = new Date();
        for (const line of chosen)
          await tx.orderItem.update({
            where: { id: line.id },
            data: { refundedAmount: line.lineTotal, refundedAt: now },
          });

        let walletTransactionId: string | null = null;
        if (input.destination === "WALLET") {
          await tx.$queryRaw`SELECT id FROM users WHERE id = ${order.userId} FOR UPDATE`;
          const user = await tx.user.update({
            where: { id: order.userId },
            data: { walletBalanceIrr: { increment: amount } },
            select: { walletBalanceIrr: true },
          });
          const entry = await tx.walletTransaction.create({
            data: {
              userId: order.userId,
              type: "REFUND",
              amountIrr: amount,
              balanceAfterIrr: user.walletBalanceIrr,
              orderId: id,
              actorId: actor.actorId,
              note: input.reason,
            },
          });
          walletTransactionId = entry.id;
        }

        const refundedIds = new Set(input.itemIds);
        const allRefunded = order.items.every(
          (item) => refundedIds.has(item.id) || item.refundedAmount.gt(0) || item.refundedAt,
        );
        if (allRefunded) {
          await tx.order.update({ where: { id }, data: { paymentStatus: "REFUNDED" } });
          await releaseOrderDiscountRedemptions(tx, [id]);
        }
        const refund = await tx.orderRefund.create({
          data: {
            orderId: id,
            userId: order.userId,
            amountIrr: amount,
            destination: input.destination,
            reference,
            reason: input.reason,
            itemIds: input.itemIds,
            actorId: actor.actorId,
            idempotencyKey: input.idempotencyKey,
            walletTransactionId,
          },
        });
        await writeAuditLog(tx, {
          actor,
          action: "order.refund",
          entityType: "order",
          entityId: id,
          before: { paymentStatus: order.paymentStatus },
          after: {
            refundId: refund.id,
            amountIrr: amount.toString(),
            destination: input.destination,
            reference,
            itemIds: input.itemIds,
            reason: input.reason,
            paymentStatus: allRefunded ? "REFUNDED" : order.paymentStatus,
          },
        });
        await queueOrderEmail(tx, id, "ORDER_REFUNDED", refund.id);
        return {
          refund,
          paymentStatus: allRefunded ? ("REFUNDED" as const) : order.paymentStatus,
          replayed: false,
        };
      });

    let result: Awaited<ReturnType<typeof run>>;
    try {
      result = await run();
    } catch (error) {
      // Two simultaneous requests with one key on different orders: the unique key wins once.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
        throw new AppError(409, "IDEMPOTENCY_KEY_REUSED", "This request key was used for another refund");
      throw error;
    }
    res.json({
      id: result.refund.id,
      amountIrr: Number(result.refund.amountIrr),
      destination: result.refund.destination,
      reference: result.refund.reference,
      paymentStatus: result.paymentStatus,
      replayed: result.replayed,
    });
  },
);

// ── Refund report: /admin/refunds ──────────────────────────────────────────
const reportQuery = z
  .object({
    from: z.iso.datetime().optional(),
    to: z.iso.datetime().optional(),
    destination: z.enum(["WALLET", "CARD", "GATEWAY"]).optional(),
    page: z.coerce.number().int().min(1).max(1000).default(1),
  })
  .strict();
const REPORT_PAGE_SIZE = 25;

export const adminRefundsRouter = Router();

adminRefundsRouter.get("/", sessionOnly, validate({ query: reportQuery }), async (_req, res) => {
  const query = res.locals.query as z.infer<typeof reportQuery>;
  const where: Prisma.OrderRefundWhereInput = {
    ...(query.destination ? { destination: query.destination } : {}),
    ...(query.from || query.to
      ? {
          createdAt: {
            ...(query.from ? { gte: new Date(query.from) } : {}),
            ...(query.to ? { lte: new Date(query.to) } : {}),
          },
        }
      : {}),
  };
  const [rows, total, sums] = await Promise.all([
    prisma.orderRefund.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (query.page - 1) * REPORT_PAGE_SIZE,
      take: REPORT_PAGE_SIZE,
      include: {
        order: { select: { id: true, totalAmount: true, paymentProvider: true, paymentStatus: true } },
        user: { select: { id: true, name: true, email: true, phone: true } },
      },
    }),
    prisma.orderRefund.count({ where }),
    prisma.orderRefund.groupBy({ by: ["destination"], where, _sum: { amountIrr: true } }),
  ]);
  const names = await actorNames(rows.map((row) => row.actorId));
  const sumOf = (destination: "WALLET" | "CARD" | "GATEWAY") =>
    Number(sums.find((row) => row.destination === destination)?._sum.amountIrr ?? 0);
  res.json({
    items: rows.map((row) => ({
      id: row.id,
      amountIrr: Number(row.amountIrr),
      destination: row.destination,
      reference: row.reference,
      reason: row.reason,
      itemCount: row.itemIds.length,
      createdAt: row.createdAt,
      order: { ...row.order, totalAmount: Number(row.order.totalAmount) },
      user: row.user,
      actor: row.actorId ? { id: row.actorId, name: names.get(row.actorId) ?? null } : null,
    })),
    pagination: {
      page: query.page,
      pageSize: REPORT_PAGE_SIZE,
      total,
      totalPages: Math.max(1, Math.ceil(total / REPORT_PAGE_SIZE)),
    },
    totals: { walletIrr: sumOf("WALLET"), cardIrr: sumOf("CARD"), gatewayIrr: sumOf("GATEWAY") },
  });
});
