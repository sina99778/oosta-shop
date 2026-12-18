import type { SupplierId } from "./catalog";
import { randomUUID } from "node:crypto";
import { Prisma, type SupplierFulfillment } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../../lib/prisma";
import { lockOrder } from "../../lib/orderLock";
import { env } from "../../config/env";
import { readBluInvoice } from "../orders/blu-invoice";
import { bluManualNotePrefix, isBluManualCandidate, matchesBluReceipt } from "../orders/blu-events";
import { releaseOrderDiscountRedemptions } from "../orders/discount-codes";
import { AppError } from "../../utils/httpError";
import {
  catalogs,
  getPricing,
  matchingOffers,
  offerMatchesCheckoutVariant,
  supplierCapabilitySupported,
  syncCatalog,
  type SourcePlan,
} from "./suppliers.service";
import { supplierEndpoints } from "./catalog";
import { readMappings } from "./variant";
import { quotePricing } from "./fx.service";
import { indicativePrice } from "./pricing";
import { readVariant, supplierDeliveryType, variantKey } from "./variant";
import { isWalletShortfall, manualUsesLiveWallet, reserveWallet, settleWallet, walletAllowance } from "./wallet-budget";
import { readManualSupplier } from "./manual-payment";
import { pickPreferred, readPreferredSupplier } from "./preferred-supplier";
import { AWAITING_STOCK, isAwaitingSupplierStock, PRECHECK_REVIEW, requireAdminUser } from "./manual-admin";
import { queueOrderEmail } from "../../lib/mailer";
import { notifyAdmin, notifyPaidSupplierOrder } from "../../bot";

type PurchaseInput = {
  reference: string;
  externalId: string;
  quantity: 1;
  quoteId: string;
  maximumCost: string;
  currency: "USD" | "USDT";
  productType?: "ACCOUNT" | "LICENSE" | "GIFTCARD";
  variantWarrantyKind?: "NONE" | "WARRANTED";
  fingerprint?: string;
  estimateWithoutWallet?: boolean;
  customerEmail?: string;
};
export type SupplierAdapter = {
  capabilities: {
    priceCeiling: boolean;
    walletExposure?: boolean;
    autoLiveWallet?: boolean;
    idempotency: boolean;
    lookup: boolean;
    emailInvite?: boolean;
  };
  quote(input: Omit<PurchaseInput, "reference" | "quoteId">): Promise<unknown>;
  purchase(input: PurchaseInput): Promise<unknown>;
  lookup(input: {
    reference: string;
    externalId: string;
    supplierOrderId?: string;
  }): Promise<unknown>;
  walletBalance?(): Promise<{ amount: string; currency: string }>;
};
// Only trusted server code registers adapters. Wallet risk is separate from a vendor price ceiling.
type Registry = ReadonlyMap<SupplierId, SupplierAdapter>;
export type SupplierRegistry = Registry;
const live: Registry = new Map();
export const supplierSupported = (a: SupplierAdapter | undefined): a is SupplierAdapter =>
  supplierCapabilitySupported(a);
const positive = z
  .string()
  .regex(/^\d{1,12}(\.\d{1,6})?$/)
  .refine((s) => new Prisma.Decimal(s).gt(0));
const identifier = z.string().min(1).max(120);
const quoteSchema = z
  .object({
    quoteId: identifier,
    externalId: identifier,
    quantity: z.literal(1),
    currency: z.enum(["USD", "USDT"]),
    cost: positive,
    expiresAt: z.iso.datetime(),
  })
  .strict();
const credentialSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("ACCOUNT"),
      accountEmail: z.string().min(1).max(1000),
      accountPassword: z.string().max(10000).optional(),
      deliveryInstructions: z.string().max(10000).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("LICENSE"),
      licenseKey: z.string().min(1).max(10000),
      deliveryInstructions: z.string().max(10000).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("GIFTCARD"),
      giftCardCode: z.string().min(1).max(10000),
      deliveryInstructions: z.string().max(10000).optional(),
    })
    .strict(),
]);
const identity = { reference: identifier, externalId: identifier };
const paid = {
  ...identity,
  quantity: z.literal(1),
  currency: z.enum(["USD", "USDT"]),
  amount: positive,
  supplierOrderId: identifier,
};
const resultSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("COMPLETE"), ...paid, credential: credentialSchema }).strict(),
  z.object({ state: z.literal("PENDING"), ...paid }).strict(),
  z.object({ state: z.literal("NO_CHARGE"), ...identity }).strict(),
  z.object({ state: z.literal("NOT_FOUND") }).strict(),
]);
function summary(job: SupplierFulfillment) {
  return { id: job.id, state: job.state, chargedCost: job.chargedCost?.toString() ?? null };
}
function denied() {
  return new AppError(409, "SUPPLIER_ORDER_INELIGIBLE", "Paid supplier order requires review");
}
export async function syncOrderStatusAfterItemResolution(
  tx: Prisma.TransactionClient,
  orderId: string,
) {
  const [jobs, items] = await Promise.all([
    tx.supplierFulfillment.findMany({ where: { orderId }, select: { state: true } }),
    tx.orderItem.findMany({
      where: { orderId },
      select: { fulfilledItems: { where: { status: "SOLD" }, select: { id: true } } },
    }),
  ]);
  if (jobs.some((job) => !["DELIVERED", "REFUNDED"].includes(job.state))) return;
  const hasDelivered = items.some((item) => item.fulfilledItems.length > 0);
  await tx.order.update({
    where: { id: orderId },
    data: { paymentStatus: hasDelivered ? "PAID" : "REFUNDED" },
  });
  if (!hasDelivered) await releaseOrderDiscountRedemptions(tx, [orderId]);
}

