import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { env } from "../../config/env";
import { lockOrder } from "../../lib/orderLock";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/httpError";
import { readManualSupplier } from "./manual-payment";
import { queueOrderEmail } from "../../lib/mailer";
import { syncOrderStatusAfterItemResolution } from "./fulfillment";
import { manualUsesLiveWallet } from "./wallet-budget";

export const supplierAmount = z
  .string()
  .regex(/^\d{1,8}(\.\d{1,6})?$/)
  .refine((value) => new Prisma.Decimal(value).gt(0));
export async function requireAdminUser(tx: Pick<Prisma.TransactionClient, "user">, id: string) {
  if ((await tx.user.findUnique({ where: { id }, select: { role: true } }))?.role !== "ADMIN")
    throw new AppError(403, "FORBIDDEN", "Administrator required");
}
export async function requireManualAdmin(tx: Pick<Prisma.TransactionClient, "user">, id: string) {
  if (
    !env.SUPPLIER_MANUAL_APPROVAL ||
    (await tx.user.findUnique({ where: { id }, select: { role: true } }))?.role !== "ADMIN"
  )
    throw new AppError(403, "FORBIDDEN", "Administrator required");
}

export const PRECHECK_REVIEW = "PRECHECK_REVIEW";
export const AWAITING_STOCK = "AWAITING_STOCK";

export function isAwaitingSupplierStock(job: { state: string; result: Prisma.JsonValue }) {
  const { state, result } = job;
  return state === "REVIEW" && !!result && typeof result === "object" &&
    !Array.isArray(result) && result.reason === AWAITING_STOCK;
}
type RefundJob = {
  reference: string;
  supplier: string;
  state: string;
  chargedCost: Prisma.Decimal | null;
  supplierOrderId: string | null;
  result: Prisma.JsonValue;
};
// A refund is only safe once the supplier side is provably debit-free.
function refundBlocker(
  job: RefundJob,
  manual: boolean,
  heldReference: string | null | undefined,
): string | null {
  const allowed = manual
    ? ["AWAITING_FUNDS", "NO_CHARGE"]
    : ["AWAITING_FUNDS", "NO_CHARGE", "REVIEW"];
  if (!allowed.includes(job.state)) return "SUPPLIER_REFUND_UNAVAILABLE";
  const precheck =
    !!job.result &&
    typeof job.result === "object" &&
    !Array.isArray(job.result) &&
    job.result.reason === PRECHECK_REVIEW;
  if (
    job.chargedCost ||
    job.supplierOrderId ||
    heldReference === job.reference ||
    (job.state === "REVIEW" && !precheck)
  )
    return "SUPPLIER_DEBIT_UNRESOLVED";
  return null;
}

const operationalJobFilter = (): Prisma.SupplierFulfillmentWhereInput =>
  env.SUPPLIER_MANUAL_APPROVAL
    ? {
        OR: [
          { order: { paymentMetadata: { path: ["manualSupplier"], equals: true } } },
          {
            state: { in: ["AWAITING_FUNDS", "NO_CHARGE", "REVIEW", "UNCERTAIN"] },
            order: { paymentStatus: "PAID_PENDING_FULFILLMENT" },
          },
        ],
      }
    : {
        state: { in: ["AWAITING_FUNDS", "NO_CHARGE", "REVIEW", "UNCERTAIN"] },
        order: { paymentStatus: "PAID_PENDING_FULFILLMENT" },
      };

