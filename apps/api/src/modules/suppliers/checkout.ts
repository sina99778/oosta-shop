import { Prisma, type SupplierCheckoutQuote } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma";
import { env } from "../../config/env";
import { lockOrder } from "../../lib/orderLock";
import { authenticate } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { AppError } from "../../utils/httpError";
import { getPaymentProvider, getPaymentProviderForOrder } from "../payments/provider";
import { getGatewayConfig, isOnlinePaymentBlocked } from "../../lib/gatewayConfig";
import { readBluInvoice, reserveBluInvoice } from "../orders/blu-invoice";
import { supplierCardReady } from "./card-checkout";
import { manualSupplierCardReady, readManualSupplier } from "./manual-payment";
import { assertNoWelcomeCheckout, isWelcomeCode } from "../orders/welcome-gift";
import { notifyAdmin } from "../../bot";
import {
  processSupplierFulfillment,
  dispatchManualSupplier,
  reconcileSupplierFulfillment,
  selectSupplierPurchase,
  type SupplierRegistry,
  supplierSupported,
} from "./fulfillment";
import { reserveWallet, settleWallet } from "./wallet-budget";
import { expireOnlineSupplierOrder } from "./online-order-expiry";
import { readVariant, supplierIds, variantKey } from "./variant";
import {
  cartChanged,
  cartSignature,
  checkedCartTotal,
  lockCartLine,
  type CartPayment,
} from "../orders/cart-state";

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
    if (
      !variant ||
      variant.delivery !== "AUTOMATIC" ||
      !["ACCOUNT", "CODE"].includes(variant.fulfillment)
    )
      throw unavailable();
    const gateway = await getGatewayConfig();
    const manualSupplier = manualSupplierCardReady(gateway);
    const selected = await selectSupplierPurchase(
      { ...plan, productType: plan.product.type },
      registry,
      undefined,
      manualSupplier,
    );
    const methods = {
      online:
        !manualSupplier &&
        !(env.isProduction && gateway.provider === "mock") &&
        !isOnlinePaymentBlocked(gateway),
      cardToCard:
        (manualSupplier || supplierCardReady(gateway)) && selected.expiry - Date.now() >= 300000,
    };
    if (!methods.online && !methods.cardToCard)
      throw new AppError(503, "METHOD_UNAVAILABLE", "No safe payment method is available");
    const saved = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
      if (
        (await tx.user.findFirst({ where: { id: userId, suspendedAt: null }, select: { role: true } }))?.role !==
        "USER"
      )
        throw new AppError(403, "FORBIDDEN", "Customer account required");
      const open = await tx.supplierCheckoutQuote.count({
        where: { userId, orderId: null, expiresAt: { gt: new Date() } },
      });
      if (open >= 5)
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
            source: "SUPPLIER",
            label: plan.label,
            variant,
            durationDays: plan.durationDays,
          },
        },
      });
    });
    return {
      ...quoteDTO(saved),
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
    method: "online" | "card_to_card" = "online",
    cart?: CartPayment,
  ) {
    if (!available) throw unavailable();
    if (cart) {
      const pending = await prisma.supplierCheckoutQuote.findFirst({
        where: { id: quoteId, userId },
        include: { plan: { include: { product: { select: { type: true } } } } },
      });
      if (!pending || pending.expiresAt <= new Date()) throw expired();
      if (!pending.orderId) {
        const original = selectionSchema.parse(pending.selection);
        const manual = (pending.snapshot as Prisma.JsonObject).manualSupplier === true;
        const fresh = await selectSupplierPurchase(
          { ...pending.plan, productType: pending.plan.product.type },
          registry,
          undefined,
          manual,
        ).catch(() => {
          throw cartChanged();
        });
        if (
          !fresh.price.eq(pending.amount) ||
          fresh.offer.supplier !== original.supplier ||
          fresh.offer.externalId !== original.externalId ||
          fresh.offer.fingerprint !== original.fingerprint ||
          fresh.quote.currency !== original.currency ||
          !new Prisma.Decimal(fresh.quote.cost).eq(original.maximumCost)
        )
          throw cartChanged();
      }
    }
    const provider = method === "online" ? await getPaymentProvider() : null;
    const gateway = method === "card_to_card" ? await getGatewayConfig() : null;
    const reserved = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR NO KEY UPDATE`;
      await tx.$queryRaw`SELECT id FROM supplier_checkout_quotes WHERE id = ${quoteId} FOR UPDATE`;
      let q = await tx.supplierCheckoutQuote.findFirst({
        where: { id: quoteId, userId },
        include: {
          plan: { include: { product: { select: { isActive: true, name: true } } } },
          user: { select: { role: true, suspendedAt: true } },
        },
      });
      if (!q) throw new AppError(404, "NOT_FOUND", "Quote not found");
      if (q.user.role !== "USER" || q.user.suspendedAt)
        throw new AppError(403, "FORBIDDEN", "Customer account required");
      if (q.plan.supplierInquiryOnly)
        throw new AppError(409, "SUPPLIER_INQUIRY_ONLY", "Contact support for this plan");
      if (q.orderId) {
        if (cart) {
          const line = await lockCartLine(tx, userId, cart.lineId);
          if (line.orderId !== q.orderId || line.planId !== q.planId) throw cartChanged();
        }
        const existing = await tx.order.findUniqueOrThrow({
          where: { id: q.orderId },
          select: { paidAt: true, paymentProvider: true },
        });
        if ((method === "card_to_card") !== (existing.paymentProvider === "CARD_TO_CARD"))
          throw new AppError(409, "QUOTE_ALREADY_USED", "This quote already has a payment method");
        if (!existing.paidAt && q.expiresAt.getTime() <= Date.now()) throw expired();
        return { id: q.orderId, created: false };
      }
      await assertNoWelcomeCheckout(tx, userId);
      if (cart) {
        const line = await lockCartLine(tx, userId, cart.lineId);
        if (
          line.orderId ||
          line.planId !== q.planId ||
          line.expiresAt <= new Date() ||
          line.signature !== cartSignature(q.plan)
        )
          throw cartChanged();
        const invoice = await checkedCartTotal(tx, userId, q.amount, cart);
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
              supplierCheckoutQuote: { isNot: null },
              OR: [
                { supplierCheckoutQuote: { expiresAt: { gt: new Date() } } },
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
          welcomeGift: isWelcomeCode(cart?.code),
          totalAmount: amount,
          currency: "IRR",
          paymentStatus: "PENDING",
          paymentProvider: method === "card_to_card" ? "CARD_TO_CARD" : provider!.name,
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
                : { purpose: "SUPPLIER_CHECKOUT", quoteId: q.id },
          items: {
            create: {
              productId: q.plan.productId,
              planId: q.planId,
              quantity: 1,
              unitPrice: amount,
              lineTotal: amount,
              planSnapshot: q.snapshot as Prisma.InputJsonValue,
            },
          },
          supplierFulfillment: {
            create: {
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
              state: "AWAITING_PAYMENT",
            },
          },
        },
      });
      await tx.supplierCheckoutQuote.update({ where: { id: q.id }, data: { orderId: order.id } });
      if (cart)
        await tx.cartLine.update({ where: { id: cart.lineId }, data: { orderId: order.id } });
      if (adapter.capabilities.walletExposure && !manual) {
        const job = await tx.supplierFulfillment.findUniqueOrThrow({
          where: { orderId: order.id },
        });
        await reserveWallet(tx, job);
      }
      return {
        id: order.id,
        created: true,
        manual,
        supplier: selected.supplier,
        cost: selected.maximumCost,
        currency: selected.currency,
        amount: q.amount.toString(),
        product: q.plan.product.name,
        plan: q.plan.label,
      };
    });
    if (reserved.created && reserved.manual)
      void prisma.supplierWalletBudget
        .findUnique({ where: { supplier: reserved.supplier }, select: { remainingAmount: true } })
        .then((budget) =>
          notifyAdmin(
            [
              "سفارش تأمین‌کننده " + reserved.id.slice(-8),
              reserved.product + " · " + reserved.plan,
              new Prisma.Decimal(reserved.amount).div(10).toString() + " تومان",
              `تأمین ${reserved.supplier} · ${reserved.cost} ${reserved.currency}`,
              `بودجهٔ باقیمانده ${budget?.remainingAmount.toString() ?? "0"} ${reserved.currency}`,
            ].join("\n"),
          ),
        )
        .catch(() => {});
    if (!reserved.created || method === "card_to_card")
      return { started: reserved.created, body: await response(reserved.id) };
    if (!provider) throw unavailable();
    const order = await prisma.order.findUniqueOrThrow({ where: { id: reserved.id } });
    try {
      const payment = await provider.createPayment({
        orderId: order.id,
        amount: Number(order.totalAmount),
        currency: order.currency,
        description: "Oosta order " + order.id,
        callbackUrl: env.WEB_BASE_URL + "/checkout/callback",
      });
      if (payment.provider !== provider.name) throw new Error("Provider identity mismatch");
      const url = new URL(payment.redirectUrl);
      if (!["https:", ...(!env.isProduction ? ["http:"] : [])].includes(url.protocol))
        throw new Error("Invalid payment redirect");
      await prisma.order.updateMany({
        where: {
          id: order.id,
          paymentProvider: provider.name,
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
    return { started: true, body: await response(order.id) };
  }

  async function create(
    userId: string,
    quoteId: string,
    method?: "online" | "card_to_card",
    cart?: CartPayment,
  ) {
    return (await createWithStatus(userId, quoteId, method, cart)).body;
  }
  async function recover(orderId: string) {
    const job = await prisma.supplierFulfillment.findUnique({ where: { orderId } });
    if (!job) return;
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
  async function verify(authority: string, status: string) {
    const initial = await prisma.order.findUnique({
      where: { paymentAuthority: authority },
      include: { supplierCheckoutQuote: { select: { userId: true } } },
    });
    if (!initial?.supplierCheckoutQuote) return null;
    if (initial.supplierCheckoutQuote.userId !== initial.userId)
      throw new AppError(409, "ORDER_CLOSED", "Order is closed");
    const result = async () => {
      const current = await prisma.order.findUniqueOrThrow({ where: { id: initial.id } });
      return {
        status:
          current.paymentStatus === "PAID"
            ? ("paid" as const)
            : current.paidAt
              ? ("pending" as const)
              : ("failed" as const),
        orderId: current.id,
      };
    };
    if (initial.paymentStatus === "PAID") return result();
    if (initial.paymentStatus === "REFUNDED")
      throw new AppError(409, "ORDER_CLOSED", "Order is closed");
    if (
      initial.paymentStatus === "EXPIRED" &&
      (initial.paymentProvider !== "ZARINPAL" || status !== "OK")
    )
      return result();
    const context = initial.paymentMetadata as Prisma.JsonObject | null;
    if (initial.paymentStatus === "PAID_PENDING_FULFILLMENT" && initial.paidAt) {
      if (context?.lateCartPayment !== true) await recover(initial.id);
      return result();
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
    const late = await prisma.$transaction(async (tx) => {
      await lockOrder(tx, initial.id);
      const current = await tx.order.findUniqueOrThrow({ where: { id: initial.id } });
      if (
        current.paidAt ||
        current.paymentRefId ||
        current.paymentAuthority !== authority ||
        current.paymentProvider !== initial.paymentProvider ||
        !current.totalAmount.eq(initial.totalAmount) ||
        current.currency !== initial.currency ||
        !["PENDING", "FAILED", "EXPIRED"].includes(current.paymentStatus)
      )
        return;
      if (!verified.success || !verified.refId) {
        if (current.paymentStatus !== "EXPIRED")
          await tx.order.update({ where: { id: current.id }, data: { paymentStatus: "FAILED" } });
        return;
      }
      const job = await tx.supplierFulfillment.findUnique({ where: { orderId: current.id } });
      const closed = current.paymentStatus === "EXPIRED" || job?.state === "NO_CHARGE";
      if (closed && current.paymentProvider !== "ZARINPAL") return;
      await tx.order.update({
        where: { id: current.id },
        data: {
          paymentStatus: "PAID_PENDING_FULFILLMENT",
          paidAt: new Date(),
          paymentRefId: verified.refId,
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
        data: { state: closed ? "REVIEW" : "READY" },
      });
      return closed;
    });
    if (late) {
      void notifyAdmin(
        `پرداخت آنلاین سفارش تأمین‌کننده #${initial.id.slice(-8)} پس از انقضای فاکتور تأیید شد و در انتظار بررسی است.`,
      ).catch(() => {});
    } else if (late === false) await recover(initial.id);
    return result();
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
        supplierCheckoutQuote: { isNot: null },
        supplierFulfillment: { state: "AWAITING_PAYMENT", expiresAt: { lte: new Date() } },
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
          supplierCheckoutQuote: { isNot: null },
        },
      },
      select: { orderId: true },
      orderBy: { updatedAt: "asc" },
      take: 5,
    });
    for (const job of jobs) await recover(job.orderId);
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
      } catch {
        console.error("[supplier-checkout] sweep pending");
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
    quote,
    create,
    createWithStatus,
    verify,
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
          method: z.enum(["online", "card_to_card"]).default("online"),
        })
        .strict(),
    }),
    async (req, res) =>
      res.status(201).json(await checkout.create(req.user!.id, req.body.quoteId, req.body.method)),
  );
  return router;
}