async function eligible(
  tx: Pick<Prisma.TransactionClient, "order" | "receipt" | "bluBankObservation">,
  orderId: string,
  orderItemId?: string | null,
) {
  const order = await tx.order.findUnique({
    where: { id: orderId },
    include: {
      user: { select: { role: true } },
      supplierCheckoutQuotes: { select: { id: true }, take: 1 },
      items: {
        include: {
          plan: true,
          product: { select: { type: true, isActive: true } },
          fulfilledItems: { select: { id: true } },
        },
      },
    },
  });
  if (
    !order ||
    order.paymentStatus !== "PAID_PENDING_FULFILLMENT" ||
    !order.paidAt ||
    !order.paymentRefId?.trim() ||
    order.user.role !== "USER" ||
    order.currency !== "IRR" ||
    !order.items.length
  )
    throw denied();
  const allocated = order.items.reduce((sum, entry) => sum.add(entry.lineTotal), new Prisma.Decimal(0));
  if (!allocated.eq(order.totalAmount)) throw denied();
  if (order.paymentProvider === "CARD_TO_CARD" && readManualSupplier(order.paymentMetadata)) {
    const receipt = await tx.receipt.findFirst({
      where: { orderId: order.id, id: order.paymentRefId.slice(5), status: "APPROVED" },
      select: { id: true },
    });
    if (!env.SUPPLIER_MANUAL_APPROVAL || !order.paymentRefId.startsWith("card:") || !receipt)
      throw denied();
  } else if (order.paymentProvider === "CARD_TO_CARD") {
    const invoice = readBluInvoice(order.paymentMetadata);
    const claim = await tx.bluBankObservation.findUnique({ where: { matchedOrderId: order.id } });
    const approved = await tx.receipt.findMany({
      where: { orderId: order.id, status: "APPROVED" },
      select: { id: true, reference: true, reviewerNote: true },
    });
    if (
      !invoice?.supplierCheckout ||
      invoice.qaCampaign ||
      (invoice.stockHeld && !invoice.combinedCart) ||
      invoice.privateStockQa ||
      invoice.iban !== env.BLU_INVOICE_IBAN ||
      invoice.number !== env.BLU_INVOICE_CARD_NUMBER ||
      order.bluInvoiceKey !== invoice.iban + ":" + invoice.amountIrr ||
      !order.totalAmount.eq(invoice.amountIrr) ||
      !claim ||
      claim.invoiceKey !== order.bluInvoiceKey ||
      claim.occurredAt < order.createdAt ||
      claim.occurredAt.getTime() >= Date.parse(invoice.expiresAt) ||
      !approved.some((r) => matchesBluReceipt(r.reference, claim) ||
        (isBluManualCandidate(claim) && order.paymentRefId === "card:" + r.id && r.reviewerNote?.startsWith(bluManualNotePrefix)))
    )
      throw denied();
  }
  const item = orderItemId
    ? order.items.find((entry) => entry.id === orderItemId)
    : order.items.length === 1
      ? order.items[0]
      : undefined;
  const variant = readVariant(item?.plan.variant);
  const snapshot =
    item?.planSnapshot && typeof item.planSnapshot === "object" && !Array.isArray(item.planSnapshot)
      ? item.planSnapshot
      : null;
  const previous = readVariant(snapshot?.variant);
  const inviteOrder = variant?.fulfillment === "INVITE";
  const autoAccountOrCode =
    variant?.delivery === "AUTOMATIC" && ["ACCOUNT", "CODE"].includes(variant.fulfillment);
  if (
    !item ||
    item.quantity !== 1 ||
    item.refundedAmount.gt(0) ||
    item.fulfilledItems.length ||
    !item.product.isActive ||
    !item.plan.isActive ||
    item.plan.source !== "SUPPLIER" ||
    !variant ||
    !previous ||
    (!autoAccountOrCode && !(inviteOrder && item.customerEmail?.trim())) ||
    snapshot?.source !== "SUPPLIER" ||
    variantKey(variant, item.plan.durationDays) !==
      variantKey(
        previous,
        typeof snapshot?.durationDays === "number" ? snapshot.durationDays : null,
      ) ||
    !item.unitPrice.eq(item.lineTotal) ||
    item.lineTotal.lte(0) ||
    order.totalAmount.lte(0)
  )
    throw denied();
  return { order, item, signature: variantKey(variant, item.plan.durationDays) };
}

