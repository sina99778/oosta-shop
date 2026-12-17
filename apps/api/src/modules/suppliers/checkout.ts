import { Prisma, type SupplierCheckoutQuote } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma";
import { env } from "../../config/env";
import { lockOrder } from "../../lib/orderLock";
import { AWAITING_STOCK, PRECHECK_REVIEW } from "./manual-admin";
import { authenticate } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { AppError } from "../../utils/httpError";
import {
  getPaymentProvider,
  getPaymentProviderForOrder,
  getPaystarCheckoutProvider,
} from "../payments/provider";
import {
  createDigipayTicket,
  digipayCallbackUrl,
  isDigipayEnabled,
  normalizeIranCellNumber,
} from "../payments/digipay";
import {
  getGatewayConfig,
  isOnlinePaymentBlocked,
  isPaystarCheckoutAvailable,
} from "../../lib/gatewayConfig";
import { readBluInvoice, reserveBluInvoice } from "../orders/blu-invoice";
import { supplierCardReady } from "./card-checkout";
import { manualSupplierCardReady, readManualSupplier } from "./manual-payment";
import { assertNoWelcomeCheckout, isWelcomeCode } from "../orders/welcome-gift";
import { claimDbDiscountCode } from "../orders/discount-codes";
import { notifyAdmin, notifyOrderCreated } from "../../bot";
import {
  processSupplierFulfillment,
  dispatchManualSupplier,
  reconcileSupplierFulfillment,
  selectSupplierPurchase,
  type SupplierRegistry,
  supplierSupported,
} from "./fulfillment";
import { isWalletShortfall, reserveWallet, settleWallet } from "./wallet-budget";
import { expireOnlineSupplierOrder } from "./online-order-expiry";
import { readVariant, supplierIds, variantKey } from "./variant";
import {
  allocateOrderAmounts,
  CART_LIMIT,
  cartChanged,
  cartRevision,
  cartSignature,
  checkedCartTotal,
  isCartPlanAvailable,
  lockCartLine,
  resolveCartCurrency,
  toIrr,
  type CartPayment,
} from "../orders/cart-state";
import { cartPlanPrice } from "../orders/cart-checkout";
import { claimAvailableStock } from "../orders/blu-stock";
import { invalidateCatalogCache } from "../catalog/catalog.service";
import { catalogs, evaluateSupplierPlanEligibility } from "./suppliers.service";

const selectionSchema = z
  .object({
    supplier: z.enum(supplierIds),
    externalId: z.string().min(1).max(120),
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    quoteId: z.string().min(1).max(120),
    maximumCost: z
      .string()
      .regex(/^\d{1,12}(\.\d{1,6})?$/)
      .refine((s) => new Prisma.Decimal(s).gt(0)),
    currency: z.enum(["USD", "USDT"]),
  })
  .strict();
const unavailable = () =>
  new AppError(503, "SUPPLIER_PURCHASE_UNSUPPORTED", "Bounded supplier checkout is unavailable");
const expired = () =>
  new AppError(409, "SUPPLIER_QUOTE_EXPIRED", "Request a new price before paying");
import { sellerTerms } from "./seller-terms";
function quoteDTO(q: SupplierCheckoutQuote) {
  return {
    id: q.id,
    planId: q.planId,
    amount: Number(q.amount),
    range: { min: Number(q.amount), max: Number(q.amount) },
    currency: "IRR",
    expiresAt: q.expiresAt.toISOString(),
    kind: "FIRM" as const,
    checkoutEnabled: true as const,
  };
}

