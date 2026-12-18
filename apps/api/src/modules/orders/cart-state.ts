import { createHash } from "node:crypto";
import { Prisma, type PaymentProvider } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/httpError";
import { lockOrder } from "../../lib/orderLock";
import { notifyAdmin } from "../../bot";
import { readVariant, variantKey } from "../suppliers/variant";
import { settleWallet } from "../suppliers/wallet-budget";
import { z } from "zod";
import { invalidateCatalogCache } from "../catalog/catalog.service";
import { isWelcomeCode, welcomePercentFor } from "./welcome-gift";
import { lookupDbDiscountPercent, releaseOrderDiscountRedemptions } from "./discount-codes";
import { getResellerConfig, resolveResellerStatus } from "../reseller/reseller.config";

export const CART_LIFETIME = 24 * 60 * 60 * 1000;
export const CART_LIMIT = 10;
export const CART_PAYMENT_WINDOW = 30 * 60_000;
const privateStockSchema = z
  .object({ userId: z.string().min(1), planId: z.string().min(1) })
  .strict();

export async function isCartPlanAvailable(
  client: Pick<Prisma.TransactionClient, "siteSetting">,
  userId: string,
  plan: { id: string; source: string; isActive: boolean; product: { isActive: boolean } },
) {
  if (!plan.product.isActive) return false;
  if (plan.isActive) return true;
  if (plan.source !== "INTERNAL") return false;
  const setting = await client.siteSetting.findUnique({ where: { key: "checkout.privateStock" } });
  if (!setting) return false;
  try {
    const scope = privateStockSchema.parse(JSON.parse(setting.value));
    return scope.userId === userId && scope.planId === plan.id;
  } catch {
    return false;
  }
}
export const cartChanged = () =>
  new AppError(409, "CART_CHANGED", "Review the updated invoice before paying");
type CartPlan = { source: string; currency: string; variant: unknown; durationDays: number | null };
export function cartSignature(plan: CartPlan) {
  const variant = readVariant(plan.variant);
  return createHash("sha256")
    .update(
      JSON.stringify([
        plan.source,
        plan.currency,
        plan.durationDays,
        variant ? variantKey(variant, plan.durationDays) : null,
      ]),
    )
    .digest("hex");
}
export async function discountPercentFor(
  client: Prisma.TransactionClient,
  userId: string,
  code?: string,
  lockForCheckout = false,
) {
  if (!code) return 0;
  if (isWelcomeCode(code)) return welcomePercentFor(client, userId, code);
  const maxPercent = positiveSetting("OOSTA_DISCOUNT_MAX_PERCENT", 20, 90);
  const dbPercent = await lookupDbDiscountPercent(client, userId, code, maxPercent, lockForCheckout);
  if (dbPercent !== null) return dbPercent;
  const percent = process.env.OOSTA_DISCOUNT_CODES?.split(",")
    .map((entry) => entry.trim().split(":"))
    .find(
      ([key, rate, ...extra]) =>
        key === code && !extra.length && /^(?:[1-9]|[1-8]\d|90)$/.test(rate ?? ""),
    );
  if (!percent) throw new AppError(400, "INVALID_DISCOUNT_CODE", "Discount code is invalid");
  return Math.min(Number(percent[1]), maxPercent);
}
// Defaults keep a 30% supplier markup above cost; invalid settings fall back to them.
function positiveSetting(name: string, fallback: number, max = Number.MAX_SAFE_INTEGER) {
  const raw = process.env[name]?.trim();
  return raw && /^[1-9]\d*$/.test(raw) && Number(raw) <= max ? Number(raw) : fallback;
}
export function discountFor(subtotal: Prisma.Decimal, percent: number, currency = "IRR") {
  // Rial discounts are whole toman (multiples of 10 rial) so a Rial invoice converted
  // for an IRT gateway stays an integer amount.
  const discount =
    currency === "IRR"
      ? subtotal.mul(percent).div(1000).floor().mul(10)
      : subtotal.mul(percent).div(100).floor();
  const capIrr = positiveSetting("OOSTA_DISCOUNT_MAX_IRR", 5_000_000);
  const cap =
    currency === "IRR"
      ? new Prisma.Decimal(capIrr).div(10).floor().mul(10)
      : currency === "IRT"
        ? new Prisma.Decimal(capIrr).div(10).floor()
        : null;
  return cap && discount.gt(cap) ? cap : discount;
}