export async function selectSupplierPurchase(
  plan: SourcePlan,
  registry: Registry = live,
  maximumAmount?: Prisma.Decimal,
  estimateWithoutWallet = false,
) {
  const variant = readVariant(plan.variant);
  const autoSupported =
    variant?.delivery === "AUTOMATIC" && ["ACCOUNT", "CODE"].includes(variant.fulfillment);
  const inviteSupported = variant?.fulfillment === "INVITE";
  if (
    plan.source !== "SUPPLIER" ||
    plan.supplierInquiryOnly ||
    !variant ||
    (!autoSupported && !inviteSupported)
  )
    throw denied();
  const policy = await getPricing();
  if (!policy?.enabled)
    throw new AppError(503, "PRICING_UNAVAILABLE", "Fresh supplier pricing required");
  const resolved = await quotePricing(policy);
  await Promise.allSettled(
    [...new Set(readMappings(plan.supplierMappings).map((m) => m.supplier))]
      .filter(
        (id) =>
          registry.get(id)?.capabilities.walletExposure &&
          process.env[supplierEndpoints[id].env]?.trim(),
      )
      .map((id) => syncCatalog(id)),
  );
  const candidates = matchingOffers(plan, await catalogs())
    .flatMap((candidate) => {
      if (!offerMatchesCheckoutVariant(variant, candidate.offer, registry.get(candidate.offer.supplier)))
        return [];
      try {
        const price = indicativePrice(
          candidate.offer.cost,
          candidate.offer.currency,
          resolved.policy,
        );
        return [{ ...candidate, price }];
      } catch (error) {
        if (error instanceof AppError && error.code === "PRICING_UNAVAILABLE") return [];
        throw error;
      }
    })
    .sort((a, b) => a.price.cmp(b.price) || a.offer.supplier.localeCompare(b.offer.supplier));
  const locked: Array<{
    offer: (typeof candidates)[number]["offer"];
    quote: z.infer<typeof quoteSchema>;
    expiry: number;
    price: Prisma.Decimal;
  }> = [];
  for (const candidate of candidates) {
    const { offer } = candidate,
      adapter = registry.get(offer.supplier)!;
    let quote: z.infer<typeof quoteSchema>;
    try {
      quote = quoteSchema.parse(
        await adapter.quote({
          externalId: offer.externalId,
          quantity: 1,
          maximumCost: offer.cost,
          currency: offer.currency,
          productType: plan.productType,
          variantWarrantyKind: variant.warranty.kind,
          fingerprint: offer.fingerprint,
          estimateWithoutWallet,
        }),
      );
    } catch {
      continue;
    }
    const expiry = Math.min(
      Date.parse(quote.expiresAt),
      resolved.rateExpiresAt,
      Date.now() + 900000,
    );
    if (
      quote.externalId !== offer.externalId ||
      quote.currency !== offer.currency ||
      new Prisma.Decimal(quote.cost).gt(offer.cost) ||
      expiry <= Date.now()
    )
      continue;
    locked.push({
      offer,
      quote,
      expiry,
      price: indicativePrice(quote.cost, quote.currency, resolved.policy),
    });
  }
  const live = locked
    .filter((q) => q.expiry > Date.now())
    .sort((a, b) => a.price.cmp(b.price) || a.offer.supplier.localeCompare(b.offer.supplier));
  const cheapest = live.find((q) => !maximumAmount || q.price.lte(maximumAmount));
  // An admin-preferred source is bought when it is within the allowed gap; the customer
  // is still charged the cheapest source's price.
  const selected = cheapest && {
    ...pickPreferred(cheapest, live, await readPreferredSupplier(plan.id)),
    price: cheapest.price,
  };
  if (!selected)
    throw new AppError(
      503,
      "SUPPLIER_PURCHASE_UNSUPPORTED",
      "No bounded matching supplier purchase is available",
    );
  return { ...selected, signature: variantKey(variant, plan.durationDays), fx: resolved.fx };
}

export async function prepareSupplierFulfillment(orderId: string, registry: Registry = live) {
  const previous = await prisma.supplierFulfillment.findFirst({ where: { orderId } });
  if (previous) return summary(previous);
  const initial = await eligible(prisma, orderId);
  const { offer, quote, expiry } = await selectSupplierPurchase(
    { ...initial.item.plan, productType: initial.item.product.type },
    registry,
    initial.order.totalAmount,
  );
  return prisma.$transaction(async (tx) => {
    await lockOrder(tx, orderId);
    const existing = await tx.supplierFulfillment.findFirst({ where: { orderId } });
    if (existing) return summary(existing);
    const current = await eligible(tx, orderId);
    if (
      expiry <= Date.now() ||
      current.item.id !== initial.item.id ||
      current.item.planId !== initial.item.planId ||
      current.signature !== initial.signature ||
      !current.order.totalAmount.eq(initial.order.totalAmount)
    )
      throw denied();
    return summary(
      await tx.supplierFulfillment.create({
        data: {
          orderId,
          orderItemId: current.item.id,
          reference: "oosta-supplier-" + randomUUID(),
          supplier: offer.supplier,
          externalId: offer.externalId,
          variantKey: current.signature,
          fingerprint: offer.fingerprint,
          quoteId: quote.quoteId,
          maximumCost: quote.cost,
          currency: quote.currency,
          expiresAt: new Date(expiry),
        },
      }),
    );
  });
}

