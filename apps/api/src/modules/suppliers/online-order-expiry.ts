import { lockOrder } from "../../lib/orderLock";
import { releaseOrderDiscountRedemptions } from "../orders/discount-codes";
import { prisma } from "../../lib/prisma";
import { settleWallet } from "./wallet-budget";

// The caller must establish that the session can be closed before taking the order lock.
export async function expireOnlineSupplierOrder(id: string, authority: string | null) {
  return prisma.$transaction(async (tx) => {
    await lockOrder(tx, id);
    const order = await tx.order.findFirst({
      where: {
        id,
        paymentAuthority: authority,
        paymentStatus: { in: ["PENDING", "FAILED"] },
        paymentProvider: { in: ["ZARINPAL", "PAYSTAR", "DIGIPAY", "MANUAL"] },
        paidAt: null,
        paymentRefId: null,
        bluInvoiceKey: null,
        bluBankClaim: null,
        receipts: { none: {} },
      },
      select: {
        userId: true,
        paymentMetadata: true,
        supplierCheckoutQuotes: { select: { id: true, userId: true, planId: true } },
        supplierFulfillments: true,
        items: { select: { planId: true } },
      },
    });
    const quote =
      order?.supplierCheckoutQuotes.length === 1 ? order.supplierCheckoutQuotes[0] : null;
    const job = order?.supplierFulfillments.length === 1 ? order.supplierFulfillments[0] : null;
    const metadata = order?.paymentMetadata;
    if (
      !order ||
      !quote ||
      !job ||
      quote.userId !== order.userId ||
      order.items.length !== 1 ||
      order.items[0].planId !== quote.planId ||
      !metadata ||
      typeof metadata !== "object" ||
      Array.isArray(metadata) ||
      metadata.purpose !== "SUPPLIER_CHECKOUT" ||
      metadata.quoteId !== quote.id ||
      !["AWAITING_PAYMENT", "NO_CHARGE"].includes(job.state) ||
      job.supplierOrderId ||
      job.chargedCost !== null
    )
      return false;

    if (job.state === "AWAITING_PAYMENT") {
      await settleWallet(tx, job, "0");
      await tx.supplierFulfillment.update({ where: { id: job.id }, data: { state: "NO_CHARGE" } });
    }
    await tx.order.update({ where: { id }, data: { paymentStatus: "EXPIRED" } });
    await releaseOrderDiscountRedemptions(tx, [id]);
    await tx.cartLine.updateMany({
      where: { orderId: id, userId: order.userId, planId: quote.planId },
      data: { orderId: null },
    });
    return true;
  });
}
