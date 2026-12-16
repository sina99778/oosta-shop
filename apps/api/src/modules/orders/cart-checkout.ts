import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { notifyOrderCreated } from "../../bot";
import { prisma } from "../../lib/prisma";
import { env } from "../../config/env";
import { getGatewayConfig } from "../../lib/gatewayConfig";
import { AppError } from "../../utils/httpError";
import { getPaymentProvider, getPaystarCheckoutProvider } from "../payments/provider";
import {
  createDigipayTicket,
  digipayCallbackUrl,
  isDigipayEnabled,
  normalizeIranCellNumber,
} from "../payments/digipay";
import {
  buildSnappPayCartPayload,
  checkSnappPayEligibility,
  generateSnappPayTransactionId,
  isSnappPayEnabled,
  requestSnappPayToken,
  snappPayCallbackUrl,
} from "../payments/snapppay";
import { reserveBluInvoice } from "./blu-invoice";
import { claimAvailableStock } from "./blu-stock";
import { invalidateCatalogCache } from "../catalog/catalog.service";
import { bluStockVerifierReady, deliverOrderInTransaction, getPaymentConfig } from "./orders.service";
import { recordStorefrontStep } from "../analytics/analytics.service";
import { releaseFailedCartSession } from "./online-session";
import { readVariant } from "../suppliers/variant";
import { claimDbDiscountCode } from "./discount-codes";
import { assertNoWelcomeCheckout, isWelcomeCode } from "./welcome-gift";
import {
  CART_PAYMENT_WINDOW,
  allocateOrderAmounts,
  cartChanged,
  cartRevision,
  cartSignature,
  checkedCartTotal,
  expireOnlineCartOrder,
  isCartPlanAvailable,
  lockCartLine,
  resolveCartCurrency,
  toIrr,
  type CartPayment,
} from "./cart-state";

export function cartPlanPrice(plan: { price: Prisma.Decimal; salePrice: Prisma.Decimal | null }) {
  return plan.salePrice?.lt(plan.price) ? plan.salePrice : plan.price;
}