export async function resellerDiscountForUser(
  db: Pick<Prisma.TransactionClient, "user" | "siteSetting">,
  userId: string,
) {
  const [config, user] = await Promise.all([
    getResellerConfig(db),
    db.user.findUnique({
      where: { id: userId },
      select: {
        resellerEnabled: true,
        resellerDiscountOverride: true,
        resellerTotalTopupIrr: true,
        walletBalanceIrr: true,
      },
    }),
  ]);
  if (!user) return { discountPercent: 0, walletBalanceIrr: 0 };
  const status = resolveResellerStatus(config, user);
  return {
    discountPercent: status.discountPercent,
    walletBalanceIrr: Math.max(0, Math.round(Number(user.walletBalanceIrr))),
  };
}

export function cartDiscountDecision(params: {
  subtotal: Prisma.Decimal;
  baseSubtotal: Prisma.Decimal;
  codePercent: number;
  resellerPercent: number;
  currency?: string;
}) {
  const currency = params.currency ?? "IRR";
  const promoDiscount = discountFor(params.subtotal, params.codePercent, currency);
  if (params.resellerPercent <= 0)
    return { discount: promoDiscount, codeApplied: promoDiscount.gt(0) };

  // Reseller discount applies to the base price (never stacked on top of salePrice or promo codes).
  const rawBaseDiscount =
    currency === "IRR"
      ? params.baseSubtotal.mul(params.resellerPercent).div(1000).floor().mul(10)
      : params.baseSubtotal.mul(params.resellerPercent).div(100).floor();
  const resellerTarget = params.baseSubtotal.sub(rawBaseDiscount);
  const resellerSavings = params.subtotal.gt(resellerTarget)
    ? params.subtotal.sub(resellerTarget)
    : new Prisma.Decimal(0);

  const minPayable = new Prisma.Decimal(currency === "IRR" ? 10 : 1);
  const maxDiscount = params.subtotal.gt(minPayable)
    ? params.subtotal.sub(minPayable)
    : new Prisma.Decimal(0);
  // A higher rate must also improve the payable total after caps and rounding.
  const account = Prisma.Decimal.min(resellerSavings, maxDiscount);
  const promo = Prisma.Decimal.min(promoDiscount, maxDiscount);
  const codeApplied = params.codePercent > params.resellerPercent && promo.gt(account);
  return { discount: codeApplied ? promo : account, codeApplied };
}

export function effectiveCartDiscount(params: Parameters<typeof cartDiscountDecision>[0]) {
  return cartDiscountDecision(params).discount;
}
export async function lockCartLine(tx: Prisma.TransactionClient, userId: string, id: string) {
  await tx.$queryRaw`SELECT id FROM cart_lines WHERE id = ${id} AND "userId" = ${userId} FOR UPDATE`;
  const line = await tx.cartLine.findFirst({ where: { id, userId } });
  if (!line) throw new AppError(404, "NOT_FOUND", "Cart item not found");
  return line;
}
export async function releaseCartLine(tx: Prisma.TransactionClient, id: string): Promise<boolean> {
  const released = await tx.inventoryItem.updateMany({
    where: { cartLineId: id, status: "RESERVED" },
    data: { cartLineId: null, status: "AVAILABLE" },
  });
  await tx.cartLine.delete({ where: { id } });
  return released.count > 0;
}