async function applyResult(id: string, reference: string, raw: unknown) {
  const found = await prisma.supplierFulfillment.findUniqueOrThrow({ where: { id } });
  const updated = await prisma.$transaction(async (tx) => {
    await lockOrder(tx, found.orderId);
    const job = await tx.supplierFulfillment.findUniqueOrThrow({ where: { id } });
    if (job.reference !== reference || !["SENDING", "PENDING", "UNCERTAIN"].includes(job.state))
      return summary(job);
    const parsed = resultSchema.safeParse(raw);
    if (!parsed.success)
      return summary(
        await tx.supplierFulfillment.update({ where: { id }, data: { state: "REVIEW" } }),
      );
    const result = parsed.data;
    if (result.state === "NOT_FOUND")
      return summary(
        await tx.supplierFulfillment.update({ where: { id }, data: { state: "UNCERTAIN" } }),
      );
    if (result.reference !== job.reference || result.externalId !== job.externalId)
      return summary(
        await tx.supplierFulfillment.update({ where: { id }, data: { state: "REVIEW" } }),
      );
    if (result.state === "NO_CHARGE") {
      if (!job.chargedCost) await settleWallet(tx, job, "0");
      const order = await tx.order.findUniqueOrThrow({
        where: { id: job.orderId },
        select: { paymentMetadata: true },
      });
      const retry = !job.chargedCost && !!readManualSupplier(order.paymentMetadata);
      // Once an earlier response reported a debit, a later rejection cannot erase it.
      return summary(
        await tx.supplierFulfillment.update({
          where: { id },
          data: retry
            ? {
                state: "AWAITING_FUNDS",
                walletExposure: null,
                reference: "oosta-manual-" + randomUUID(),
                result: Prisma.DbNull,
              }
            : { state: job.chargedCost ? "REVIEW" : "NO_CHARGE" },
        }),
      );
    }
    const data = {
      chargedCost: result.amount,
      supplierOrderId: result.supplierOrderId,
      result: result as Prisma.InputJsonValue,
    };
    if (
      result.currency !== job.currency ||
      new Prisma.Decimal(result.amount).gt(
        readManualSupplier(
          (
            await tx.order.findUniqueOrThrow({
              where: { id: job.orderId },
              select: { paymentMetadata: true },
            })
          ).paymentMetadata,
        )
          ? job.maximumCost
          : (job.walletExposure ?? job.maximumCost),
      ) ||
      (job.supplierOrderId && job.supplierOrderId !== result.supplierOrderId) ||
      (job.chargedCost && !job.chargedCost.eq(result.amount))
    )
      return summary(
        await tx.supplierFulfillment.update({
          where: { id },
          data: { state: "REVIEW", result: result as Prisma.InputJsonValue },
        }),
      );
    let current: Awaited<ReturnType<typeof eligible>>;
    try {
      current = await eligible(tx, job.orderId, job.orderItemId);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      return summary(
        await tx.supplierFulfillment.update({ where: { id }, data: { ...data, state: "REVIEW" } }),
      );
    }
    if (
      current.signature !== job.variantKey ||
      (result.state === "COMPLETE" &&
        result.credential.type !==
          supplierDeliveryType(job.supplier, current.item.product.type, current.item.plan.variant))
    )
      return summary(
        await tx.supplierFulfillment.update({ where: { id }, data: { ...data, state: "REVIEW" } }),
      );
    if (result.state === "PENDING")
      return summary(
        await tx.supplierFulfillment.update({ where: { id }, data: { ...data, state: "PENDING" } }),
      );
    const cred = result.credential;
    await settleWallet(tx, job, result.amount);
    await tx.inventoryItem.create({
      data: {
        ...(cred.type === "ACCOUNT"
          ? {
              type: cred.type,
              accountEmail: cred.accountEmail,
              accountPassword: cred.accountPassword ?? "",
              ...(cred.deliveryInstructions
                ? { deliveryInstructions: cred.deliveryInstructions }
                : {}),
            }
          : cred),
        productId: current.item.productId,
        planId: current.item.planId,
        orderItemId: current.item.id,
        status: "SOLD",
        soldAt: new Date(),
      },
    });
    // The debit already happened, so delivery proceeds; the overage is kept for reconciliation.
    if (new Prisma.Decimal(result.amount).gt(job.maximumCost))
      await tx.siteSetting.upsert({
        where: { key: "supplierAudit.overCap." + id },
        create: {
          key: "supplierAudit.overCap." + id,
          value: JSON.stringify({
            orderId: job.orderId,
            supplier: job.supplier,
            supplierOrderId: result.supplierOrderId,
            charged: result.amount,
            cap: job.maximumCost.toString(),
            currency: result.currency,
          }),
        },
        update: {},
      });
    const delivered = await tx.supplierFulfillment.update({
      where: { id },
      data: { ...data, state: "DELIVERED" },
    });
    await syncOrderStatusAfterItemResolution(tx, job.orderId);
    const eventId = current.order.items.length > 1 ? id : job.orderId;
    await queueOrderEmail(tx, job.orderId, "ORDER_DELIVERED", eventId);
    return summary(delivered);
  });
  if (
    found.state !== updated.state &&
    ["DELIVERED", "PENDING", "AWAITING_FUNDS", "REVIEW", "UNCERTAIN"].includes(updated.state)
  ) {
    void notifySupplierFulfillmentState(
      found.orderId,
      id,
      found.supplier,
      updated.state,
      found.supplierOrderId,
    ).catch(() => {});
  }
  if (updated.state === "DELIVERED" && found.state !== "DELIVERED") {
    const overCap = await prisma.siteSetting.findUnique({
      where: { key: "supplierAudit.overCap." + id },
    });
    if (overCap) {
      const info = JSON.parse(overCap.value) as { charged: string; cap: string; currency: string };
      void notifyAdmin(
        `⚠️ هزینهٔ تأمین بالاتر از سقف قلم: ${info.charged} ${info.currency} (سقف ${info.cap})
سفارش #${found.orderId.slice(-8)} · ${found.supplier}`,
      ).catch(() => {});
    }
  }
  return updated;
}

