import { createPublicKey } from "node:crypto";
import { Prisma, type Order, type Receipt } from "@prisma/client";
import { env } from "../../config/env";
import type { GatewayConfig } from "../../lib/gatewayConfig";
import { AppError } from "../../utils/httpError";
import { readBluInvoice } from "../orders/blu-invoice";
import { isBluManualCandidate, matchesBluReceipt } from "../orders/blu-events";
import { queueOrderEmail } from "../../lib/mailer";
import { readVariant, variantKey } from "./variant";

export function supplierCardReady(gateway: GatewayConfig) {
  try {
    const key = createPublicKey({
      key: Buffer.from(env.BLU_EVENT_PUBLIC_KEY ?? "", "base64"),
      format: "der",
      type: "spki",
    });
    return (
      env.BLU_AUTO_APPROVE_ENABLED &&
      !env.SUPPLIER_MANUAL_APPROVAL &&
      gateway.cardEnabled &&
      key.asymmetricKeyType === "ed25519" &&
      Buffer.from(env.BLU_TRACKING_HMAC_KEY ?? "", "base64").length === 32 &&
      /^IR\d{24}$/.test(env.BLU_INVOICE_IBAN ?? "") &&
      /^\d{16}$/.test(env.BLU_INVOICE_CARD_NUMBER ?? "") &&
      gateway.cardNumber === env.BLU_INVOICE_CARD_NUMBER &&
      !!gateway.cardHolder.trim()
    );
  } catch {
    return false;
  }
}

// Called only by receipt approval while holding the existing order lock.
export async function confirmSupplierCardPayment(
  tx: Prisma.TransactionClient,
  receipt: Pick<Receipt, "id" | "reference" | "orderId"> & { order: Order },
  automatic: boolean,
  manualReview?: { adminId?: string; confirmed?: boolean; note?: string },
) {
  const order = receipt.order,
    invoice = readBluInvoice(order.paymentMetadata);
  const [quotes, jobs, claim, user, items] = await Promise.all([
    tx.supplierCheckoutQuote.findMany({
      where: { orderId: order.id },
      include: { plan: { include: { product: { select: { isActive: true } } } } },
    }),
    tx.supplierFulfillment.findMany({ where: { orderId: order.id } }),
    tx.bluBankObservation.findUnique({ where: { matchedOrderId: order.id } }),
    tx.user.findUnique({ where: { id: order.userId }, select: { role: true } }),
    tx.orderItem.findMany({
      where: { orderId: order.id },
      include: { plan: { include: { product: { select: { isActive: true } } } }, fulfilledItems: true },
    }),
  ]);
  const combined = !!invoice?.combinedCart;
  const manual = isBluManualCandidate(claim) && !automatic && manualReview?.confirmed === true &&
    (manualReview.note?.trim().length ?? 0) >= 8 && !!manualReview.adminId &&
    !!(await tx.user.findFirst({ where: { id: manualReview.adminId, role: "ADMIN", suspendedAt: null }, select: { id: true } }));
  const allocated = items.reduce((sum, item) => sum.add(item.lineTotal), new Prisma.Decimal(0));
  const invalidBase =
    !invoice?.supplierCheckout ||
    invoice.qaCampaign ||
    (!combined && (invoice.stockHeld || items.length !== 1 || quotes.length !== 1 || jobs.length !== 1)) ||
    (combined && items.length < 2) ||
    !quotes.length ||
    !jobs.length ||
    user?.role !== "USER" ||
    (automatic && (!env.BLU_AUTO_APPROVE_ENABLED || env.SUPPLIER_MANUAL_APPROVAL)) ||
    order.paymentProvider !== "CARD_TO_CARD" ||
    order.paymentStatus !== "PENDING_REVIEW" ||
    order.paidAt ||
    order.paymentRefId ||
    order.currency !== "IRR" ||
    !allocated.eq(order.totalAmount) ||
    invoice.iban !== env.BLU_INVOICE_IBAN ||
    invoice.number !== env.BLU_INVOICE_CARD_NUMBER ||
    order.bluInvoiceKey !== invoice.iban + ":" + invoice.amountIrr ||
    !order.totalAmount.eq(invoice.amountIrr) ||
    !order.totalAmount.add(invoice.discount).eq(invoice.baseAmount) ||
    (!manual && !matchesBluReceipt(receipt.reference, claim)) ||
    !claim ||
    claim.invoiceKey !== order.bluInvoiceKey ||
    claim.occurredAt < order.createdAt ||
    claim.occurredAt.getTime() >= Date.parse(invoice.expiresAt) ||
    Date.now() >= Date.parse(invoice.expiresAt) + 86400000;
  if (invalidBase)
    throw new AppError(
      409,
      "SUPPLIER_BANK_PROOF_REQUIRED",
      "Supplier payment requires matching immutable bank evidence",
    );

  const internalItemIds: string[] = [];
  for (const item of items) {
    if (item.quantity !== 1 || !item.unitPrice.eq(item.lineTotal) || item.lineTotal.lte(0))
      throw new AppError(
        409,
        "SUPPLIER_BANK_PROOF_REQUIRED",
        "Supplier payment requires matching immutable bank evidence",
      );
    if (item.plan.source === "SUPPLIER") {
      const quote =
        quotes.find((candidate) => candidate.orderItemId === item.id) ??
        (!combined && quotes.length === 1 ? quotes[0] : undefined);
      const job =
        jobs.find((candidate) => candidate.orderItemId === item.id) ??
        (!combined && jobs.length === 1 ? jobs[0] : undefined);
      const variant = readVariant(quote?.plan.variant);
      if (
        !quote ||
        !job ||
        !variant ||
        !quote.plan.isActive ||
        !quote.plan.product.isActive ||
        quote.plan.source !== "SUPPLIER" ||
        quote.userId !== order.userId ||
        job.state !== "AWAITING_PAYMENT" ||
        quote.signature !== job.variantKey ||
        quote.signature !== variantKey(variant, quote.plan.durationDays) ||
        item.planId !== quote.planId ||
        item.productId !== quote.plan.productId ||
        (!combined && (!quote.amount.eq(invoice.baseAmount) || !order.totalAmount.add(invoice.discount).eq(quote.amount))) ||
        (combined && !quote.amount.eq(item.lineTotal)) ||
        (!combined && quote.expiresAt.getTime() !== Date.parse(invoice.expiresAt)) ||
        claim.occurredAt.getTime() >= quote.expiresAt.getTime() ||
        job.expiresAt.getTime() !== quote.expiresAt.getTime()
      )
        throw new AppError(
          409,
          "SUPPLIER_BANK_PROOF_REQUIRED",
          "Supplier payment requires matching immutable bank evidence",
        );
    } else {
      const held = item.fulfilledItems[0];
      if (
        !combined ||
        !invoice.stockHeld ||
        !item.plan.isActive ||
        !item.plan.product.isActive ||
        item.fulfilledItems.length !== 1 ||
        held.status !== "RESERVED" ||
        held.planId !== item.planId ||
        held.productId !== item.productId
      )
        throw new AppError(
          409,
          "SUPPLIER_BANK_PROOF_REQUIRED",
          "Supplier payment requires matching immutable bank evidence",
        );
      internalItemIds.push(held.id);
    }
  }
  if (internalItemIds.length) {
    await tx.inventoryItem.updateMany({
      where: { id: { in: internalItemIds }, status: "RESERVED" },
      data: { status: "SOLD", soldAt: new Date() },
    });
    await queueOrderEmail(tx, order.id, "ORDER_DELIVERED", `${order.id}:internal`);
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
    data: { state: "READY" },
  });
  return manual;
}