export async function expireCartOrders(
  tx: Prisma.TransactionClient,
  ids: string[],
): Promise<boolean> {
  if (!ids.length) return false;
  const released = await tx.inventoryItem.updateMany({
    where: { status: "RESERVED", orderItem: { orderId: { in: ids } } },
    data: { status: "AVAILABLE", orderItemId: null },
  });
  const jobs = await tx.supplierFulfillment.findMany({
    where: {
      orderId: { in: ids },
      state: "AWAITING_PAYMENT",
      supplierOrderId: null,
      chargedCost: null,
    },
  });
  for (const job of jobs) {
    if (job.walletExposure) await settleWallet(tx, job, "0");
    await tx.supplierFulfillment.update({ where: { id: job.id }, data: { state: "NO_CHARGE" } });
  }
  await tx.order.updateMany({ where: { id: { in: ids } }, data: { paymentStatus: "EXPIRED" } });
  await tx.cartLine.updateMany({ where: { orderId: { in: ids } }, data: { orderId: null } });
  await releaseOrderDiscountRedemptions(tx, ids);
  return released.count > 0;
}

// The session identity must still match after the network request.
export async function expireOnlineCartOrder(
  id: string,
  authority: string | null,
  providers: PaymentProvider[] = ["ZARINPAL", "PAYSTAR", "MANUAL"],
) {
  const released = await prisma.$transaction(async (tx) => {
    await lockOrder(tx, id);
    const order = await tx.order.findFirst({
      where: {
        id,
        paymentAuthority: authority,
        paidAt: null,
        paymentRefId: null,
        paymentStatus: { in: ["PENDING", "FAILED"] },
        paymentProvider: { in: providers },
        paymentMetadata: { path: ["cartStockHeld"], equals: true },
        receipts: { none: {} },
      },
      select: { id: true },
    });
    return order ? expireCartOrders(tx, [order.id]) : false;
  });
  if (released) invalidateCatalogCache();
}

export async function cancelPendingOnlineOrder(userId: string, orderId: string) {
  const result = await prisma.$transaction(async (tx) => {
    await lockOrder(tx, orderId);
    const order = await tx.order.findFirst({
      where: { id: orderId, userId },
      select: {
        id: true,
        paymentStatus: true,
        paymentProvider: true,
        paidAt: true,
        paymentRefId: true,
        receipts: { select: { id: true }, take: 1 },
      },
    });
    if (!order) throw new AppError(404, "NOT_FOUND", "Order not found");
    if (order.paymentStatus === "EXPIRED") {
      return { orderId: order.id, paymentStatus: "EXPIRED" as const, released: false };
    }
    if (
      order.paidAt ||
      order.paymentRefId ||
      !["PENDING", "FAILED"].includes(order.paymentStatus) ||
      !["DIGIPAY", "SNAPPPAY", "ZARINPAL", "PAYSTAR", "MANUAL"].includes(order.paymentProvider ?? "") ||
      order.receipts.length > 0
    ) {
      throw new AppError(409, "ORDER_CANNOT_CANCEL", "This order can no longer be canceled");
    }
    const released = await expireCartOrders(tx, [order.id]);
    return { orderId: order.id, paymentStatus: "EXPIRED" as const, released };
  });
  if (result.released) invalidateCatalogCache();
  return { orderId: result.orderId, paymentStatus: result.paymentStatus };
}