export function createSupplierCheckout(registry: SupplierRegistry = new Map()) {
  const available = [...registry.values()].some(supplierSupported);
  async function checkPlanEligibility(planId: string) {
    const plan = await prisma.productPlan.findFirst({
      where: { id: planId, isActive: true, source: "SUPPLIER", product: { isActive: true } },
      include: { product: { select: { type: true } } },
    });
    if (!plan) return { eligible: false, emailRequired: false };
    return evaluateSupplierPlanEligibility(
      { ...plan, productType: plan.product.type },
      await catalogs(),
      registry,
    );
  }
  async function quote(userId: string, planId: string) {
    if (!available) throw unavailable();
    const user = await prisma.user.findFirst({
      where: { id: userId, suspendedAt: null },
      select: { role: true },
    });
    if (user?.role !== "USER") throw new AppError(403, "FORBIDDEN", "Customer account required");
    const plan = await prisma.productPlan.findFirst({
      where: { id: planId, isActive: true, source: "SUPPLIER", product: { isActive: true } },
      include: { product: { select: { type: true } } },
    });
    if (!plan) throw new AppError(404, "NOT_FOUND", "Plan not found");
    if (plan.supplierInquiryOnly)
      throw new AppError(409, "SUPPLIER_INQUIRY_ONLY", "Contact support for this plan");
    const variant = readVariant(plan.variant);
    const autoSupported =
      variant?.delivery === "AUTOMATIC" && ["ACCOUNT", "CODE"].includes(variant.fulfillment);
    const inviteSupported = variant?.fulfillment === "INVITE";
    if (!variant || (!autoSupported && !inviteSupported)) throw unavailable();
    const gateway = await getGatewayConfig();
    const manualSupplier = manualSupplierCardReady(gateway);
    const selected = await selectSupplierPurchase(
      { ...plan, productType: plan.product.type },
      registry,
      undefined,
      true,
    );
    const terms = sellerTerms([selected.offer]);
    const methods = {
      online:
        !manualSupplier &&
        !(env.isProduction && gateway.provider === "mock") &&
        !isOnlinePaymentBlocked(gateway),
      digipay: !manualSupplier && isDigipayEnabled(),
      paystar: !manualSupplier && isPaystarCheckoutAvailable(gateway),
      cardToCard:
        (manualSupplier || supplierCardReady(gateway)) && selected.expiry - Date.now() >= 300000,
    };
    if (!methods.online && !methods.digipay && !methods.paystar && !methods.cardToCard)
      throw new AppError(503, "METHOD_UNAVAILABLE", "No safe payment method is available");
    const saved = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
      if (
        (
          await tx.user.findFirst({
            where: { id: userId, suspendedAt: null },
            select: { role: true },
          })
        )?.role !== "USER"
      )
        throw new AppError(403, "FORBIDDEN", "Customer account required");
      const open = await tx.supplierCheckoutQuote.count({
        where: { userId, orderId: null, expiresAt: { gt: new Date() } },
      });
      if (open >= 15)
        throw new AppError(429, "QUOTE_LIMIT", "Use or wait for an existing quote to expire");
      return tx.supplierCheckoutQuote.create({
        data: {
          userId,
          planId,
          signature: selected.signature,
          amount: selected.price,
          expiresAt: new Date(selected.expiry),
          selection: {
            supplier: selected.offer.supplier,
            externalId: selected.offer.externalId,
            fingerprint: selected.offer.fingerprint,
            quoteId: selected.quote.quoteId,
            maximumCost: selected.quote.cost,
            currency: selected.quote.currency,
          },
          snapshot: {
            manualSupplier,
            sellerTerms: terms,
            source: "SUPPLIER",
            label: plan.label,
            variant,
            // Part of the fulfillment signature. Customer-facing duration lives in sellerTerms.
            durationDays: plan.durationDays,
          },
        },
      });
    });
    return {
      ...quoteDTO(saved),
      sellerTerms: terms,
      methods,
      ...(manualSupplier ? { manualSupplier: true } : {}),
      fx: selected.fx,
    };
  }
  async function response(orderId: string) {
    const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    const metadata = order.paymentMetadata as Record<string, Prisma.JsonValue> | null;
    const summary = {
      order: {
        id: order.id,
        totalAmount: Number(order.totalAmount),
        currency: order.currency,
        paymentStatus: order.paymentStatus,
      },
    };
    if (order.paidAt) return summary;
    if (order.paymentStatus === "EXPIRED") throw expired();
    if (order.paymentProvider === "CARD_TO_CARD") {
      const blu = readBluInvoice(order.paymentMetadata);
      const manual = readManualSupplier(order.paymentMetadata);
      const invoice = manual ?? (blu?.supplierCheckout ? blu : null);
      if (manual && order.paymentStatus === "REJECTED") throw expired();
      if (!invoice || Date.parse(invoice.expiresAt) <= Date.now()) throw expired();
      return {
        ...summary,
        cardToCard: {
          number: invoice.number,
          holder: invoice.holder,
          bank: invoice.bank,
          amount: Number(order.totalAmount),
          currency: order.currency,
        },
      };
    }
    if (!order.paymentAuthority && order.paymentStatus === "FAILED")
      throw new AppError(
        502,
        "PAYMENT_INITIALIZATION_FAILED",
        "Request a new quote; no supplier purchase was sent",
      );
    if (!order.paymentAuthority || typeof metadata?.redirectUrl !== "string")
      throw new AppError(
        409,
        "PAYMENT_INITIALIZING",
        "Payment is still initializing; retry the same quote",
      );
    return {
      ...summary,
      payment: { authority: order.paymentAuthority, redirectUrl: metadata.redirectUrl },
    };
  }
  async function createWithStatus(
    userId: string,
    quoteId: string,
    method: "online" | "digipay" | "paystar" | "card_to_card" = "online",
    cart?: CartPayment,
    cellNumber?: string,
  ) {
    if (!available) throw unavailable();
    if (method === "digipay" && !isDigipayEnabled()) throw unavailable();
    const pending = await prisma.supplierCheckoutQuote.findFirst({
      where: { id: quoteId, userId },
      include: {
        plan: { include: { product: { select: { type: true, isActive: true } } } },
        user: { select: { role: true, suspendedAt: true } },
      },
    });
    if (!pending) {
      if (cart) throw expired();
      throw new AppError(404, "NOT_FOUND", "Quote not found");
    }
    if (cart && pending.expiresAt <= new Date()) throw expired();
    if (pending.user.role !== "USER" || pending.user.suspendedAt)
      throw new AppError(403, "FORBIDDEN", "Customer account required");
    if (pending.plan.supplierInquiryOnly)
      throw new AppError(409, "SUPPLIER_INQUIRY_ONLY", "Contact support for this plan");
    if (!pending.orderId) {
      if (
        pending.expiresAt <= new Date() ||
        !pending.plan.isActive ||
        !pending.plan.product.isActive
      )
        throw expired();
      const original = selectionSchema.parse(pending.selection);
      const fresh = await selectSupplierPurchase(
        { ...pending.plan, productType: pending.plan.product.type },
        registry,
        undefined,
        true,
      ).catch((error: unknown) => {
        if (cart) throw cartChanged();
        if (!(error instanceof AppError)) throw error;
        if (error.code === "SUPPLIER_PURCHASE_UNSUPPORTED")
          throw new AppError(409, "OUT_OF_STOCK", "Supplier stock is no longer available");
        throw error;
      });
      if (
        fresh.price.gt(pending.amount) ||
        fresh.offer.supplier !== original.supplier ||
        fresh.offer.externalId !== original.externalId ||
        fresh.offer.fingerprint !== original.fingerprint ||
        fresh.quote.currency !== original.currency ||
        new Prisma.Decimal(fresh.quote.cost).gt(original.maximumCost)
      )
        throw cart ? cartChanged() : expired();
    }
    const provider =
      method === "online"
        ? await getPaymentProvider()
        : method === "paystar"
          ? await getPaystarCheckoutProvider()
          : null;
    const gateway = method === "card_to_card" ? await getGatewayConfig() : null;
    const reserved = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR NO KEY UPDATE`;
      await tx.$queryRaw`SELECT id FROM supplier_checkout_quotes WHERE id = ${quoteId} FOR UPDATE`;
      let q = await tx.supplierCheckoutQuote.findFirst({
        where: { id: quoteId, userId },
        include: {
          plan: { include: { product: { select: { isActive: true, name: true } } } },
          user: { select: { role: true, suspendedAt: true, phone: true } },
        },
      });
      if (!q) throw new AppError(404, "NOT_FOUND", "Quote not found");
      if (q.user.role !== "USER" || q.user.suspendedAt)
        throw new AppError(403, "FORBIDDEN", "Customer account required");
      if (q.plan.supplierInquiryOnly)
        throw new AppError(409, "SUPPLIER_INQUIRY_ONLY", "Contact support for this plan");
      const resolvedCell =
        method === "digipay" ? normalizeIranCellNumber(cellNumber ?? q.user.phone) : null;
      if (method === "digipay" && !resolvedCell)
        throw new AppError(
          400,
          "INVALID_CELL_NUMBER",
          "A valid Iranian mobile number (09xxxxxxxxx) is required",
        );
      if (q.orderId) {
        if (cart) {
          const line = await lockCartLine(tx, userId, cart.lineId);
          if (line.orderId !== q.orderId || line.planId !== q.planId) throw cartChanged();
        }
        const existing = await tx.order.findUniqueOrThrow({
          where: { id: q.orderId },
          select: { paidAt: true, paymentProvider: true },
        });
        if (
          (method === "card_to_card") !== (existing.paymentProvider === "CARD_TO_CARD") ||
          (method === "digipay") !== (existing.paymentProvider === "DIGIPAY") ||
          (provider?.name === "PAYSTAR") !== (existing.paymentProvider === "PAYSTAR")
        )
          throw new AppError(409, "QUOTE_ALREADY_USED", "This quote already has a payment method");
        if (!existing.paidAt && q.expiresAt.getTime() <= Date.now()) throw expired();
        return {
          id: q.orderId,
          created: false,
          cellNumber: resolvedCell,
          product: q.plan.product.name,
        };
      }
      await assertNoWelcomeCheckout(tx, userId);
      let customerEmail: string | null = null;
      let appliedCode: string | undefined;
      if (cart) {
        const line = await lockCartLine(tx, userId, cart.lineId);
        if (
          line.orderId ||
          line.quantity !== 1 ||
          line.planId !== q.planId ||
          line.expiresAt <= new Date() ||
          line.signature !== cartSignature(q.plan)
        )
          throw cartChanged();
        customerEmail = line.customerEmail?.trim() || null;
        const invoice = await checkedCartTotal(tx, userId, q.amount, cart);
        appliedCode = invoice.appliedCode;
        if (invoice.discount.gt(0)) {
          await tx.supplierCheckoutQuote.update({
            where: { id: q.id },
            data: {
              amount: invoice.total,
              snapshot: {
                ...(q.snapshot as Prisma.JsonObject),
                cartSubtotal: invoice.subtotal.toString(),
                cartDiscount: invoice.discount.toString(),
              },
            },
          });
          q = {
            ...q,
            amount: invoice.total,
            snapshot: {
              ...(q.snapshot as Prisma.JsonObject),
              cartSubtotal: invoice.subtotal.toString(),
              cartDiscount: invoice.discount.toString(),
            },
          };
        }
      }
      if (q.expiresAt.getTime() <= Date.now()) throw expired();
      const variant = readVariant(q.plan.variant);
      if (
        !variant ||
        q.plan.source !== "SUPPLIER" ||
        !q.plan.isActive ||
        !q.plan.product.isActive ||
        variantKey(variant, q.plan.durationDays) !== q.signature
      )
        throw expired();
      if (variant.fulfillment === "INVITE" && !customerEmail)
        throw new AppError(
          400,
          "INVITE_EMAIL_REQUIRED",
          "Customer email is required for this plan",
        );
      const selected = selectionSchema.parse(q.selection);
      const manual =
        typeof q.snapshot === "object" &&
        q.snapshot !== null &&
        !Array.isArray(q.snapshot) &&
        q.snapshot.manualSupplier === true;
      if (manual && (method !== "card_to_card" || !gateway || !manualSupplierCardReady(gateway)))
        throw unavailable();
      const adapter = registry.get(selected.supplier);
      if (!supplierSupported(adapter)) throw unavailable();
      let invoice: Awaited<ReturnType<typeof reserveBluInvoice>> | null = null;
      if (method === "card_to_card") {
        if (
          !gateway ||
          (!manual && !supplierCardReady(gateway)) ||
          q.expiresAt.getTime() - Date.now() < 60000
        )
          throw new AppError(
            409,
            "SUPPLIER_QUOTE_EXPIRED",
            "Request a fresh price before transferring",
          );
        if (
          await tx.order.count({
            where: {
              userId,
              paymentProvider: "CARD_TO_CARD",
              paymentStatus: {
                in: manual
                  ? ["PENDING", "PENDING_REVIEW"]
                  : ["PENDING", "PENDING_REVIEW", "REJECTED"],
              },
              supplierCheckoutQuotes: { some: {} },
              OR: [
                { supplierCheckoutQuotes: { some: { expiresAt: { gt: new Date() } } } },
                { bluBankClaim: { isNot: null } },
              ],
            },
          })
        )
          throw new AppError(
            409,
            "BLU_STOCK_ORDER_OPEN",
            "An existing card invoice is awaiting payment",
          );
        if (!manual) invoice = await reserveBluInvoice(tx, gateway, q.amount, "IRR");
      }
      const amount = invoice?.totalAmount ?? q.amount;
      const order = await tx.order.create({
        data: {
          userId,
          welcomeGift: isWelcomeCode(appliedCode),
          totalAmount: amount,
          currency: "IRR",
          paymentStatus: "PENDING",
          paymentProvider:
            method === "card_to_card"
              ? "CARD_TO_CARD"
              : method === "digipay"
                ? "DIGIPAY"
                : provider!.name,
          ...(invoice ? { bluInvoiceKey: invoice.bluInvoiceKey } : {}),
          paymentMetadata:
            manual && gateway
              ? {
                  manualSupplier: true,
                  quoteId: q.id,
                  number: gateway.cardNumber,
                  holder: gateway.cardHolder,
                  bank: gateway.cardBank,
                  expiresAt: q.expiresAt.toISOString(),
                }
              : invoice
                ? {
                    ...invoice.paymentMetadata,
                    supplierCheckout: true,
                    expiresAt: q.expiresAt.toISOString(),
                  }
                : {
                    purpose: "SUPPLIER_CHECKOUT",
                    quoteId: q.id,
                    ...(method === "digipay" ? { digipay: true, amountIrr: Number(amount) } : {}),
                  },
          items: {
            create: {
              productId: q.plan.productId,
              planId: q.planId,
              quantity: 1,
              unitPrice: amount,
              lineTotal: amount,
              customerEmail: variant.fulfillment === "INVITE" ? customerEmail : null,
              planSnapshot: q.snapshot as Prisma.InputJsonValue,
            },
          },
        },
        include: { items: { select: { id: true } } },
      });
      if (appliedCode && !isWelcomeCode(appliedCode))
        await claimDbDiscountCode(tx, { code: appliedCode, userId, orderId: order.id });
      const orderItemId = order.items[0].id;
      const job = await tx.supplierFulfillment.create({
        data: {
          orderId: order.id,
          orderItemId,
          reference: "oosta-checkout-" + q.id,
          supplier: selected.supplier,
          externalId: selected.externalId,
          variantKey: q.signature,
          fingerprint: selected.fingerprint,
          quoteId: selected.quoteId,
          maximumCost: selected.maximumCost,
          approvedCost: manual ? selected.maximumCost : null,
          currency: selected.currency,
          expiresAt: q.expiresAt,
          customerEmail: variant.fulfillment === "INVITE" ? customerEmail : null,
          state: "AWAITING_PAYMENT",
        },
      });
      await tx.supplierCheckoutQuote.update({
        where: { id: q.id },
        data: { orderId: order.id, orderItemId },
      });
      if (cart)
        await tx.cartLine.update({ where: { id: cart.lineId }, data: { orderId: order.id } });
      if (adapter.capabilities.walletExposure && !adapter.capabilities.autoLiveWallet && !manual) {
        try {
          await reserveWallet(tx, job);
        } catch (error) {
          if (!isWalletShortfall(error)) throw error;
        }
      }
      return {
        id: order.id,
        created: true,
        product: q.plan.product.name,
        plan: q.plan.label,
        planId: q.planId,
        cellNumber: resolvedCell,
      };
    });
    if (reserved.created && method === "card_to_card") void notifyOrderCreated(reserved.id);
    if (!reserved.created || method === "card_to_card")
      return { started: reserved.created, body: await response(reserved.id) };
    if (!provider && method !== "digipay") throw unavailable();
    const order = await prisma.order.findUniqueOrThrow({ where: { id: reserved.id } });
    try {
      const payment =
        method === "digipay"
          ? await createDigipayTicket({
              orderId: order.id,
              amountIrr: Number(order.totalAmount),
              cellNumber: reserved.cellNumber!,
              callbackUrl: digipayCallbackUrl(),
              items: [
                {
                  productCode: reserved.planId!,
                  brand: reserved.product!,
                  count: 1,
                },
              ],
            }).then((ticket) => ({
              provider: "DIGIPAY" as const,
              authority: ticket.ticket,
              redirectUrl: ticket.redirectUrl,
              verificationContext: undefined,
            }))
          : await provider!.createPayment({
              orderId: order.id,
              amount: Number(order.totalAmount),
              currency: order.currency,
              description: "Oosta order " + order.id,
              callbackUrl: env.WEB_BASE_URL + "/checkout/callback",
            });
      const expectedProvider = method === "digipay" ? "DIGIPAY" : provider!.name;
      if (payment.provider !== expectedProvider) throw new Error("Provider identity mismatch");
      const url = new URL(payment.redirectUrl);
      if (!["https:", ...(!env.isProduction ? ["http:"] : [])].includes(url.protocol))
        throw new Error("Invalid payment redirect");
      await prisma.order.updateMany({
        where: {
          id: order.id,
          paymentProvider: expectedProvider,
          paymentStatus: "PENDING",
          paymentAuthority: null,
          paidAt: null,
          paymentRefId: null,
        },
        data: {
          paymentAuthority: payment.authority,
          paymentMetadata: {
            purpose: "SUPPLIER_CHECKOUT",
            quoteId,
            ...(method === "digipay"
              ? { digipay: true, amountIrr: Number(order.totalAmount) }
              : {}),
            redirectUrl: payment.redirectUrl,
            verificationContext: (payment.verificationContext ?? null) as Prisma.InputJsonValue,
          },
        },
      });
    } catch {
      await expireOnlineSupplierOrder(order.id, null);
      throw new AppError(
        502,
        "PAYMENT_INITIALIZATION_FAILED",
        "Payment could not be initialized; no supplier purchase was sent",
      );
    }
    void notifyOrderCreated(order.id);
    return { started: true, body: await response(order.id) };
  }

  async function createCombinedOrder(
    userId: string,
    payment: CartPayment,
    quoteIds: Record<string, string>,
    method: "online" | "card_to_card" = "card_to_card",
  ) {
    if (!available) throw unavailable();
    if (method !== "card_to_card")
      throw new AppError(
        409,
        "METHOD_UNAVAILABLE",
        "Combined supplier checkout supports card-to-card payment only",
      );
    const gateway = await getGatewayConfig();
    if (!gateway.cardEnabled || !/^\d{16}$/.test(gateway.cardNumber) || !gateway.cardHolder.trim())
      throw new AppError(409, "METHOD_UNAVAILABLE", "Card payment is unavailable");
    const ids = [payment.lineId, ...(payment.extraIds ?? [])].sort();
    if (ids.length < 2) throw cartChanged();

    const preLines = await prisma.cartLine.findMany({
      where: { id: { in: ids }, userId },
      include: { plan: { include: { product: { select: { type: true } } } } },
    });
    if (preLines.length !== ids.length) throw cartChanged();
    const alreadyOrdered = preLines.every(
      (line) => line.orderId && line.orderId === preLines[0].orderId,
    );
    if (!alreadyOrdered) {
      const supplierLines = preLines.filter((line) => line.plan.source === "SUPPLIER");
      const supplierLineIdSet = new Set(supplierLines.map((line) => line.id));
      if (
        !supplierLines.length ||
        Object.keys(quoteIds).length !== supplierLines.length ||
        !Object.keys(quoteIds).every((key) => supplierLineIdSet.has(key))
      )
        throw cartChanged();
      for (const line of supplierLines) {
        const qId = quoteIds[line.id];
        if (!qId) throw cartChanged();
        const pending = await prisma.supplierCheckoutQuote.findFirst({
          where: { id: qId, userId },
          include: { plan: { include: { product: { select: { type: true } } } } },
        });
        if (!pending) throw cartChanged();
        if (pending.expiresAt <= new Date()) throw expired();
        if (pending.orderId || pending.planId !== line.planId) throw cartChanged();
        const original = selectionSchema.parse(pending.selection);
        const fresh = await selectSupplierPurchase(
          { ...pending.plan, productType: pending.plan.product.type },
          registry,
          undefined,
          true,
        ).catch(() => {
          throw cartChanged();
        });
        if (
          fresh.price.gt(pending.amount) ||
          fresh.offer.supplier !== original.supplier ||
          fresh.offer.externalId !== original.externalId ||
          fresh.offer.fingerprint !== original.fingerprint ||
          fresh.quote.currency !== original.currency ||
          new Prisma.Decimal(fresh.quote.cost).gt(original.maximumCost)
        )
          throw cartChanged();
      }
    }

    const reserved = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR NO KEY UPDATE`;
      const actor = await tx.user.findUnique({
        where: { id: userId },
        select: { role: true, suspendedAt: true },
      });
      if (actor?.role !== "USER" || actor.suspendedAt)
        throw new AppError(403, "FORBIDDEN", "Customer account required");
      const carts = [];
      for (const id of ids) carts.push(await lockCartLine(tx, userId, id));
      const existingOrderId = carts[0].orderId;
      if (existingOrderId) {
        if (carts.some((line) => line.orderId !== existingOrderId)) throw cartChanged();
        const existing = await tx.order.findFirstOrThrow({
          where: { id: existingOrderId, userId },
        });
        const meta = existing.paymentMetadata as Prisma.JsonObject | null;
        if (
          JSON.stringify(meta?.cartLineIds) !== JSON.stringify(ids) ||
          existing.paymentProvider !== "CARD_TO_CARD" ||
          !["PENDING", "PENDING_REVIEW", "PAID_PENDING_FULFILLMENT", "PAID"].includes(
            existing.paymentStatus,
          )
        )
          throw cartChanged();
        return { id: existing.id, created: false as const };
      }
      if (carts.some((line) => line.orderId !== null)) throw cartChanged();
      if (
        carts.some((line) => line.quantity < 1) ||
        carts.reduce((sum, line) => sum + line.quantity, 0) > CART_LIMIT
      )
        throw cartChanged();

      const plans = await tx.productPlan.findMany({
        where: { id: { in: carts.map((line) => line.planId) } },
        include: { product: { select: { isActive: true, name: true } } },
      });
      const currency = resolveCartCurrency(
        carts.map((line) => {
          const plan = plans.find((candidate) => candidate.id === line.planId);
          if (!plan) throw cartChanged();
          return { currency: plan.currency, source: plan.source };
        }),
      );
      if (currency !== "IRR") throw cartChanged();

      const lockedQuoteIds = carts
        .map((line) => {
          const plan = plans.find((candidate) => candidate.id === line.planId);
          return plan?.source === "SUPPLIER" ? quoteIds[line.id] : null;
        })
        .filter((id): id is string => typeof id === "string")
        .sort();
      if (!lockedQuoteIds.length || new Set(lockedQuoteIds).size !== lockedQuoteIds.length)
        throw cartChanged();
      for (const qId of lockedQuoteIds) {
        await tx.$queryRaw`SELECT id FROM supplier_checkout_quotes WHERE id = ${qId} FOR UPDATE`;
      }
      const quoteRows = await tx.supplierCheckoutQuote.findMany({
        where: { id: { in: lockedQuoteIds }, userId },
      });
      if (quoteRows.length !== lockedQuoteIds.length) throw cartChanged();

      const items = await Promise.all(
        carts.map(async (line) => {
          const plan = plans.find((candidate) => candidate.id === line.planId);
          if (
            !plan ||
            !(await isCartPlanAvailable(tx, userId, plan)) ||
            !plan.isActive ||
            plan.supplierInquiryOnly ||
            line.expiresAt <= new Date() ||
            cartSignature(plan) !== line.signature
          )
            throw cartChanged();
          if (plan.source === "SUPPLIER") {
            if (line.quantity !== 1) throw cartChanged();
            const q = quoteRows.find((candidate) => candidate.id === quoteIds[line.id]);
            const variant = readVariant(plan.variant);
            const autoSupported =
              variant?.delivery === "AUTOMATIC" &&
              ["ACCOUNT", "CODE"].includes(variant.fulfillment);
            const inviteSupported = variant?.fulfillment === "INVITE";
            if (
              !q ||
              q.orderId ||
              q.planId !== plan.id ||
              !variant ||
              (!autoSupported && !inviteSupported) ||
              variantKey(variant, plan.durationDays) !== q.signature
            )
              throw cartChanged();
            if (inviteSupported && !line.customerEmail?.trim())
              throw new AppError(
                400,
                "INVITE_EMAIL_REQUIRED",
                "Customer email is required for this plan",
              );
            if (q.expiresAt.getTime() - Date.now() < 60000) throw expired();
            return {
              line,
              plan,
              quote: q,
              selected: selectionSchema.parse(q.selection),
              manual:
                typeof q.snapshot === "object" &&
                q.snapshot !== null &&
                !Array.isArray(q.snapshot) &&
                q.snapshot.manualSupplier === true,
              price: toIrr(q.amount, "IRR"),
            };
          }
          return {
            line,
            plan,
            quote: null,
            selected: null,
            manual: null,
            price: toIrr(cartPlanPrice(plan), plan.currency).mul(line.quantity),
          };
        }),
      );

      const supplierItems = items.filter((item) => item.quote !== null);
      if (!supplierItems.length) throw cartChanged();
      const manual = supplierItems[0].manual === true;
      if (supplierItems.some((item) => item.manual !== manual)) throw cartChanged();
      if (manual && !manualSupplierCardReady(gateway)) throw unavailable();
      if (!manual && !supplierCardReady(gateway)) throw unavailable();
      for (const item of supplierItems) {
        if (!supplierSupported(registry.get(item.selected!.supplier))) throw unavailable();
      }

      if (
        cartRevision(
          items.map(({ line, price, quote }) => ({ line, price, quoteId: quote?.id })),
        ) !== payment.revision
      )
        throw cartChanged();

      await assertNoWelcomeCheckout(tx, userId);
      const subtotal = items.reduce((sum, item) => sum.add(item.price), new Prisma.Decimal(0));
      const baseSubtotal = items.reduce(
        (sum, { quote, price, line, plan }) =>
          sum.add(quote ? price : toIrr(plan.price, plan.currency).mul(line.quantity)),
        new Prisma.Decimal(0),
      );
      const invoice = await checkedCartTotal(tx, userId, subtotal, payment, currency, baseSubtotal);

      if (
        await tx.order.count({
          where: {
            userId,
            paymentProvider: "CARD_TO_CARD",
            paymentStatus: {
              in: manual
                ? ["PENDING", "PENDING_REVIEW"]
                : ["PENDING", "PENDING_REVIEW", "REJECTED"],
            },
            supplierCheckoutQuotes: { some: {} },
            OR: [
              { supplierCheckoutQuotes: { some: { expiresAt: { gt: new Date() } } } },
              { bluBankClaim: { isNot: null } },
            ],
          },
        })
      )
        throw new AppError(
          409,
          "BLU_STOCK_ORDER_OPEN",
          "An existing card invoice is awaiting payment",
        );

      const blu = manual ? null : await reserveBluInvoice(tx, gateway, invoice.total, "IRR");
      const amount = blu?.totalAmount ?? invoice.total;
      const minDeadline = Math.min(
        ...carts.map((line) => line.expiresAt.getTime()),
        ...supplierItems.map((item) => item.quote!.expiresAt.getTime()),
        ...(blu ? [Date.parse(blu.paymentMetadata.expiresAt)] : []),
      );
      const expiresAt = new Date(minDeadline);
      const hasInternal = items.some((item) => item.quote === null);
      const allocations = allocateOrderAmounts(
        items.map((item) => item.price),
        amount,
        0,
      );

      const order = await tx.order.create({
        data: {
          userId,
          welcomeGift: isWelcomeCode(invoice.appliedCode),
          totalAmount: amount,
          currency: "IRR",
          paymentStatus: "PENDING",
          paymentProvider: "CARD_TO_CARD",
          ...(blu ? { bluInvoiceKey: blu.bluInvoiceKey } : {}),
          paymentMetadata: {
            combinedCart: true,
            cartLineIds: ids,
            cartSubtotal: invoice.subtotal.toString(),
            cartDiscount: invoice.discount.toString(),
            cartExpiresAt: expiresAt.toISOString(),
            ...(hasInternal ? { cartStockHeld: true, stockHeld: true } : {}),
            ...(manual
              ? {
                  manualSupplier: true,
                  quoteIds: Object.fromEntries(
                    supplierItems.map((item) => [item.line.id, item.quote!.id]),
                  ),
                  number: gateway.cardNumber,
                  holder: gateway.cardHolder,
                  bank: gateway.cardBank,
                  expiresAt: expiresAt.toISOString(),
                }
              : {
                  ...blu!.paymentMetadata,
                  supplierCheckout: true,
                  ...(hasInternal ? { stockHeld: true } : {}),
                  expiresAt: expiresAt.toISOString(),
                }),
          },
          items: {
            create: items.map(({ line, plan, quote }, index) => {
              const lineTotal = allocations[index];
              const variant = readVariant(plan.variant);
              const customerEmail =
                plan.source === "SUPPLIER" && variant?.fulfillment === "INVITE"
                  ? (line.customerEmail?.trim() ?? null)
                  : null;
              return {
                productId: plan.productId,
                planId: plan.id,
                quantity: line.quantity,
                unitPrice: lineTotal.div(line.quantity).toDecimalPlaces(0),
                lineTotal,
                customerEmail,
                planSnapshot: quote ? quote.snapshot as Prisma.InputJsonValue : {
                  label: plan.label,
                  variant,
                  source: plan.source,
                  durationDays: plan.durationDays,
                } as Prisma.InputJsonValue,
              };
            }),
          },
        },
        include: { items: { select: { id: true, planId: true } } },
      });

      const createdJobs = [];
      for (let index = 0; index < items.length; index++) {
        const source = items[index];
        const orderItem = order.items.find((item) => item.planId === source.plan.id);
        if (!orderItem) throw cartChanged();
        const lineTotal = allocations[index];
        if (source.quote && source.selected) {
          const inviteEmail =
            readVariant(source.plan.variant)?.fulfillment === "INVITE"
              ? (source.line.customerEmail?.trim() ?? null)
              : null;
          const job = await tx.supplierFulfillment.create({
            data: {
              orderId: order.id,
              orderItemId: orderItem.id,
              reference: "oosta-checkout-" + source.quote.id,
              supplier: source.selected.supplier,
              externalId: source.selected.externalId,
              variantKey: source.quote.signature,
              fingerprint: source.selected.fingerprint,
              quoteId: source.selected.quoteId,
              maximumCost: source.selected.maximumCost,
              approvedCost: manual ? source.selected.maximumCost : null,
              currency: source.selected.currency,
              expiresAt: source.quote.expiresAt,
              customerEmail: inviteEmail,
              state: "AWAITING_PAYMENT",
            },
          });
          createdJobs.push(job);
          await tx.supplierCheckoutQuote.update({
            where: { id: source.quote.id },
            data: { orderId: order.id, orderItemId: orderItem.id, amount: lineTotal },
          });
        } else {
          const held = await tx.inventoryItem.updateMany({
            where: {
              cartLineId: source.line.id,
              status: "RESERVED",
              productId: source.plan.productId,
              planId: orderItem.planId,
            },
            data: { cartLineId: null, orderItemId: orderItem.id },
          });
          const needed = source.line.quantity - held.count;
          if (needed < 0) throw cartChanged();
          if (needed)
            await claimAvailableStock(
              tx,
              { ...orderItem, quantity: needed, productId: source.plan.productId },
              "RESERVED",
            );
        }
      }

      if (invoice.appliedCode && !isWelcomeCode(invoice.appliedCode))
        await claimDbDiscountCode(tx, { code: invoice.appliedCode, userId, orderId: order.id });
      await tx.cartLine.updateMany({ where: { id: { in: ids } }, data: { orderId: order.id } });
      if (!manual && createdJobs.length === 1) {
        const adapter = registry.get(createdJobs[0].supplier as (typeof supplierIds)[number]);
        if (adapter?.capabilities.walletExposure && !adapter.capabilities.autoLiveWallet) {
          try {
            await reserveWallet(tx, createdJobs[0]);
          } catch (error) {
            if (!isWalletShortfall(error)) throw error;
          }
        }
      }
      return {
        id: order.id,
        created: true as const,
      };
    });
    if (reserved.created) invalidateCatalogCache();

    if (reserved.created) void notifyOrderCreated(reserved.id);

    return { started: reserved.created, body: await response(reserved.id) };
  }

  async function create(
    userId: string,
    quoteId: string,
    method?: "online" | "digipay" | "paystar" | "card_to_card",
    cart?: CartPayment,
    cellNumber?: string,
  ) {
    return (await createWithStatus(userId, quoteId, method, cart, cellNumber)).body;
  }
  async function recover(orderId: string) {
    const jobs = await prisma.supplierFulfillment.findMany({
      where: { orderId, state: { in: ["READY", "SENDING", "PENDING", "UNCERTAIN"] } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    for (const job of jobs) {
      try {
        if (job.state === "READY") await processSupplierFulfillment(job.id, registry);
        else if (["SENDING", "PENDING", "UNCERTAIN"].includes(job.state))
          await reconcileSupplierFulfillment(job.id, registry);
      } catch {
        console.error("[supplier-checkout] recovery pending", job.id);
      } finally {
        // A failed lookup must move behind other paid jobs instead of monopolizing the batch.
        try {
          await prisma.supplierFulfillment.updateMany({
            where: { id: job.id, state: { in: ["READY", "SENDING", "PENDING", "UNCERTAIN"] } },
            data: { updatedAt: new Date() },
          });
        } catch {
          console.error("[supplier-checkout] recovery attempt not recorded", job.id);
        }
      }
    }
  }
  async function settleVerifiedSupplierOrder(
    initial: {
      id: string;
      paymentAuthority: string | null;
      paymentProvider: string | null;
      totalAmount: Prisma.Decimal;
      currency: string;
    },
    refId: string | null,
  ) {
    const late = await prisma.$transaction(async (tx) => {
      await lockOrder(tx, initial.id);
      const current = await tx.order.findUniqueOrThrow({ where: { id: initial.id } });
      if (
        current.paidAt ||
        current.paymentRefId ||
        current.paymentAuthority !== initial.paymentAuthority ||
        current.paymentProvider !== initial.paymentProvider ||
        !current.totalAmount.eq(initial.totalAmount) ||
        current.currency !== initial.currency ||
        !["PENDING", "FAILED", "EXPIRED"].includes(current.paymentStatus)
      )
        return;
      if (!refId) {
        if (current.paymentStatus !== "EXPIRED")
          await tx.order.update({ where: { id: current.id }, data: { paymentStatus: "FAILED" } });
        return;
      }
      const job = await tx.supplierFulfillment.findFirst({ where: { orderId: current.id } });
      const closed = current.paymentStatus === "EXPIRED" || job?.state === "NO_CHARGE";
      if (
        closed &&
        current.paymentProvider !== "ZARINPAL" &&
        current.paymentProvider !== "PAYSTAR" &&
        current.paymentProvider !== "DIGIPAY"
      )
        return;
      await tx.order.update({
        where: { id: current.id },
        data: {
          paymentStatus: "PAID_PENDING_FULFILLMENT",
          paidAt: new Date(),
          paymentRefId: refId,
          ...(closed && {
            paymentMetadata: {
              ...(current.paymentMetadata as Prisma.JsonObject),
              lateCartPayment: true,
            },
          }),
        },
      });
      await tx.supplierFulfillment.updateMany({
        where: {
          orderId: current.id,
          state: { in: closed ? ["AWAITING_PAYMENT", "NO_CHARGE"] : ["AWAITING_PAYMENT"] },
        },
        // A late payment reaches REVIEW before any supplier call, so it carries the
        // pre-purchase marker that lets the admin record a refund safely.
        data: closed
          ? { state: "REVIEW", result: { reason: PRECHECK_REVIEW, latePayment: true } }
          : { state: "READY" },
      });
      return closed;
    });
    if (late) {
      void notifyAdmin(
        `پرداخت آنلاین سفارش تأمین‌کننده #${initial.id.slice(-8)} پس از انقضای فاکتور تأیید شد و در انتظار بررسی است.`,
      ).catch(() => {});
    } else if (late === false) {
      void notifySupplierOrderPaid(initial.id, refId).catch(() => {});
      await recover(initial.id);
    }
  }
  async function notifySupplierOrderPaid(orderId: string, refId: string | null) {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: {
        user: { select: { name: true, email: true, phone: true } },
        items: {
          include: {
            product: { select: { name: true } },
            plan: { select: { label: true } },
          },
        },
      },
    });
    if (!order) return;
    const providerMap: Record<string, string> = {
      DIGIPAY: "دیجی‌پی",
      ZARINPAL: "زرین‌پال",
      PAYSTAR: "پی‌استار",
      CARD_TO_CARD: "کارت‌به‌کارت",
    };
    const providerLabel = providerMap[order.paymentProvider ?? ""] ?? "آنلاین";
    const totalNum = Number(order.totalAmount);
    const amountLabel =
      order.currency === "IRR"
        ? `${Math.round(totalNum / 10).toLocaleString("fa-IR")} تومان`
        : order.currency === "IRT"
          ? `${totalNum.toLocaleString("fa-IR")} تومان`
          : `${totalNum.toLocaleString("en-US")} ${order.currency}`;
    const who = order.user.email ?? order.user.phone ?? order.user.name;
    const itemLines = order.items.flatMap((i) => {
      const rows = [`• ${i.product.name} — ${i.plan.label} × ${i.quantity}`];
      if (i.customerEmail) rows.push(`  ایمیل دعوت‌نامه: ${i.customerEmail}`);
      return rows;
    });
    const lines = [
      "💰 سفارش جدید پرداخت شد!",
      "",
      `سفارش #${order.id.slice(-8)} — ${amountLabel} (${providerLabel})`,
      `خریدار: ${order.user.name} (${who})`,
      ...itemLines,
      ...(refId ? [`کد پیگیری درگاه: ${refId}`] : []),
      "وضعیت: ارسال خودکار به تأمین‌کننده آغاز شد",
    ];
    await notifyAdmin(lines.join("\n"));
  }
  async function supplierOrderOutcome(orderId: string) {
    const current = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    return {
      status:
        current.paymentStatus === "PAID"
          ? ("paid" as const)
          : current.paidAt
            ? ("pending" as const)
            : ("failed" as const),
      orderId: current.id,
    };
  }
  async function verify(authority: string, status: string) {
    const initial = await prisma.order.findUnique({
      where: { paymentAuthority: authority },
      include: { supplierCheckoutQuotes: { select: { userId: true } } },
    });
    if (!initial?.supplierCheckoutQuotes.length) return null;
    if (initial.supplierCheckoutQuotes.some((quote) => quote.userId !== initial.userId))
      throw new AppError(409, "ORDER_CLOSED", "Order is closed");
    if (initial.paymentStatus === "PAID") return supplierOrderOutcome(initial.id);
    if (initial.paymentStatus === "REFUNDED")
      throw new AppError(409, "ORDER_CLOSED", "Order is closed");
    if (
      initial.paymentStatus === "EXPIRED" &&
      ((initial.paymentProvider !== "ZARINPAL" && initial.paymentProvider !== "PAYSTAR") ||
        status !== "OK")
    )
      return supplierOrderOutcome(initial.id);
    const context = initial.paymentMetadata as Prisma.JsonObject | null;
    if (initial.paymentStatus === "PAID_PENDING_FULFILLMENT" && initial.paidAt) {
      if (context?.lateCartPayment !== true) await recover(initial.id);
      return supplierOrderOutcome(initial.id);
    }
    const verified =
      status === "OK"
        ? await getPaymentProviderForOrder(initial.paymentProvider).verifyPayment({
            authority,
            amount: Number(initial.totalAmount),
            currency: initial.currency,
            verificationContext: context?.verificationContext,
          })
        : { success: false, refId: null };
    await settleVerifiedSupplierOrder(initial, verified.success ? verified.refId : null);
    return supplierOrderOutcome(initial.id);
  }
  async function confirmDigipayPayment(orderId: string, trackingCode: string) {
    const initial = await prisma.order.findUnique({
      where: { id: orderId },
      include: { supplierCheckoutQuotes: { select: { userId: true } } },
    });
    if (!initial?.supplierCheckoutQuotes.length || initial.paymentProvider !== "DIGIPAY")
      throw new AppError(404, "NOT_FOUND", "Supplier DigiPay order not found");
    if (initial.supplierCheckoutQuotes.some((quote) => quote.userId !== initial.userId))
      throw new AppError(409, "ORDER_CLOSED", "Order is closed");
    if (initial.paymentStatus === "PAID") return supplierOrderOutcome(initial.id);
    if (initial.paymentStatus === "REFUNDED")
      throw new AppError(409, "ORDER_CLOSED", "Order is closed");
    const context = initial.paymentMetadata as Prisma.JsonObject | null;
    if (initial.paymentStatus === "PAID_PENDING_FULFILLMENT" && initial.paidAt) {
      if (context?.lateCartPayment !== true) await recover(initial.id);
      return supplierOrderOutcome(initial.id);
    }
    await settleVerifiedSupplierOrder(initial, trackingCode);
    return supplierOrderOutcome(initial.id);
  }
  async function sweep() {
    if (!available) return 0;
    const abandoned = await prisma.supplierFulfillment.findMany({
      where: {
        state: "AWAITING_PAYMENT",
        walletExposure: { not: null },
        expiresAt: { lte: new Date() },
        order: { paymentProvider: "CARD_TO_CARD" },
      },
      select: { id: true, orderId: true },
      take: 20,
    });
    for (const row of abandoned)
      await prisma.$transaction(async (tx) => {
        await lockOrder(tx, row.orderId);
        const job = await tx.supplierFulfillment.findUniqueOrThrow({ where: { id: row.id } });
        const order = await tx.order.findUniqueOrThrow({
          where: { id: row.orderId },
          include: { bluBankClaim: true },
        });
        if (
          job.state !== "AWAITING_PAYMENT" ||
          order.paymentProvider !== "CARD_TO_CARD" ||
          order.paidAt ||
          order.bluBankClaim
        )
          return;
        if (
          order.bluInvoiceKey &&
          (await tx.bluBankObservation.findFirst({
            where: {
              invoiceKey: order.bluInvoiceKey,
              occurredAt: { gte: order.createdAt, lt: job.expiresAt },
            },
            select: { transactionDigest: true },
          }))
        )
          return;
        await settleWallet(tx, job, "0");
        await tx.supplierFulfillment.update({
          where: { id: job.id },
          data: { state: "NO_CHARGE" },
        });
      });
    const expiredMocks = await prisma.order.findMany({
      where: {
        paidAt: null,
        paymentProvider: "MANUAL",
        paymentStatus: { in: ["PENDING", "FAILED"] },
        supplierCheckoutQuotes: { some: {} },
        supplierFulfillments: {
          some: { state: "AWAITING_PAYMENT", expiresAt: { lte: new Date() } },
        },
      },
      select: { id: true, paymentAuthority: true },
      orderBy: { createdAt: "asc" },
      take: 20,
    });
    for (const order of expiredMocks)
      await expireOnlineSupplierOrder(order.id, order.paymentAuthority);
    const jobs = await prisma.supplierFulfillment.findMany({
      where: {
        state: { in: ["READY", "SENDING", "PENDING", "UNCERTAIN"] },
        order: {
          paymentStatus: "PAID_PENDING_FULFILLMENT",
          paidAt: { not: null },
          supplierCheckoutQuotes: { some: {} },
        },
      },
      select: { orderId: true },
      orderBy: { updatedAt: "asc" },
      take: 5,
    });
    for (const orderId of new Set(jobs.map((job) => job.orderId))) await recover(orderId);
    const stockRetryAt = new Date(Date.now() - 60000);
    const autoWalletSuppliers = [...registry.entries()]
      .filter(([, adapter]) => adapter.capabilities.autoLiveWallet)
      .map(([supplier]) => supplier);
    const waitingForStock: Prisma.SupplierFulfillmentWhereInput = {
      OR: [
        { state: "REVIEW", result: { path: ["reason"], equals: AWAITING_STOCK } },
        {
          state: "AWAITING_FUNDS",
          supplier: { in: autoWalletSuppliers },
          walletExposure: null,
          chargedCost: null,
          supplierOrderId: null,
          result: { equals: Prisma.DbNull },
        },
      ],
      updatedAt: { lte: stockRetryAt },
      order: {
        paymentStatus: "PAID_PENDING_FULFILLMENT",
        paidAt: { not: null },
        supplierCheckoutQuotes: { some: {} },
      },
    };
    const stockJobs = await prisma.supplierFulfillment.findMany({
      where: waitingForStock,
      select: { id: true },
      orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
      take: 5,
    });
    for (const { id } of stockJobs) {
      try {
        const claimed = await prisma.supplierFulfillment.updateMany({
          where: { id, ...waitingForStock },
          data: { updatedAt: new Date() },
        });
        if (claimed.count) await processSupplierFulfillment(id, registry);
      } catch {
        console.error("[supplier-checkout] stock recovery pending", id);
      }
    }
    return jobs.length;
  }
  function start() {
    if (!available) return () => {};
    let running = false;
    const run = async () => {
      if (running) return;
      running = true;
      try {
        await sweep();
      } catch (error) {
        const tag =
          error instanceof AppError ? error.code : error instanceof Error ? error.name : "ERROR";
        console.error(`[supplier-checkout] sweep failed (${tag})`);
      } finally {
        running = false;
      }
    };
    void run();
    const timer = setInterval(() => {
      void run();
    }, 15000);
    timer.unref();
    return () => clearInterval(timer);
  }
  return {
    available,
    checkPlanEligibility,
    quote,
    create,
    createWithStatus,
    createCombinedOrder,
    verify,
    confirmDigipayPayment,
    sweep,
    start,
    dispatchManual: (id: string, adminId: string, acceptedCost?: string) =>
      dispatchManualSupplier(id, adminId, registry, acceptedCost),
    reconcile: (id: string) => reconcileSupplierFulfillment(id, registry),
    walletBalance: (supplier: string) =>
      registry
        .get(supplier as (typeof supplierIds)[number])
        ?.walletBalance?.()
        .catch(() => null),
  };
}
export type SupplierCheckout = ReturnType<typeof createSupplierCheckout>;
export function supplierCheckoutRouter(checkout: SupplierCheckout) {
  const router = Router();
  router.use(authenticate);
  router.post(
    "/quotes",
    validate({
      body: z
        .object({ planId: z.string().min(1).max(100), quantity: z.literal(1).optional() })
        .strict(),
    }),
    async (req, res) =>
      res.status(201).json({ quote: await checkout.quote(req.user!.id, req.body.planId) }),
  );
  router.post(
    "/orders",
    validate({
      body: z
        .object({
          quoteId: z.string().min(1).max(100),
          method: z.enum(["online", "digipay", "paystar", "card_to_card"]).default("online"),
          cellNumber: z.string().trim().max(32).optional(),
        })
        .strict(),
    }),
    async (req, res) =>
      res
        .status(201)
        .json(
          await checkout.create(
            req.user!.id,
            req.body.quoteId,
            req.body.method,
            undefined,
            req.body.cellNumber,
          ),
        ),
  );
  return router;
}