export async function createInternalCartOrder(
  userId: string,
  payment: CartPayment,
  method: "online" | "digipay" | "paystar" | "snapppay" | "card_to_card" | "wallet",
  cellNumber?: string,
) {
  const gateway = method === "card_to_card" ? await getGatewayConfig() : null;
  if (method === "online" && !(await getPaymentConfig()).online)
    throw new AppError(409, "METHOD_UNAVAILABLE", "Online payment is unavailable");
  if (method === "digipay" && !isDigipayEnabled())
    throw new AppError(409, "METHOD_UNAVAILABLE", "DigiPay payment is unavailable");
  if (method === "snapppay") {
    if (!isSnappPayEnabled())
      throw new AppError(409, "METHOD_UNAVAILABLE", "SnappPay payment is unavailable");
    const eligibility = await checkSnappPayEligibility(Math.round(Number(payment.total)));
    if (!eligibility.eligible)
      throw new AppError(409, "SNAPPPAY_NOT_ELIGIBLE", "SnappPay is not eligible for this amount");
  }
  const provider =
    method === "online"
      ? await getPaymentProvider()
      : method === "paystar"
        ? await getPaystarCheckoutProvider()
        : null;
  if (
    gateway &&
    (!gateway.cardEnabled || !/^\d{16}$/.test(gateway.cardNumber) || !gateway.cardHolder.trim())
  )
    throw new AppError(409, "METHOD_UNAVAILABLE", "Card payment is unavailable");
  // A session the customer abandoned at the gateway (FAILED) is released for a fresh
  // attempt only after the gateway confirms it was not paid.
  if (method !== "card_to_card" && method !== "wallet")
    await releaseFailedCartSession(userId, [payment.lineId, ...(payment.extraIds ?? [])]);
  const created = await prisma.$transaction(async (tx) => {
    if (method === "wallet") {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
    } else {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR NO KEY UPDATE`;
    }
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { role: true, phone: true, walletBalanceIrr: true },
    });
    if (user?.role !== "USER") throw new AppError(403, "FORBIDDEN", "Customer account required");
    const resolvedCell =
      method === "digipay" || method === "snapppay"
        ? normalizeIranCellNumber(cellNumber ?? user.phone)
        : null;
    if ((method === "digipay" || method === "snapppay") && !resolvedCell)
      throw new AppError(
        400,
        "INVALID_CELL_NUMBER",
        "A valid Iranian mobile number (09xxxxxxxxx) is required",
      );
    const ids = [payment.lineId, ...(payment.extraIds ?? [])].sort();
    const carts = [];
    for (const id of ids) carts.push(await lockCartLine(tx, userId, id));
    const orderId = carts[0].orderId;
    if (orderId) {
      if (carts.some((line) => line.orderId !== orderId)) throw cartChanged();
      const existing = await tx.order.findFirstOrThrow({ where: { id: orderId, userId } });
      const existingIds = (existing.paymentMetadata as Prisma.JsonObject).cartLineIds;
      if (JSON.stringify(existingIds) !== JSON.stringify(ids)) throw cartChanged();
      if (
        (existing.paymentProvider === "CARD_TO_CARD") !== (method === "card_to_card") ||
        (existing.paymentProvider === "DIGIPAY") !== (method === "digipay") ||
        (existing.paymentProvider === "SNAPPPAY") !== (method === "snapppay") ||
        (existing.paymentProvider === "PAYSTAR") !== (provider?.name === "PAYSTAR") ||
        (existing.paymentProvider === "WALLET") !== (method === "wallet")
      )
        throw cartChanged();
      if (!["PENDING", "PENDING_REVIEW", "PAID"].includes(existing.paymentStatus))
        throw cartChanged();
      return {
        order: existing,
        start: false,
        cellNumber: resolvedCell,
        basketItems: [] as { productCode: string; brand: string; count: number }[],
        snappPayload: null,
      };
    }
    const plans = await tx.productPlan.findMany({
      where: { id: { in: carts.map((line) => line.planId) } },
      include: {
        product: {
          select: {
            isActive: true,
            name: true,
            category: { select: { name: true } },
          },
        },
      },
    });
    const rawPlans = carts.map((line) => {
      const plan = plans.find((candidate) => candidate.id === line.planId);
      if (!plan) throw cartChanged();
      return { currency: plan.currency, source: plan.source };
    });
    const currency = resolveCartCurrency(rawPlans);
    const items = await Promise.all(
      carts.map(async (line) => {
        const plan = plans.find((candidate) => candidate.id === line.planId);
        if (
          !plan ||
          !(await isCartPlanAvailable(tx, userId, plan)) ||
          (!plan.isActive && (method !== "card_to_card" || carts.length !== 1)) ||
          plan.source === "SUPPLIER" ||
          line.orderId ||
          line.expiresAt <= new Date() ||
          cartSignature(plan) !== line.signature
        )
          throw cartChanged();
        const rawPrice = cartPlanPrice(plan);
        const rawBasePrice = plan.price;
        const unitPrice = currency === "IRR" ? toIrr(rawPrice, plan.currency) : rawPrice;
        const unitBasePrice = currency === "IRR" ? toIrr(rawBasePrice, plan.currency) : rawBasePrice;
        const price = unitPrice.mul(line.quantity);
        const basePrice = unitBasePrice.mul(line.quantity);
        return { line, plan, unitPrice, unitBasePrice, price, basePrice };
      }),
    );
    const subtotal = items.reduce((sum, item) => sum.add(item.price), new Prisma.Decimal(0));
    const baseSubtotal = items.reduce((sum, item) => sum.add(item.basePrice), new Prisma.Decimal(0));
    if (cartRevision(items) !== payment.revision) throw cartChanged();
    await assertNoWelcomeCheckout(tx, userId);
    const invoice = await checkedCartTotal(tx, userId, subtotal, payment, currency, baseSubtotal);
    if (method === "wallet") {
      if (currency !== "IRR") {
        throw new AppError(400, "UNSUPPORTED_CURRENCY", "Wallet payment supports IRR only");
      }
      if (user.walletBalanceIrr.lt(invoice.total)) {
        throw new AppError(409, "INSUFFICIENT_WALLET", "Insufficient wallet balance");
      }
    }
    const useBlu = gateway && env.BLU_STOCK_CHECKOUT_ENABLED && bluStockVerifierReady();
    const blu = useBlu ? await reserveBluInvoice(tx, gateway, invoice.total, currency) : null;
    const amount = blu?.totalAmount ?? invoice.total;
    const expiresAt = blu
      ? new Date(blu.paymentMetadata.expiresAt)
      : new Date(Date.now() + CART_PAYMENT_WINDOW);
    const metadata = {
      cartStockHeld: true,
      cartExpiresAt: expiresAt.toISOString(),
      cartLineIds: ids,
      cartSubtotal: invoice.subtotal.toString(),
      cartDiscount: invoice.discount.toString(),
      ...(gateway && !blu
        ? {
            cartCard: {
              number: gateway.cardNumber,
              holder: gateway.cardHolder,
              bank: gateway.cardBank,
            },
          }
        : {}),
      ...(blu ? { ...blu.paymentMetadata, stockHeld: true } : {}),
    };
    if ((method === "digipay" && currency !== "IRR" && currency !== "IRT") || (method === "snapppay" && currency !== "IRR")) {
      throw new AppError(400, "UNSUPPORTED_CURRENCY", "Unsupported payment currency");
    }
    const amountIrr =
      method === "digipay" || method === "snapppay"
        ? Math.round(Number(currency === "IRT" ? amount.mul(10) : amount))
        : null;
    const snappPayload =
      method === "snapppay"
        ? buildSnappPayCartPayload({
            // SnappPay expects each item at its list price and every reduction (product sale
            // price and discount code) in discountAmount.
            items: items.map(({ line, plan, unitPrice, unitBasePrice }, idx) => ({
              id: idx + 1,
              name: `${plan.product.name} - ${plan.label}`,
              category: plan.product.category?.name ?? "Digital",
              amountIrr: Math.round(Number(unitBasePrice.gt(unitPrice) ? unitBasePrice : unitPrice)),
              count: line.quantity,
            })),
            discountAmountIrr:
              Math.round(Number(invoice.discount)) +
              items.reduce(
                (sum, { line, unitPrice, unitBasePrice }) =>
                  sum +
                  (unitBasePrice.gt(unitPrice)
                    ? (Math.round(Number(unitBasePrice)) - Math.round(Number(unitPrice))) *
                      line.quantity
                    : 0),
                0,
              ),
          })
        : null;
    if (snappPayload && amountIrr !== null && snappPayload.amount !== amountIrr) {
      throw new AppError(500, "INVALID_PAYMENT_AMOUNT", "SnappPay payload amount mismatch");
    }
    // SnappPay cart items are addressed by a fixed id; record which order item each one is
    // so later partial updates never depend on row order or on items removed earlier.
    const snappItemIds = snappPayload ? items.map(() => randomUUID()) : null;
    const snappItemMap = snappItemIds
      ? Object.fromEntries(snappItemIds.map((id, index) => [id, index + 1]))
      : null;
    const allocations = allocateOrderAmounts(
      items.map((item) => item.price),
      amount,
      currency === "IRR" ? 0 : 2,
    );
    const order = await tx.order.create({
      data: {
        userId,
        welcomeGift: isWelcomeCode(invoice.appliedCode),
        totalAmount: amount,
        currency,
        paymentStatus: "PENDING",
        paymentProvider: gateway
          ? "CARD_TO_CARD"
          : method === "wallet"
            ? "WALLET"
            : method === "digipay"
              ? "DIGIPAY"
              : method === "snapppay"
                ? "SNAPPPAY"
                : provider!.name,
        paymentMetadata: {
          ...metadata,
          ...(method === "digipay" && amountIrr ? { digipay: true, amountIrr } : {}),
          ...(method === "snapppay" && snappPayload && amountIrr
            ? {
                snapppay: true,
                amountIrr,
                snapppayMobile: resolvedCell,
                snapppayStatus: "PENDING",
                snapppayPayload: snappPayload as unknown as Prisma.InputJsonValue,
                snapppayItemMap: snappItemMap,
              }
            : {}),
        },
        ...(blu ? { bluInvoiceKey: blu.bluInvoiceKey } : {}),
        items: {
          create: items.map(({ line, plan }, index) => {
            const lineTotal = allocations[index];
            const qty = line.quantity;
            return {
              ...(snappItemIds ? { id: snappItemIds[index] } : {}),
              productId: plan.productId,
              planId: plan.id,
              quantity: qty,
              unitPrice:
                qty > 1
                  ? lineTotal.div(qty).toDecimalPlaces(currency === "IRR" ? 0 : 2)
                  : lineTotal,
              lineTotal,
              planSnapshot: {
                label: plan.label,
                variant: readVariant(plan.variant),
                source: plan.source,
                durationDays: plan.durationDays,
              },
            };
          }),
        },
      },
      include: { items: { select: { id: true, planId: true } } },
    });
    if (invoice.appliedCode && !isWelcomeCode(invoice.appliedCode)) {
      await claimDbDiscountCode(tx, { code: invoice.appliedCode, userId, orderId: order.id });
    }
    for (const item of order.items) {
      const source = items.find(({ plan }) => plan.id === item.planId)!;
      const held = await tx.inventoryItem.updateMany({
        where: {
          cartLineId: source.line.id,
          status: "RESERVED",
          productId: source.plan.productId,
          planId: item.planId,
        },
        data: { cartLineId: null, orderItemId: item.id },
      });
      const needed = source.line.quantity;
      // A cart saved before this release may already own reserved unit(s).
      if (held.count > needed) throw cartChanged();
      if (held.count < needed)
        await claimAvailableStock(
          tx,
          { ...item, quantity: needed - held.count, productId: source.plan.productId },
          "RESERVED",
        );
    }
    await tx.cartLine.updateMany({ where: { id: { in: ids } }, data: { orderId: order.id } });
    if (method === "wallet") {
      const nextBalance = user.walletBalanceIrr.sub(amount);
      await tx.user.update({
        where: { id: userId },
        data: { walletBalanceIrr: nextBalance },
      });
      await tx.walletTransaction.create({
        data: {
          userId,
          type: "PURCHASE",
          amountIrr: amount.neg(),
          balanceAfterIrr: nextBalance,
          orderId: order.id,
          note: `پرداخت سفارش #${order.id.slice(-8)} از کیف پول`,
        },
      });
      await deliverOrderInTransaction(tx, order.id, `WALLET_${order.id.slice(-8)}`);
      const paidOrder = await tx.order.findUniqueOrThrow({ where: { id: order.id } });
        return {
          order: paidOrder,
          start: true,
          paidWithWallet: true,
          cellNumber: resolvedCell,
          basketItems: [] as { productCode: string; brand: string; count: number }[],
          snappPayload: null,
        };
      }
      return {
        order,
        start: true,
        paidWithWallet: false,
        cellNumber: resolvedCell,
        basketItems: items.map(({ line, plan }) => ({
          productCode: plan.id,
          brand: plan.product.name,
          count: line.quantity,
        })),
        snappPayload,
      };
    });
    if (created.start) invalidateCatalogCache();
    const row = created.order;
    const order = {
      id: row.id,
      totalAmount: Number(row.totalAmount),
      currency: row.currency,
      paymentStatus: row.paymentStatus,
    };
    if (method === "wallet") {
      if (created.start) {
        void recordStorefrontStep("payment_succeeded", "").catch(() => {});
        void notifyOrderCreated(order.id);
      }
      return { started: created.start, body: { order, paidWithWallet: true } };
    }
    if (!provider && method !== "digipay" && method !== "snapppay") {
      if (created.start) void notifyOrderCreated(order.id);
      return { started: created.start, body: { order } };
    }
    const metadata = row.paymentMetadata as Prisma.JsonObject;
    if (!created.start) {
      if (row.paymentStatus === "PAID") return { started: false, body: { order } };
      if (
        row.paymentAuthority &&
        typeof metadata.redirectUrl === "string" &&
        typeof metadata.cartExpiresAt === "string" &&
        Date.parse(metadata.cartExpiresAt) > Date.now()
      )
        return { started: false, body: { order, payment: { redirectUrl: metadata.redirectUrl } } };
      if (row.paymentAuthority)
        throw new AppError(
          409,
          "PAYMENT_WINDOW_CLOSED",
          "Check payment status before starting again",
        );
      throw new AppError(409, "PAYMENT_INITIALIZING", "Check the order before retrying payment");
    }
    let paymentSession: {
      authority: string;
      redirectUrl: string;
      verificationContext?: Prisma.JsonObject;
    };
    try {
      if (method === "digipay") {
        const ticket = await createDigipayTicket({
          orderId: order.id,
          amountIrr: Number(metadata.amountIrr ?? 0),
          cellNumber: created.cellNumber!,
          callbackUrl: digipayCallbackUrl(),
          items: created.basketItems,
        });
        paymentSession = { authority: ticket.ticket, redirectUrl: ticket.redirectUrl };
      } else if (method === "snapppay") {
        const transactionId = generateSnappPayTransactionId();
        const tokenRes = await requestSnappPayToken({
          ...created.snappPayload!,
          mobile: created.cellNumber!,
          returnURL: snappPayCallbackUrl(),
          transactionId,
        });
        paymentSession = {
          authority: tokenRes.paymentToken,
          redirectUrl: tokenRes.paymentPageUrl,
          verificationContext: { snapppayTransactionId: transactionId },
        };
      } else {
        paymentSession = await provider!.createPayment({
          orderId: order.id,
          amount: order.totalAmount,
          currency: order.currency,
          description: "Oosta order " + order.id,
          callbackUrl: env.WEB_BASE_URL + "/checkout/callback",
        });
      }
    } catch (error) {
      // No authority or redirect has been handed to the buyer.
      await expireOnlineCartOrder(order.id, null, [
        "ZARINPAL",
        "PAYSTAR",
        "MANUAL",
        "DIGIPAY",
        "SNAPPPAY",
      ]);
      throw error;
    }
  const saved = await prisma.order.updateMany({
    where: { id: order.id, paymentStatus: "PENDING", paymentAuthority: null },
    data: {
      paymentAuthority: paymentSession.authority,
      paymentMetadata: {
        ...(paymentSession.verificationContext ?? {}),
        ...metadata,
        redirectUrl: paymentSession.redirectUrl,
      },
    },
  });
  if (saved.count !== 1)
    throw new AppError(409, "PAYMENT_WINDOW_CLOSED", "The payment session has expired");
  void notifyOrderCreated(order.id);
  return { started: true, body: { order, payment: { redirectUrl: paymentSession.redirectUrl } } };
}