export async function manualSupplierJobs(orderId?: string, id?: string) {
  const rows = await prisma.supplierFulfillment.findMany({
    where: { id, orderId, ...operationalJobFilter() },
    select: {
      id: true,
      orderId: true,
      supplier: true,
      state: true,
      currency: true,
      maximumCost: true,
      reference: true,
      chargedCost: true,
      supplierOrderId: true,
      result: true,
      orderItem: {
        select: {
          lineTotal: true,
          refundedAmount: true,
          product: { select: { name: true } },
          plan: { select: { label: true } },
        },
      },
      order: {
        select: {
          totalAmount: true,
          paymentStatus: true,
          paymentMetadata: true,
          items: {
            select: {
              refundedAmount: true,
              product: { select: { name: true } },
              plan: { select: { label: true } },
            },
          },
        },
      },
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  const budgets = await prisma.supplierWalletBudget.findMany({
    select: { supplier: true, remainingAmount: true, activeReference: true },
  });
  return rows.map(
    ({ order, orderItem, reference, chargedCost, supplierOrderId, result, ...job }) => {
      const line = orderItem ?? (order.items.length === 1 ? order.items[0] : undefined);
      const held = budgets.find((budget) => budget.supplier === job.supplier)?.activeReference;
      return {
        ...job,
        state: isAwaitingSupplierStock({ ...job, result }) ? AWAITING_STOCK : job.state,
        refundable:
          order.paymentStatus === "PAID_PENDING_FULFILLMENT" &&
          !!line &&
          !line.refundedAmount.gt(0) &&
          !refundBlocker(
            { ...job, reference, chargedCost, supplierOrderId, result },
            !!readManualSupplier(order.paymentMetadata),
            held,
          ),
        amount: (orderItem?.lineTotal ?? order.totalAmount).toString(),
        product: orderItem?.product.name ?? order.items[0]?.product.name,
        plan: orderItem?.plan.label ?? order.items[0]?.plan.label,
        usesLiveWallet: manualUsesLiveWallet(job.supplier),
        remaining:
          budgets.find((budget) => budget.supplier === job.supplier)?.remainingAmount.toString() ??
          "0",
      };
    },
  );
}

export async function manualSupplierPendingCount() {
  const count = await prisma.supplierFulfillment.count({
    where: operationalJobFilter(),
  });
  return { enabled: true, count };
}

export async function recordSupplierFunding(
  id: string,
  adminId: string,
  amount: string,
  requestId: string,
) {
  const value = new Prisma.Decimal(supplierAmount.parse(amount));
  return prisma.$transaction(async (tx) => {
    await requireAdminUser(tx, adminId);
    const job = await tx.supplierFulfillment.findUniqueOrThrow({
      where: { id },
      include: { order: true },
    });
    await lockOrder(tx, job.orderId);
    const current = await tx.supplierFulfillment.findUniqueOrThrow({
      where: { id },
      include: { order: true },
    });
    if (
      current.state !== "AWAITING_FUNDS" ||
      current.order.paymentStatus !== "PAID_PENDING_FULFILLMENT" ||
      !current.order.paidAt
    )
      throw new AppError(409, "SUPPLIER_ORDER_INELIGIBLE", "Supplier order requires review");
    await tx.$queryRaw`SELECT supplier FROM supplier_wallet_budgets WHERE supplier = ${job.supplier} FOR UPDATE`;
    const budget = await tx.supplierWalletBudget.findUnique({ where: { supplier: job.supplier } });
    if (!budget || budget.activeReference || budget.currency !== job.currency)
      throw new AppError(
        409,
        "SUPPLIER_WALLET_UNAVAILABLE",
        "Supplier wallet is in use or unavailable",
      );
    const key = "supplierAudit.funding." + requestId;
    const evidence = JSON.stringify({ id, adminId, amount: value.toString() });
    const previous = await tx.siteSetting.findUnique({ where: { key } });
    if (previous) {
      if (previous.value !== evidence)
        throw new AppError(409, "FUNDING_CONFLICT", "Funding request already used");
      return { remaining: budget.remainingAmount.toString() };
    }
    await tx.siteSetting.create({ data: { key, value: evidence } });
    const saved = await tx.supplierWalletBudget.update({
      where: { supplier: job.supplier },
      data: {
        enabled: true,
        authorizedAmount: { increment: value },
        remainingAmount: { increment: value },
      },
    });
    return { remaining: saved.remainingAmount.toString() };
  });
}

export async function refundManualSupplier(id: string, adminId: string, tracking: string) {
  return prisma.$transaction(async (tx) => {
    await requireAdminUser(tx, adminId);
    const pointer = await tx.supplierFulfillment.findUniqueOrThrow({
      where: { id },
      select: { orderId: true },
    });
    await lockOrder(tx, pointer.orderId);
    const job = await tx.supplierFulfillment.findUniqueOrThrow({
      where: { id },
      include: {
        orderItem: true,
        order: { include: { items: true } },
      },
    });
    const item =
      job.orderItem ?? (job.order.items.length === 1 ? job.order.items[0] : undefined);
    // Lock the wallet row so a concurrent dispatch cannot re-reserve while we refund.
    await tx.$queryRaw`SELECT supplier FROM supplier_wallet_budgets WHERE supplier = ${job.supplier} FOR UPDATE`;
    const budget = await tx.supplierWalletBudget.findUnique({
      where: { supplier: job.supplier },
      select: { activeReference: true },
    });
    const blocker = refundBlocker(
      job,
      !!readManualSupplier(job.order.paymentMetadata),
      budget?.activeReference,
    );
    if (
      job.order.paymentStatus !== "PAID_PENDING_FULFILLMENT" ||
      !item ||
      item.refundedAmount.gt(0) ||
      blocker
    )
      throw new AppError(
        409,
        blocker ?? "SUPPLIER_REFUND_UNAVAILABLE",
        "Supplier debit must be resolved first",
      );
    await tx.siteSetting.create({
      data: {
        key: "supplierAudit." + randomUUID(),
        value: JSON.stringify({
          action: "refund",
          id,
          state: job.state,
          orderId: job.orderId,
          orderItemId: item.id,
          amount: item.lineTotal.toString(),
          adminId,
          tracking,
        }),
      },
    });
    await tx.orderItem.update({
      where: { id: item.id },
      data: { refundedAmount: item.lineTotal, refundedAt: new Date() },
    });
    await tx.supplierFulfillment.update({ where: { id }, data: { state: "REFUNDED" } });
    await syncOrderStatusAfterItemResolution(tx, job.orderId);
    await queueOrderEmail(
      tx,
      job.orderId,
      "ORDER_REFUNDED",
      job.order.items.length > 1 ? id : job.orderId,
    );
    return { state: "REFUNDED" };
  });
}