const SUPPLIER_STATE_FA: Record<string, string> = {
  PENDING: "⏳ ثبت شد در تأمین‌کننده (در انتظار ارسال دعوت‌نامه/تحویل توسط فروشنده)",
  DELIVERED: "✅ تحویل به مشتری تکمیل شد",
  AWAITING_FUNDS: "⚠️ نیاز به شارژ یا تأیید کیف پول تأمین‌کننده",
  REVIEW: "⚠️ نیاز به بررسی دستی ادمین",
  UNCERTAIN: "⚠️ وضعیت نامشخص نزد تأمین‌کننده (در حال استعلام مجدد)",
};

async function notifySupplierFulfillmentState(
  orderId: string,
  fulfillmentId: string,
  supplier: string,
  state: string,
  fallbackCode: string | null,
) {
  if (state === "AWAITING_FUNDS" && (await notifyPaidSupplierOrder(orderId, fulfillmentId))) return;
  const [order, latest] = await Promise.all([
    prisma.order.findUnique({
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
    }),
    prisma.supplierFulfillment.findUnique({
      where: { id: fulfillmentId },
      select: { supplierOrderId: true },
    }),
  ]);
  const code = latest?.supplierOrderId ?? fallbackCode;
  const stateLabel = SUPPLIER_STATE_FA[state] ?? state;
  const firstItem = order?.items[0];
  const who = order ? (order.user.email ?? order.user.phone ?? order.user.name) : null;
  const lines = [
    `📦 به‌روزرسانی سفارش #${orderId.slice(-8)}`,
    `وضعیت: ${stateLabel}`,
    ...(firstItem ? [`محصول: ${firstItem.product.name} — ${firstItem.plan.label}`] : []),
    ...(order && who ? [`خریدار: ${order.user.name} (${who})`] : []),
    ...(firstItem?.customerEmail ? [`ایمیل دعوت‌نامه: ${firstItem.customerEmail}`] : []),
    `تأمین‌کننده: ${supplier}${code ? ` · کد: ${code}` : ""}`,
  ];
  await notifyAdmin(lines.join("\n"));
}

async function quoteManualSupplier(job: SupplierFulfillment, registry: Registry) {
  if (job.state !== "AWAITING_FUNDS") throw denied();
  const current = await eligible(prisma, job.orderId, job.orderItemId);
  const supplier = job.supplier as SupplierId;
  const adapter = registry.get(supplier);
  if (!supplierSupported(adapter)) throw denied();
  const selected = await selectSupplierPurchase(
    {
      ...current.item.plan,
      productType: current.item.product.type,
      supplierMappings: readMappings(current.item.plan.supplierMappings).filter(
        (mapping) =>
          mapping.supplier === supplier &&
          mapping.externalId === job.externalId &&
          mapping.fingerprint === job.fingerprint,
      ),
    },
    new Map([[supplier, adapter]]),
    undefined,
    true,
  );
  if (selected.quote.currency !== job.currency) throw denied();
  return selected;
}

function walletAmount(
  wallet: { currency: string; amount: string } | null | undefined,
  currency: string,
) {
  return wallet?.currency === currency && /^\d{1,12}(\.\d{1,6})?$/.test(wallet.amount)
    ? new Prisma.Decimal(wallet.amount)
    : null;
}