export async function releaseExpiredCart(now = new Date()) {
  const lateReceiptCutoff = new Date(now.getTime() - CART_LIFETIME).toISOString();
  const digipayCutoff = new Date(now.getTime() - CART_PAYMENT_WINDOW);
  const released = await prisma.$transaction(async (tx) => {
    const lines = await tx.$queryRaw<{ id: string }[]>`SELECT c.id FROM cart_lines c
      WHERE c."expiresAt" <= ${now}
        AND NOT EXISTS (
          SELECT 1 FROM orders o
          WHERE o.id = c."orderId" AND o."paymentStatus" NOT IN ('PAID', 'EXPIRED', 'REFUNDED')
        )
      ORDER BY c."expiresAt" LIMIT 100 FOR UPDATE OF c SKIP LOCKED`;
    let changed = false;
    for (const line of lines) {
      if (await releaseCartLine(tx, line.id)) changed = true;
    }
    const orders = await tx.$queryRaw<
      { id: string; paymentProvider: string | null; paymentAuthority: string | null }[]
    >`SELECT o.id, o."paymentProvider", o."paymentAuthority" FROM orders o
      WHERE o."paidAt" IS NULL AND (
        (o."paymentStatus" IN ('PENDING','FAILED')
          AND o."paymentMetadata"->'cartStockHeld' = 'true'::jsonb
          AND o."bluInvoiceKey" IS NULL
          AND ((o."paymentAuthority" IS NULL AND (
            o."paymentStatus" = 'FAILED'
            OR (o."paymentProvider" IN ('ZARINPAL', 'PAYSTAR', 'DIGIPAY', 'MANUAL')
              AND o."paymentMetadata"->>'cartExpiresAt' <= ${now.toISOString()})))
            OR (o."paymentProvider" = 'CARD_TO_CARD'
              AND COALESCE(o."paymentMetadata"->>'cartExpiresAt', o."paymentMetadata"->>'expiresAt') <= ${now.toISOString()}))
          AND NOT EXISTS (SELECT 1 FROM receipts WHERE "orderId"=o.id))
        OR
        (o."paymentStatus" IN ('PENDING','REJECTED') AND o."paymentProvider" = 'CARD_TO_CARD'
          AND (
            EXISTS (SELECT 1 FROM welcome_gifts WHERE "userId"=o."userId")
            OR o."paymentMetadata"->'combinedCart' = 'true'::jsonb
          )
          AND ((o."paymentStatus" = 'REJECTED' AND o."paymentMetadata"->'manualSupplier' = 'true'::jsonb)
            OR COALESCE(o."paymentMetadata"->>'cartExpiresAt', o."paymentMetadata"->>'expiresAt') <= ${lateReceiptCutoff})
          AND NOT EXISTS (SELECT 1 FROM receipts WHERE "orderId"=o.id AND status <> 'REJECTED')
          AND (o."bluInvoiceKey" IS NULL OR NOT EXISTS (SELECT 1 FROM blu_bank_observations
            WHERE "invoiceKey"=o."bluInvoiceKey" AND "occurredAt">=o."createdAt")))
        OR
        (o."paymentStatus" IN ('PENDING','FAILED')
          AND o."paymentProvider" = 'DIGIPAY'
          AND o."paymentRefId" IS NULL
          AND o."createdAt" <= ${digipayCutoff}
          AND NOT EXISTS (SELECT 1 FROM receipts WHERE "orderId"=o.id))
      )
      AND NOT EXISTS (SELECT 1 FROM blu_bank_observations WHERE "matchedOrderId"=o.id)
      ORDER BY o."createdAt" LIMIT 100 FOR UPDATE OF o SKIP LOCKED`;
    if (
      await expireCartOrders(
        tx,
        orders.map(({ id }) => id),
      )
    ) {
      changed = true;
    }
    // DigiPay has no inquiry call: a session that reached the gateway may still hold a
    // charge, so it is expired for stock but flagged for the admin instead of silently.
    const review = orders.filter((o) => o.paymentProvider === "DIGIPAY" && o.paymentAuthority);
    if (review.length)
      await tx.$executeRaw`UPDATE orders
        SET "paymentMetadata" = COALESCE("paymentMetadata", '{}'::jsonb) || '{"paymentReviewRequired": true}'::jsonb
        WHERE id IN (${Prisma.join(review.map((o) => o.id))})`;
    return { changed, review: review.map((o) => o.id) };
  });
  if (released.changed) invalidateCatalogCache();
  for (const id of released.review)
    await notifyAdmin(
      `سفارش دیجی‌پی #${id.slice(-8)} بدون تأیید پرداخت منقضی شد. ` +
        "وضعیت تراکنش را در پنل دیجی‌پی بررسی کنید و در صورت کسر وجه، آن را بازگردانید.",
    ).catch(() => {});
}

