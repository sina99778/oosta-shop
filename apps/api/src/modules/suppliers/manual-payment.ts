import { Prisma, type Order, type Receipt } from "@prisma/client";
import { z } from "zod";
import { env } from "../../config/env";
import type { GatewayConfig } from "../../lib/gatewayConfig";
import { AppError } from "../../utils/httpError";
import { addOrderNotification } from "../orders/order-notifications";
import { readVariant, variantKey } from "./variant";
import { createHash } from "node:crypto";

const manualInvoice = z
  .object({
    manualSupplier: z.literal(true),
    quoteId: z.string().min(1).optional(),
    quoteIds: z.record(z.string().min(1), z.string().min(1)).optional(),
    number: z.string().regex(/^\d{16}$/),
    holder: z.string().trim().min(1),
    bank: z.string(),
    expiresAt: z.iso.datetime(),
    combinedCart: z.literal(true).optional(),
  })
  .refine((value) => !!value.quoteId || (value.quoteIds && Object.keys(value.quoteIds).length > 0));
export const readManualSupplier = (value: unknown) => manualInvoice.safeParse(value).data;
export function manualSupplierCardReady(gateway: GatewayConfig) {
  return (
    env.SUPPLIER_MANUAL_APPROVAL &&
    gateway.cardEnabled &&
    /^\d{16}$/.test(gateway.cardNumber) &&
    !!gateway.cardHolder.trim()
  );
}

// The caller holds the order lock. This evidence is also checked before dispatch.
export async function confirmManualSupplierPayment(
  tx: Prisma.TransactionClient,
  receipt: Pick<Receipt, "id" | "status" | "reference"> & { order: Order },
) {
  const { order } = receipt;
  const invoice = readManualSupplier(order.paymentMetadata);
  const [quotes, jobs, items] = await Promise.all([
    tx.supplierCheckoutQuote.findMany({
      where: { orderId: order.id },
      include: { user: { select: { role: true } } },
    }),
    tx.supplierFulfillment.findMany({ where: { orderId: order.id } }),
    tx.orderItem.findMany({
      where: { orderId: order.id },
      include: { plan: true, product: { select: { isActive: true } }, fulfilledItems: true },
    }),
  ]);
  const combined = !!invoice?.combinedCart;
  const allocated = items.reduce((sum, item) => sum.add(item.lineTotal), new Prisma.Decimal(0));
  const tracking = receipt.reference?.trim();
  const invalidBase =
    !env.SUPPLIER_MANUAL_APPROVAL ||
    !invoice ||
    !quotes.length ||
    !jobs.length ||
    !items.length ||
    (!combined && (items.length !== 1 || quotes.length !== 1 || jobs.length !== 1)) ||
    (combined && items.length < 2) ||
    order.paymentProvider !== "CARD_TO_CARD" ||
    order.bluInvoiceKey ||
    order.currency !== "IRR" ||
    order.paymentStatus !== "PENDING_REVIEW" ||
    order.paidAt ||
    receipt.status !== "PENDING" ||
    !allocated.eq(order.totalAmount) ||
    order.totalAmount.lte(0) ||
    !/^\d{4,30}$/.test(tracking ?? "");
  if (invalidBase)
    throw new AppError(409, "SUPPLIER_MANUAL_PAYMENT_INVALID", "Supplier payment requires review");

  const expectedQuoteIds = invoice.quoteIds ? new Set(Object.values(invoice.quoteIds)) : null;
  const internalItemIds: string[] = [];
  for (const item of items) {
    if (item.quantity !== 1 || !item.unitPrice.eq(item.lineTotal) || item.lineTotal.lte(0))
      throw new AppError(409, "SUPPLIER_MANUAL_PAYMENT_INVALID", "Supplier payment requires review");
    if (item.plan.source === "SUPPLIER") {
      const quote =
        quotes.find((candidate) => candidate.orderItemId === item.id) ??
        (!combined && quotes.length === 1 ? quotes[0] : undefined);
      const job =
        jobs.find((candidate) => candidate.orderItemId === item.id) ??
        (!combined && jobs.length === 1 ? jobs[0] : undefined);
      const variant = readVariant(item.plan.variant);
      if (
        !quote ||
        !job ||
        !variant ||
        job.state !== "AWAITING_PAYMENT" ||
        job.walletExposure ||
        (!combined && quote.id !== invoice.quoteId) ||
        (combined && expectedQuoteIds && !expectedQuoteIds.has(quote.id)) ||
        quote.userId !== order.userId ||
        quote.user.role !== "USER" ||
        item.planId !== quote.planId ||
        item.productId !== item.plan.productId ||
        !item.product.isActive ||
        !item.plan.isActive ||
        quote.signature !== variantKey(variant, item.plan.durationDays) ||
        job.variantKey !== quote.signature ||
        !item.lineTotal.eq(quote.amount) ||
        quote.amount.lte(0)
      )
        throw new AppError(409, "SUPPLIER_MANUAL_PAYMENT_INVALID", "Supplier payment requires review");
    } else {
      const held = item.fulfilledItems[0];
      if (
        !combined ||
        !item.product.isActive ||
        !item.plan.isActive ||
        item.fulfilledItems.length !== 1 ||
        held.status !== "RESERVED" ||
        held.planId !== item.planId ||
        held.productId !== item.productId
      )
        throw new AppError(409, "SUPPLIER_MANUAL_PAYMENT_INVALID", "Supplier payment requires review");
      internalItemIds.push(held.id);
    }
  }

  const key =
    "supplierAudit.deposit." +
    createHash("sha256")
      .update(invoice.number + ":" + tracking)
      .digest("hex");
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
  if (await tx.siteSetting.findUnique({ where: { key } }))
    throw new AppError(409, "SUPPLIER_DEPOSIT_USED", "Transfer reference already approved");
  await tx.siteSetting.create({ data: { key, value: order.id } });
  if (internalItemIds.length) {
    await tx.inventoryItem.updateMany({
      where: { id: { in: internalItemIds }, status: "RESERVED" },
      data: { status: "SOLD", soldAt: new Date() },
    });
    await addOrderNotification(tx, order.userId, order.id, "ORDER_DELIVERED", `${order.id}:internal`);
  }
  await tx.order.update({
    where: { id: order.id },
    data: {
      paymentStatus: "PAID_PENDING_FULFILLMENT",
      paidAt: new Date(),
      paymentRefId: "card:" + receipt.id,
    },
  });
  await tx.supplierFulfillment.updateMany({
    where: { id: { in: jobs.map((job) => job.id) }, state: "AWAITING_PAYMENT" },
    data: { state: "AWAITING_FUNDS" },
  });
}