type ManualSupplierPointer = { id: string } | { orderId: string };
export async function manualSupplierWalletSnapshot(
  pointer: ManualSupplierPointer,
  adminId: string,
  registry: Registry,
) {
  await requireAdminUser(prisma, adminId);
  const job = await prisma.supplierFulfillment.findFirstOrThrow({
    where: pointer,
    include: {
      orderItem: {
        select: { product: { select: { name: true } }, plan: { select: { label: true } } },
      },
      order: {
        select: {
          paymentMetadata: true,
          paidAt: true,
          paymentStatus: true,
          items: {
            take: 1,
            select: { product: { select: { name: true } }, plan: { select: { label: true } } },
          },
        },
      },
    },
  });
  const isManual = !!readManualSupplier(job.order.paymentMetadata);
  const isPaidHybrid =
    !!job.order.paidAt &&
    ["PAID_PENDING_FULFILLMENT", "PAID", "REFUNDED"].includes(job.order.paymentStatus) &&
    job.state !== "AWAITING_PAYMENT";
  if ((!isManual || !env.SUPPLIER_MANUAL_APPROVAL) && !isPaidHybrid) throw denied();
  const item = job.orderItem ?? job.order.items[0];
  const approved = job.approvedCost ?? job.maximumCost;
  const adapter = registry.get(job.supplier as SupplierId);
  const fields = {
    id: job.id,
    orderId: job.orderId,
    state: job.state,
    supplier: job.supplier,
    reference: job.reference,
    currency: job.currency,
    product: item?.product.name ?? "",
    plan: item?.plan.label ?? "",
    approved,
    usesLiveWallet:
      manualUsesLiveWallet(job.supplier) || (!isManual && adapter?.capabilities.autoLiveWallet === true),
  };
  if (job.state !== "AWAITING_FUNDS")
    return { ...fields, cost: null, wallet: null, budget: null, shortfall: null, blocked: null };
  const [quote, rawWallet, budget] = await Promise.all([
    quoteManualSupplier(job, registry).catch(() => null),
    adapter?.walletBalance?.().catch(() => null),
    prisma.supplierWalletBudget.findUnique({ where: { supplier: job.supplier } }),
  ]);
  const cost = quote ? new Prisma.Decimal(quote.quote.cost) : null;
  const wallet = walletAmount(rawWallet, job.currency);
  const budgetAmount =
    budget?.enabled && budget.currency === job.currency ? budget.remainingAmount : null;
  const shortfall = cost && wallet ? Prisma.Decimal.max(0, cost.sub(wallet)) : null;
  const blocked: "PRICE" | "WALLET" | "BUDGET" | null = !cost
    ? "PRICE"
    : !wallet
      ? "WALLET"
      : !budgetAmount ||
          budget?.activeReference ||
          (!fields.usesLiveWallet && (cost.gt(budgetAmount) || wallet.gt(budgetAmount)))
        ? "BUDGET"
        : null;
  return {
    ...fields,
    cost,
    wallet,
    budget: fields.usesLiveWallet ? null : budgetAmount,
    shortfall,
    blocked,
  };
}

export async function dispatchManualSupplier(
  id: string,
  adminId: string,
  registry: Registry,
  acceptedCost?: string,
  confirmation?: { reference: string; currency: string },
) {
  await requireAdminUser(prisma, adminId);
  const job = await prisma.supplierFulfillment.findUniqueOrThrow({
    where: { id },
    include: { order: { select: { paymentMetadata: true } } },
  });
  if (
    confirmation &&
    (job.reference !== confirmation.reference || job.currency !== confirmation.currency)
  )
    throw denied();
  const selected = await quoteManualSupplier(job, registry);
  const adapter = registry.get(job.supplier as SupplierId)!;
  const cost = new Prisma.Decimal(selected.quote.cost);
  const approved = job.approvedCost ?? job.maximumCost;
  if (confirmation && (!acceptedCost || !cost.eq(acceptedCost)))
    throw new AppError(409, "SUPPLIER_PRICE_CHANGED", "Supplier confirmation is stale");
  if (cost.gt(approved) && (!acceptedCost || !cost.eq(acceptedCost)))
    throw new AppError(409, "SUPPLIER_COST_INCREASED", "New supplier cost must be accepted", {
      cost: cost.toString(),
      currency: job.currency,
    });
  const usesLiveWallet =
    adapter.capabilities.walletExposure &&
    (manualUsesLiveWallet(job.supplier) ||
      (adapter.capabilities.autoLiveWallet && !readManualSupplier(job.order.paymentMetadata)));
  const liveBalance = usesLiveWallet
    ? walletAmount(await adapter.walletBalance?.().catch(() => null), job.currency)
    : null;
  if (usesLiveWallet && !liveBalance)
    throw new AppError(
      503,
      "SUPPLIER_WALLET_UNAVAILABLE",
      "Supplier wallet balance could not be verified",
    );
  await prisma.$transaction(async (tx) => {
    await lockOrder(tx, job.orderId);
    await requireAdminUser(tx, adminId);
    const latest = await tx.supplierFulfillment.findUniqueOrThrow({ where: { id } });
    const fresh = await eligible(tx, job.orderId, latest.orderItemId);
    if (
      latest.state !== "AWAITING_FUNDS" ||
      latest.reference !== job.reference ||
      !latest.maximumCost.eq(job.maximumCost) ||
      !(latest.approvedCost ?? latest.maximumCost).eq(approved) ||
      fresh.signature !== job.variantKey ||
      selected.expiry <= Date.now()
    )
      throw denied();
    const ready = await tx.supplierFulfillment.update({
      where: { id },
      data: {
        state: "READY",
        quoteId: selected.quote.quoteId,
        maximumCost: cost,
        approvedCost: Prisma.Decimal.max(approved, cost),
        expiresAt: new Date(selected.expiry),
      },
    });
    if (adapter.capabilities.walletExposure)
      await reserveWallet(tx, ready, liveBalance ?? undefined);
    if (cost.gt(approved))
      await tx.siteSetting.create({
        data: {
          key: "supplierAudit." + randomUUID(),
          value: JSON.stringify({
            action: "acceptCost",
            id,
            adminId,
            cost: cost.toString(),
            at: new Date(),
          }),
        },
      });
  });
  return processSupplierFulfillment(id, registry);
}