export type CartPayment = {
  lineId: string;
  extraIds?: string[];
  revision?: string;
  subtotal: string;
  total: string;
  code?: string;
};
export function toIrr(amount: Prisma.Decimal, currency: string): Prisma.Decimal {
  return currency === "IRT" ? amount.mul(10) : amount;
}
export function resolveCartCurrency(items: { currency: string; source: string }[]): string {
  const hasSupplier = items.some((item) => item.source === "SUPPLIER");
  if (hasSupplier) {
    if (items.some((item) => !["IRR", "IRT"].includes(item.currency))) throw cartChanged();
    return "IRR";
  }
  const currencies = new Set(items.map((item) => item.currency));
  if (currencies.size === 1) return items[0].currency;
  if ([...currencies].every((currency) => currency === "IRR" || currency === "IRT")) return "IRR";
  throw cartChanged();
}
export function allocateOrderAmounts(
  prices: Prisma.Decimal[],
  totalAmount: Prisma.Decimal,
  decimals = 0,
): Prisma.Decimal[] {
  let remaining = totalAmount;
  let remainingSubtotal = prices.reduce((sum, price) => sum.add(price), new Prisma.Decimal(0));
  return prices.map((price, index) => {
    if (index === prices.length - 1 || remainingSubtotal.eq(price)) {
      const last = remaining;
      remaining = new Prisma.Decimal(0);
      remainingSubtotal = new Prisma.Decimal(0);
      return last;
    }
    const share = remaining
      .mul(price)
      .div(remainingSubtotal)
      .toDecimalPlaces(decimals, Prisma.Decimal.ROUND_DOWN);
    remaining = remaining.sub(share);
    remainingSubtotal = remainingSubtotal.sub(price);
    return share;
  });
}
export function cartRevision(
  items: { line: { id: string; quantity?: number }; price: Prisma.Decimal; quoteId?: string }[],
) {
  return createHash("sha256")
    .update(
      JSON.stringify(
        items
          .map(({ line, price, quoteId }) =>
            quoteId
              ? [line.id, line.quantity ?? 1, price.toString(), quoteId]
              : [line.id, line.quantity ?? 1, price.toString()],
          )
          .sort(([a], [b]) => String(a).localeCompare(String(b))),
      ),
    )
    .digest("hex");
}
const cardSnapshot = z.object({
  cartStockHeld: z.literal(true),
  cartExpiresAt: z.iso.datetime(),
  cartCard: z.object({
    number: z.string().regex(/^\d{16}$/),
    holder: z.string().min(1),
    bank: z.string(),
  }),
});
export const readCartCard = (value: unknown) => cardSnapshot.safeParse(value).data;
export async function checkedCartTotal(
  tx: Prisma.TransactionClient,
  userId: string,
  subtotal: Prisma.Decimal,
  payment: CartPayment,
  currency = "IRR",
  baseSubtotal = subtotal,
) {
  const [codePercent, reseller] = await Promise.all([
    // Keep the rate stable until the order and its redemption commit together.
    discountPercentFor(tx, userId, payment.code, true),
    resellerDiscountForUser(tx, userId),
  ]);
  const { discount, codeApplied } = cartDiscountDecision({
    subtotal,
    baseSubtotal,
    codePercent,
    resellerPercent: reseller.discountPercent,
    currency,
  });
  const total = subtotal.sub(discount);
  if (!subtotal.eq(payment.subtotal) || !total.eq(payment.total) || !total.gt(0))
    throw cartChanged();
  return { subtotal, discount, total, appliedCode: codeApplied ? payment.code : undefined };
}

export function cartNotice(
  previous: Prisma.Decimal,
  current: Prisma.Decimal | null,
  currency: string,
) {
  if (current === null) return "UNAVAILABLE";
  if (current.sub(previous).gte(currency === "IRT" ? 100000 : 1000000)) return "PRICE_INCREASE";
  return null;
}