async function renewStockQuote(job: SupplierFulfillment, registry: Registry) {
  const current = await eligible(prisma, job.orderId, job.orderItemId);
  if (
    current.signature !== job.variantKey ||
    !current.order.supplierCheckoutQuotes.length ||
    readManualSupplier(current.order.paymentMetadata)
  )
    throw denied();
  const selected = await selectSupplierPurchase(
    {
      ...current.item.plan,
      productType: current.item.product.type,
      supplierMappings: readMappings(current.item.plan.supplierMappings).filter(
        (mapping) =>
          mapping.supplier === job.supplier &&
          mapping.externalId === job.externalId &&
          mapping.fingerprint === job.fingerprint,
      ),
    },
    registry,
    undefined,
    true,
  );
  if (
    selected.quote.currency !== job.currency ||
    new Prisma.Decimal(selected.quote.cost).gt(job.approvedCost ?? job.maximumCost)
  )
    return job;
  const adapter = registry.get(job.supplier as SupplierId);
  let canUseWallet = true;
  if (adapter?.capabilities.walletExposure) {
    const balance = walletAmount(await adapter.walletBalance?.().catch(() => null), job.currency);
    if (!balance) return job;
    if (adapter.capabilities.autoLiveWallet) {
      canUseWallet = balance.gte(selected.quote.cost);
    } else {
      const allowance = await walletAllowance(job.supplier, job.currency).catch(() => null);
      canUseWallet = !!allowance && balance.lte(allowance) && balance.gte(selected.quote.cost);
    }
  }
  if (!canUseWallet && job.state === "AWAITING_FUNDS") return job;
  const renewed = await prisma.$transaction(async (tx) => {
    await lockOrder(tx, job.orderId);
    const latest = await tx.supplierFulfillment.findUniqueOrThrow({ where: { id: job.id } });
    if (latest.state !== job.state || !canRefreshSupplierQuote(latest, registry)) return latest;
    const fresh = await eligible(tx, job.orderId, latest.orderItemId);
    // Older precheck failures could leave the exposure value after releasing the wallet.
    const wallet = latest.walletExposure
      ? await tx.supplierWalletBudget.findUnique({
          where: { supplier: latest.supplier },
          select: { activeReference: true },
        })
      : null;
    if (
      fresh.signature !== latest.variantKey ||
      readManualSupplier(fresh.order.paymentMetadata) ||
      latest.reference !== job.reference ||
      latest.quoteId !== job.quoteId ||
      wallet?.activeReference === latest.reference ||
      latest.chargedCost ||
      latest.supplierOrderId ||
      selected.expiry <= Date.now()
    )
      throw denied();
    return tx.supplierFulfillment.update({
      where: { id: latest.id },
      data: {
        state: canUseWallet ? "READY" : "AWAITING_FUNDS",
        result: Prisma.DbNull,
        walletExposure: null,
        quoteId: selected.quote.quoteId,
        maximumCost: selected.quote.cost,
        approvedCost: latest.approvedCost ?? latest.maximumCost,
        expiresAt: new Date(selected.expiry),
      },
    });
  });
  if (!canUseWallet && renewed.state === "AWAITING_FUNDS")
    void notifySupplierFulfillmentState(renewed.orderId, renewed.id, renewed.supplier, renewed.state, null).catch(() => {});
  return renewed;
}

export async function processSupplierFulfillment(id: string, registry: Registry = live) {
  let found = await prisma.supplierFulfillment.findUniqueOrThrow({ where: { id } });
  const wasWaiting = canRefreshSupplierQuote(found, registry);
  if (wasWaiting) {
    try {
      found = await renewStockQuote(found, registry);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      if (error.code !== "SUPPLIER_ORDER_INELIGIBLE") return summary(found);
      await prisma.supplierFulfillment.updateMany({
        where: { id, state: "REVIEW", quoteId: found.quoteId, result: { path: ["reason"], equals: AWAITING_STOCK } },
        data: { state: "REVIEW", result: { reason: PRECHECK_REVIEW } },
      });
      return summary(await prisma.supplierFulfillment.findUniqueOrThrow({ where: { id } }));
    }
    if (found.state !== "READY") return summary(found);
  }
  const supplier = found.supplier as SupplierId;
  const adapter = registry.get(supplier);
  if (
    !wasWaiting &&
    found.state === "READY" &&
    adapter?.capabilities.walletExposure &&
    process.env[supplierEndpoints[supplier].env]?.trim()
  )
    try {
      await syncCatalog(supplier);
    } catch (error) {
      if (!(error instanceof AppError && error.code === "SYNC_BUSY")) throw error;
      return summary(found);
    }
  const liveBalance =
    found.state === "READY" && adapter?.capabilities.autoLiveWallet
      ? walletAmount(await adapter.walletBalance?.().catch(() => null), found.currency)
      : null;
  const reservation = await prisma.$transaction(async (tx) => {
    await lockOrder(tx, found.orderId);
    let job = await tx.supplierFulfillment.findUniqueOrThrow({ where: { id } });
    if (job.state !== "READY") return { job, send: false };
    const payment = await tx.order.findUniqueOrThrow({
      where: { id: job.orderId },
      select: { paymentMetadata: true },
    });
    const manual = !!readManualSupplier(payment.paymentMetadata);
    if (!env.SUPPLIER_MANUAL_APPROVAL && manual)
      return { job, send: false };
    if (!supplierSupported(adapter))
      throw new AppError(503, "SUPPLIER_PURCHASE_UNSUPPORTED", "Bounded supplier adapter required");
    let valid = false;
    let retryable = false;
    try {
      const current = await eligible(tx, job.orderId, job.orderItemId);
      const samePlan = current.signature === job.variantKey;
      retryable =
        samePlan &&
        current.order.supplierCheckoutQuotes.length > 0 &&
        !readManualSupplier(current.order.paymentMetadata);
      valid =
        samePlan &&
        job.expiresAt.getTime() > Date.now() &&
        matchingOffers(current.item.plan, await catalogs(tx)).some(
          ({ offer }) =>
            offer.supplier === job.supplier &&
            offer.externalId === job.externalId &&
            offer.fingerprint === job.fingerprint,
        );
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      valid = false;
    }
    if (!valid) {
      await settleWallet(tx, job, "0");
      return {
        // Marked so an admin can refund it: no purchase endpoint was called.
        job: await tx.supplierFulfillment.update({
          where: { id },
          data: {
            state: "REVIEW",
            walletExposure: null,
            result: { reason: retryable ? AWAITING_STOCK : PRECHECK_REVIEW },
          },
        }),
        send: false,
      };
    }
    if (adapter.capabilities.walletExposure) {
      const useLiveBalance = adapter.capabilities.autoLiveWallet && !manual;
      if (useLiveBalance && !liveBalance) return { job, send: false };
      try {
        job = await reserveWallet(tx, job, useLiveBalance ? liveBalance! : undefined);
      } catch (error) {
        if (isWalletShortfall(error)) {
          await settleWallet(tx, job, "0");
          const awaiting = await tx.supplierFulfillment.update({
            where: { id },
            data: { state: "AWAITING_FUNDS", walletExposure: null },
          });
          return { job: awaiting, send: false, awaitingFunds: true };
        }
        throw error;
      }
    }
    return {
      job: await tx.supplierFulfillment.update({ where: { id }, data: { state: "SENDING" } }),
      send: true,
      awaitingFunds: false,
    };
  });
  if (reservation.awaitingFunds) {
    void notifySupplierFulfillmentState(
      reservation.job.orderId,
      reservation.job.id,
      reservation.job.supplier,
      "AWAITING_FUNDS",
      reservation.job.supplierOrderId,
    ).catch(() => {});
  }
  if (!reservation.send) return summary(reservation.job);
  const job = reservation.job;
  let response: unknown;
  try {
    response = await registry.get(job.supplier as SupplierId)!.purchase({
      reference: job.reference,
      externalId: job.externalId,
      quantity: 1,
      quoteId: job.quoteId,
      maximumCost: job.maximumCost.toString(),
      currency: job.currency as "USD" | "USDT",
      ...(job.customerEmail ? { customerEmail: job.customerEmail } : {}),
    });
  } catch {
    return applyResult(id, job.reference, { state: "NOT_FOUND" });
  }
  return applyResult(id, job.reference, response);
}

function canRefreshSupplierQuote(job: SupplierFulfillment, registry: Registry) {
  return isAwaitingSupplierStock(job) ||
    (job.state === "AWAITING_FUNDS" && !job.walletExposure && !job.chargedCost &&
      !job.supplierOrderId && job.result === null &&
      registry.get(job.supplier as SupplierId)?.capabilities.autoLiveWallet === true);
}

export async function reconcileSupplierFulfillment(id: string, registry: Registry = live) {
  const job = await prisma.supplierFulfillment.findUniqueOrThrow({ where: { id } });
  if (!["SENDING", "PENDING", "UNCERTAIN"].includes(job.state)) return summary(job);
  const adapter = registry.get(job.supplier as SupplierId);
  if (!supplierSupported(adapter))
    throw new AppError(503, "SUPPLIER_PURCHASE_UNSUPPORTED", "Supplier lookup unavailable");
  let response: unknown;
  try {
    response = await adapter.lookup({
      reference: job.reference,
      externalId: job.externalId,
      ...(job.supplierOrderId ? { supplierOrderId: job.supplierOrderId } : {}),
    });
  } catch {
    return summary(job);
  }
  return applyResult(id, job.reference, response);
}
