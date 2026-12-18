import { Router } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../../lib/prisma";
import { authenticate } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { AppError } from "../../utils/httpError";
import { getPublicCartPlans, invalidateCatalogCache } from "../catalog/catalog.service";
import { quote, sourceStates } from "../suppliers/suppliers.service";
import type { SupplierCheckout } from "../suppliers/checkout";
import { readVariant } from "../suppliers/variant";
import { getPaymentConfig } from "./orders.service";
import { checkSnappPayEligibility, isSnappPayEnabled } from "../payments/snapppay";
import { recordStorefrontStep } from "../analytics/analytics.service";
import { getWelcomeGift } from "./welcome-gift";
import { cartPlanPrice, createInternalCartOrder } from "./cart-checkout";
import { assertRenewalCartPlan } from "./renewals";
import {
  CART_LIFETIME,
  CART_LIMIT,
  allocateOrderAmounts,
  cartChanged,
  cartNotice,
  cartRevision,
  cartSignature,
  discountPercentFor,
  cartDiscountDecision,
  isCartPlanAvailable,
  lockCartLine,
  releaseCartLine,
  resellerDiscountForUser,
  resolveCartCurrency,
  toIrr,
} from "./cart-state";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const guestPreviewQuery = z
  .object({
    planIds: z
      .string()
      .max(CART_LIMIT * 101)
      .transform((value) => value.split(","))
      .pipe(
        z
          .array(id)
          .min(1)
          .max(CART_LIMIT)
          .refine((ids) => new Set(ids).size === ids.length),
      ),
  })
  .strict();
const params = z.object({ id });
const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9_-]{1,48}$/)
  .optional();
const amount = z.string().regex(/^\d{1,10}(\.\d{1,2})?$/);
const emailField = z.string().trim().toLowerCase().email().max(254);
const extraIds = z
  .array(id)
  .max(9)
  .refine((ids) => new Set(ids).size === ids.length)
  .optional();
const notFound = () => new AppError(404, "NOT_FOUND", "Cart item not found");
const unavailable = () => new AppError(409, "OUT_OF_STOCK", "Product is no longer available");
const planInclude = {
  product: {
    select: { id: true, name: true, slug: true, image: true, imageMimeType: true, isActive: true },
  },
} as const;
const cartInclude = {
  plan: { include: planInclude },
  _count: { select: { inventory: true } },
} as const;
type Line = Prisma.CartLineGetPayload<{ include: typeof cartInclude }>;

async function readLine(userId: string, lineId: string) {
  const line = await prisma.cartLine.findFirst({
    where: { id: lineId, userId, orderId: null },
    include: cartInclude,
  });
  if (!line || line.expiresAt <= new Date()) throw notFound();
  return line;
}
// The extra lines of a grouped review in one owner-scoped read, in the order sent.
async function readLines(userId: string, lineIds: string[]) {
  if (!lineIds.length) return [];
  const rows = await prisma.cartLine.findMany({
    where: { id: { in: lineIds }, userId, orderId: null },
    include: cartInclude,
  });
  const now = new Date();
  const byId = new Map(rows.map((row) => [row.id, row]));
  return lineIds.map((lineId) => {
    const line = byId.get(lineId);
    if (!line || line.expiresAt <= now) throw notFound();
    return line;
  });
}
// Supplier quotes call outside services. Each adapter has its own request timeout;
// this caps how many run at once for one review and reports the first failure in
// line order, as the sequential loop did.
const SUPPLIER_QUOTE_CONCURRENCY = 3;
async function settleInOrder<T, R>(items: T[], limit: number, run: (item: T) => Promise<R>) {
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      try {
        results[index] = { status: "fulfilled", value: await run(items[index]) };
      } catch (reason) {
        results[index] = { status: "rejected", reason };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  const failed = results.find((result) => result.status === "rejected");
  if (failed) throw (failed as PromiseRejectedResult).reason;
  return results.map((result) => (result as PromiseFulfilledResult<R>).value);
}
async function availablePlans(lines: Line[]) {
  const planIds = lines
    .filter((line) => line.plan.source !== "SUPPLIER")
    .map((line) => line.planId);
  if (!planIds.length) return new Map<string, number>();
  const stock = await prisma.inventoryItem.groupBy({
    by: ["planId"],
    where: { planId: { in: planIds }, status: "AVAILABLE" },
    _count: { _all: true },
  });
  return new Map(stock.flatMap((row) => (row.planId ? [[row.planId, row._count._all] as const] : [])));
}

function availableStockForLine(line: Line, available: Map<string, number>) {
  return line._count.inventory + (available.get(line.planId) ?? 0);
}

function hasInternalStock(line: Line, available: Map<string, number>) {
  return availableStockForLine(line, available) >= line.quantity;
}

async function preview(line: Line, available: Map<string, number>) {
  if (
    !(await isCartPlanAvailable(prisma, line.userId, line.plan)) ||
    line.signature !== cartSignature(line.plan)
  )
    return { amount: null, notice: "UNAVAILABLE" };
  try {
    const current =
      line.plan.source === "SUPPLIER"
        ? new Prisma.Decimal((await quote(line.planId, { allowSync: false })).amount)
        : hasInternalStock(line, available)
          ? cartPlanPrice(line.plan)
          : null;
    return {
      amount: current?.toString() ?? null,
      notice: cartNotice(line.amount, current, line.currency),
    };
  } catch (error) {
    if (error instanceof AppError && ["NO_CURRENT_OFFER", "NOT_FOUND"].includes(error.code))
      return { amount: null, notice: "UNAVAILABLE" };
    return { amount: null, notice: "PRICE_UNAVAILABLE" };
  }
}
export const cartRouter = Router();
cartRouter.get("/guest-preview", validate({ query: guestPreviewQuery }), async (_req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const { planIds } = res.locals.query as z.output<typeof guestPreviewQuery>;
  res.json({ items: await getPublicCartPlans(planIds) });
});
cartRouter.use(authenticate, (req, _res, next) => {
  if (req.user?.role !== "USER" || req.authMethod === "api-key")
    throw new AppError(403, "FORBIDDEN", "Customer account required");
  next();
});
cartRouter.get("/count", async (req, res) => {
  const countAgg = await prisma.cartLine.aggregate({
    _sum: { quantity: true },
    where: { userId: req.user!.id, orderId: null, expiresAt: { gt: new Date() } },
  });
  const count = countAgg._sum.quantity ?? 0;
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ count });
});
cartRouter.get("/", async (req, res) => {
  const lines = await prisma.cartLine.findMany({
    where: { userId: req.user!.id, orderId: null, expiresAt: { gt: new Date() } },
    include: cartInclude,
    orderBy: { expiresAt: "asc" },
  });
  res.setHeader("Cache-Control", "private, no-store");
  const available = await availablePlans(lines);
  const sources = await sourceStates(lines.map((line) => line.plan));
  const items = await Promise.all(
      lines.map(async (line) => ({
        id: line.id,
        planId: line.planId,
        quantity: line.quantity,
        maxQuantity:
          line.plan.source === "SUPPLIER"
            ? 1
            : Math.min(CART_LIMIT, availableStockForLine(line, available)),
        expiresAt: line.expiresAt,
        currency: line.currency,
        savedAmount: line.amount.toString(),
        supplier: line.plan.source === "SUPPLIER",
        emailRequired:
          line.plan.source === "SUPPLIER" &&
          readVariant(line.plan.variant)?.fulfillment === "INVITE",
        customerEmail: line.customerEmail ?? null,
        productId: line.plan.product.id,
        product: line.plan.product.name,
        slug: line.plan.product.slug,
        image: line.plan.product.image,
        hasImage: Boolean(line.plan.product.imageMimeType),
        label: line.plan.label,
        variant: readVariant(line.plan.variant),
        durationDays: line.plan.durationDays,
        sellerTerms: sources.get(line.planId)?.terms,
        ...(await preview(line, available)),
      })),
  );
  // Preview only purchasable rows. The invoice obtains fresh quotes before payment.
  const priced = items.flatMap((item, index) =>
    item.amount === null ? [] : [{ line: lines[index], amount: new Prisma.Decimal(item.amount) }],
  );
  if (!priced.length) {
    res.json({ lines: items, summary: null });
    return;
  }
  const currency = resolveCartCurrency(
    priced.map(({ line }) => ({ currency: line.currency, source: line.plan.source })),
  );
  let subtotal = new Prisma.Decimal(0);
  let baseSubtotal = new Prisma.Decimal(0);
  for (const { line, amount } of priced) {
    const extended = (unit: Prisma.Decimal) =>
      (currency === "IRR" ? toIrr(unit, line.currency) : unit).mul(line.quantity);
    subtotal = subtotal.add(extended(amount));
    baseSubtotal = baseSubtotal.add(extended(line.plan.source === "SUPPLIER" ? amount : line.plan.price));
  }
  const [account, gift] = await Promise.all([
    resellerDiscountForUser(prisma, req.user!.id),
    getWelcomeGift(req.user!.id),
  ]);
  const { discount, codeApplied } = cartDiscountDecision({
    subtotal, baseSubtotal, currency, resellerPercent: account.discountPercent,
    codePercent: gift?.state === "AVAILABLE" ? gift.percent : 0,
  });
  res.json({
    lines: items,
    summary: {
      currency, subtotal: subtotal.toString(), discount: discount.toString(),
      total: subtotal.sub(discount).toString(),
      discountSource: codeApplied ? "welcome" : discount.gt(0) ? "account" : null,
      resellerDiscountPercent: account.discountPercent,
    },
  });
});
cartRouter.post(
  "/items",
  validate({
    body: z
      .object({
        planId: id,
        quantity: z.coerce.number().int().min(1).max(CART_LIMIT).optional(),
        setQuantity: z.boolean().optional(),
        renewalOrderItemId: id.optional(),
        expectedCustomerId: id.optional(),
        customerEmail: emailField.optional(),
      })
      .strict(),
  }),
  async (req, res) => {
    const userId = req.user!.id;
    const expectedCustomerId: string | undefined = req.body.expectedCustomerId;
    if (expectedCustomerId && expectedCustomerId !== userId)
      throw new AppError(403, "CART_SESSION_CHANGED", "Customer session changed");
    const idOfPlan: string = req.body.planId;
    const requestedQuantity: number | undefined = req.body.quantity;
    const setQuantity = req.body.setQuantity === true;
    const renewalOrderItemId: string | undefined = req.body.renewalOrderItemId;
    const requestedEmail: string | undefined = req.body.customerEmail;
    if (renewalOrderItemId)
      await assertRenewalCartPlan(prisma, userId, renewalOrderItemId, idOfPlan);
    const current = await prisma.productPlan.findUnique({
      where: { id: idOfPlan },
      include: planInclude,
    });
    if (
      !current ||
      (expectedCustomerId && !current.isActive) ||
      !(await isCartPlanAvailable(prisma, userId, current))
    )
      throw unavailable();
    if (current.source === "SUPPLIER" && (requestedQuantity ?? 1) > 1)
      throw new AppError(
        409,
        "SUPPLIER_SINGLE_UNIT",
        "Supplier plans are limited to one unit per item",
      );
    const checkout = req.app.locals.supplierCheckout as SupplierCheckout;
    let inviteEmail: string | null = null;
    if (current.source === "SUPPLIER") {
      const eligibility = await checkout.checkPlanEligibility(current.id);
      if (!eligibility.eligible)
        throw new AppError(409, "SUPPLIER_INQUIRY_ONLY", "Contact support for this plan");
      if (eligibility.emailRequired) {
        if (!requestedEmail)
          throw new AppError(
            400,
            "INVITE_EMAIL_REQUIRED",
            "Customer email is required for this plan",
          );
        inviteEmail = requestedEmail;
      }
    }
    const signature = cartSignature(current);
    const estimate = current.source === "SUPPLIER" ? await quote(current.id) : null;
    let released = false;
    const line = await prisma.$transaction(async (tx) => {
      released = false;
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR NO KEY UPDATE`;
      if (
        (
          await tx.user.findFirst({
            where: { id: userId, suspendedAt: null },
            select: { role: true },
          })
        )?.role !== "USER"
      )
        throw new AppError(403, "FORBIDDEN", "Customer account required");
      const plan = await tx.productPlan.findUnique({
        where: { id: idOfPlan },
        include: planInclude,
      });
      if (
        !plan ||
        (expectedCustomerId && !plan.isActive) ||
        !(await isCartPlanAvailable(tx, userId, plan)) ||
        signature !== cartSignature(plan)
      )
        throw cartChanged();
      if (plan.source === "SUPPLIER" && (requestedQuantity ?? 1) > 1)
        throw new AppError(
          409,
          "SUPPLIER_SINGLE_UNIT",
          "Supplier plans are limited to one unit per item",
        );
      if (renewalOrderItemId) await assertRenewalCartPlan(tx, userId, renewalOrderItemId, idOfPlan);
      const existing = await tx.cartLine.findUnique({
        where: { userId_planId: { userId, planId: idOfPlan } },
      });
      if (existing) {
        const locked = await lockCartLine(tx, userId, existing.id);
        if (locked.orderId) {
          const order = await tx.order.findFirst({
            where: { id: locked.orderId, userId },
            select: { paymentStatus: true },
          });
          if (!order || !["PAID", "EXPIRED", "REFUNDED"].includes(order.paymentStatus))
            throw new AppError(409, "ORDER_IN_PROGRESS", "This item already has an open order");
        }
        if (!locked.orderId && locked.expiresAt > new Date()) {
          if ((requestedQuantity === undefined && !setQuantity) || plan.source === "SUPPLIER") {
            if (inviteEmail && locked.customerEmail !== inviteEmail)
              return tx.cartLine.update({
                where: { id: locked.id },
                data: { customerEmail: inviteEmail },
              });
            return locked;
          }
          const nextQty = setQuantity
            ? (requestedQuantity ?? locked.quantity)
            : locked.quantity + (requestedQuantity ?? 1);
          const otherCountAgg = await tx.cartLine.aggregate({
            _sum: { quantity: true },
            where: { userId, orderId: null, id: { not: locked.id } },
          });
          if ((otherCountAgg._sum.quantity ?? 0) + nextQty > CART_LIMIT)
            throw new AppError(409, "CART_FULL", "The cart supports up to ten items");
          const [availCount, heldCount] = await Promise.all([
            tx.inventoryItem.count({
              where: { planId: plan.id, productId: plan.productId, status: "AVAILABLE" },
            }),
            tx.inventoryItem.count({
              where: { cartLineId: locked.id, status: "RESERVED" },
            }),
          ]);
          if (availCount + heldCount < nextQty)
            throw new AppError(
              409,
              "INSUFFICIENT_STOCK",
              "Not enough available stock for this quantity",
            );
          return tx.cartLine.update({
            where: { id: locked.id },
            data: {
              quantity: nextQty,
              ...(inviteEmail && locked.customerEmail !== inviteEmail
                ? { customerEmail: inviteEmail }
                : {}),
            },
          });
        }
        released = await releaseCartLine(tx, locked.id);
      }
      const createQty = requestedQuantity ?? 1;
      const currentCountAgg = await tx.cartLine.aggregate({
        _sum: { quantity: true },
        where: { userId, orderId: null },
      });
      if ((currentCountAgg._sum.quantity ?? 0) + createQty > CART_LIMIT)
        throw new AppError(409, "CART_FULL", "The cart supports up to ten items");
      if (
        plan.source !== "SUPPLIER" &&
        (await tx.inventoryItem.count({
          where: { planId: plan.id, productId: plan.productId, status: "AVAILABLE" },
        })) < createQty
      )
        throw createQty > 1
          ? new AppError(
              409,
              "INSUFFICIENT_STOCK",
              "Not enough available stock for this quantity",
            )
          : unavailable();
      return tx.cartLine.create({
        data: {
          userId,
          planId: idOfPlan,
          quantity: createQty,
          signature,
          customerEmail: inviteEmail,
          expiresAt: new Date(Date.now() + CART_LIFETIME),
          currency: estimate?.currency ?? plan.currency,
          amount: estimate ? new Prisma.Decimal(estimate.amount) : cartPlanPrice(plan),
        },
      });
    });
    if (released) invalidateCatalogCache();
    res.status(201).json({ id: line.id, quantity: line.quantity, expiresAt: line.expiresAt });
  },
);
cartRouter.delete("/items/:id", validate({ params }), async (req, res) => {
  const released = await prisma.$transaction(async (tx) => {
    const line = await lockCartLine(tx, req.user!.id, String(req.params.id));
    if (line.orderId) throw cartChanged();
    return releaseCartLine(tx, line.id);
  });
  if (released) invalidateCatalogCache();
  res.status(204).end();
});
cartRouter.post(
  "/items/:id/review",
  validate({ params, body: z.object({ code, extraIds }).strict() }),
  async (req, res) => {
    const line = await readLine(req.user!.id, String(req.params.id));
    const extras: string[] = req.body.extraIds ?? [];
    if (extras.includes(line.id)) throw cartChanged();
    const lines = [line, ...(await readLines(line.userId, extras))];
    if (lines.reduce((sum, item) => sum + item.quantity, 0) > CART_LIMIT) throw cartChanged();
    const checkout = req.app.locals.supplierCheckout as SupplierCheckout;
    const privateStock = lines.some((item) => !item.plan.isActive);
    const [availability, available] = await Promise.all([
      Promise.all(lines.map((item) => isCartPlanAvailable(prisma, line.userId, item.plan))),
      availablePlans(lines),
    ]);
    if (
      (privateStock && lines.length !== 1) ||
      availability.some((allowed) => !allowed) ||
      lines.some(
        (item) =>
          item.signature !== cartSignature(item.plan) ||
          item.plan.supplierInquiryOnly ||
          (item.plan.source !== "SUPPLIER" && !hasInternalStock(item, available)),
      )
    )
      throw unavailable();
    const currency = resolveCartCurrency(
      lines.map((item) => ({ currency: item.currency, source: item.plan.source })),
    );
    const [codePercent, reseller] = await Promise.all([
      discountPercentFor(prisma, line.userId, req.body.code),
      resellerDiscountForUser(prisma, line.userId),
    ]);
    const supplierLines = lines.filter((item) => item.plan.source === "SUPPLIER");
    // Input errors are reported before any outside quote is requested.
    if (
      supplierLines.some(
        (item) =>
          readVariant(item.plan.variant)?.fulfillment === "INVITE" && !item.customerEmail?.trim(),
      )
    )
      throw new AppError(400, "INVITE_EMAIL_REQUIRED", "Customer email is required for this plan");
    const quoted = await settleInOrder(supplierLines, SUPPLIER_QUOTE_CONCURRENCY, (item) =>
      checkout.quote(line.userId, item.planId),
    );
    const firms = new Map<string, Awaited<ReturnType<SupplierCheckout["quote"]>>>(
      supplierLines.map((item, index) => [item.id, quoted[index]]),
    );
    const items = lines.map((item) => {
      const firm = firms.get(item.id);
      const rawUnit = firm ? new Prisma.Decimal(firm.amount) : cartPlanPrice(item.plan);
      const rawBaseUnit = firm ? new Prisma.Decimal(firm.amount) : item.plan.price;
      const unitPrice = currency === "IRR" ? toIrr(rawUnit, item.currency) : rawUnit;
      const unitBasePrice = currency === "IRR" ? toIrr(rawBaseUnit, item.currency) : rawBaseUnit;
      const price = unitPrice.mul(item.quantity);
      const basePrice = unitBasePrice.mul(item.quantity);
      const saved = currency === "IRR" ? toIrr(item.amount, item.currency) : item.amount;
      return { line: item, firm, unitPrice, price, basePrice, saved };
    });
    const subtotal = items.reduce((total, item) => total.add(item.price), new Prisma.Decimal(0));
    const baseSubtotal = items.reduce(
      (total, item) => total.add(item.basePrice),
      new Prisma.Decimal(0),
    );
    if (subtotal.gte("10000000000"))
      throw new AppError(409, "INVOICE_LIMIT", "Split the invoice into smaller orders");
    const { discount, codeApplied } = cartDiscountDecision({
      subtotal,
      baseSubtotal,
      codePercent,
      resellerPercent: reseller.discountPercent,
      currency,
    });
    const grandTotal = subtotal.sub(discount);
    const netAmounts = allocateOrderAmounts(
      items.map((item) => item.price),
      grandTotal,
      currency === "IRR" ? 0 : 2,
    );
    const singleSupplier = lines.length === 1 && firms.size === 1;
    const firmList = [...firms.values()];
    const [baseMethods, snappEligibility] = await Promise.all([
      singleSupplier
        ? Promise.resolve(firmList[0].methods)
        : firmList.length > 0
          ? Promise.resolve({
              online: false,
              digipay: false,
              paystar: false,
              cardToCard: firmList.every((firm) => firm.methods.cardToCard),
            })
          : getPaymentConfig(),
      !privateStock &&
      firmList.length === 0 &&
      currency === "IRR" &&
      isSnappPayEnabled() &&
      grandTotal.gt(0)
        ? checkSnappPayEligibility(Math.round(Number(grandTotal)))
        : Promise.resolve({ eligible: false } as const),
    ]);
    const methods = baseMethods;
    await recordStorefrontStep(
      "cart_invoice_reviewed",
      String(req.headers["user-agent"] ?? ""),
    ).catch(() => {});
    res.json({
      invoice: {
        id: line.id,
        currency,
        items: items.map(({ line: item, firm, unitPrice, price, saved }, index) => {
          const netAmount = netAmounts[index];
          return {
            id: item.id,
            product: item.plan.product.name,
            label: item.plan.label,
            variant: readVariant(item.plan.variant),
            durationDays: item.plan.durationDays,
            sellerTerms: firm?.sellerTerms,
            quantity: item.quantity,
            unitAmount: unitPrice.toString(),
            supplier: item.plan.source === "SUPPLIER",
            ...(item.customerEmail ? { customerEmail: item.customerEmail } : {}),
            ...(firm ? { quoteId: firm.id } : {}),
            amount: price.toString(),
            discountShare: price.sub(netAmount).toString(),
            netAmount: netAmount.toString(),
            notice: cartNotice(saved, unitPrice, currency),
          };
        }),
        subtotal: subtotal.toString(),
        codeApplied,
        discount: discount.toString(),
        total: grandTotal.toString(),
        resellerDiscountPercent: reseller.discountPercent,
        walletBalanceIrr: reseller.walletBalanceIrr,
        revision: singleSupplier
          ? undefined
          : cartRevision(
              items.map(({ line: item, firm, price }) => ({
                line: item,
                price,
                quoteId: firm?.id,
              })),
            ),
        quoteId: singleSupplier ? firmList[0].id : undefined,
        ...(!singleSupplier && firmList.length > 0
          ? {
              quoteIds: Object.fromEntries(
                [...firms.entries()].map(([lineId, firm]) => [lineId, firm.id]),
              ),
            }
          : {}),
        expiresAt: new Date(
          Math.min(
            ...lines.map((item) => item.expiresAt.getTime()),
            ...firmList.map((firm) => Date.parse(firm.expiresAt)),
          ),
        ),
        methods: {
          online: !privateStock && methods.online,
          digipay: !privateStock && Boolean(methods.digipay),
          paystar: !privateStock && Boolean(methods.paystar),
          cardToCard: methods.cardToCard,
          ...(snappEligibility.eligible ? { snapppay: true } : {}),
          ...(!privateStock &&
          firms.size === 0 &&
          currency === "IRR" &&
          reseller.walletBalanceIrr >= Number(grandTotal)
            ? { wallet: true }
            : {}),
        },
        ...(snappEligibility.eligible
          ? {
              snapppay: {
                title: snappEligibility.title,
                description: snappEligibility.description,
              },
            }
          : {}),
      },
    });
  },
);
cartRouter.post(
  "/items/:id/pay",
  validate({
    params,
    body: z
      .object({
        subtotal: amount,
        total: amount,
        code,
        quoteId: id.optional(),
        quoteIds: z.record(id, id).optional(),
        extraIds,
        revision: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .optional(),
        method: z.enum(["online", "digipay", "paystar", "snapppay", "card_to_card", "wallet"]),
        cellNumber: z.string().trim().max(32).optional(),
      })
      .strict(),
  }),
  async (req, res) => {
    const userId = req.user!.id;
    const lineId = String(req.params.id);
    const extras: string[] = req.body.extraIds ?? [];
    if (extras.includes(lineId)) throw cartChanged();
    const requestedIds = [lineId, ...extras];
    if (requestedIds.length > CART_LIMIT) throw cartChanged();
    const lines = await prisma.cartLine.findMany({
      where: { id: { in: requestedIds }, userId },
      include: { plan: { select: { source: true } } },
    });
    if (
      lines.length !== requestedIds.length ||
      lines.some((item) => !item.orderId && item.expiresAt <= new Date())
    )
      throw notFound();
    const payment = {
      lineId,
      extraIds: extras,
      revision: req.body.revision,
      subtotal: req.body.subtotal,
      total: req.body.total,
      code: req.body.code,
    };
    const hasSupplier = lines.some((item) => item.plan.source === "SUPPLIER");
    if (hasSupplier && (req.body.method === "wallet" || req.body.method === "snapppay")) {
      throw new AppError(
        409,
        "METHOD_UNAVAILABLE",
        "This payment method is unavailable for supplier items",
      );
    }
    const checkout = req.app.locals.supplierCheckout as SupplierCheckout;
    const { started, body } = !hasSupplier
      ? await (() => {
          if (req.body.quoteId || req.body.quoteIds || !payment.revision) throw cartChanged();
          return createInternalCartOrder(userId, payment, req.body.method, req.body.cellNumber);
        })()
      : lines.length === 1
        ? await (() => {
            if (!req.body.quoteId || req.body.quoteIds || extras.length || payment.revision)
              throw cartChanged();
            return checkout.createWithStatus(
              userId,
              req.body.quoteId,
              req.body.method,
              payment,
              req.body.cellNumber,
            );
          })()
        : await (() => {
            if (req.body.quoteId || !req.body.quoteIds || !payment.revision) throw cartChanged();
            return checkout.createCombinedOrder(
              userId,
              payment,
              req.body.quoteIds,
              req.body.method,
            );
          })();
    if (started) {
      await recordStorefrontStep(
        "cart_payment_started",
        String(req.headers["user-agent"] ?? ""),
      ).catch(() => {});
    }
    res.status(201).json(body);
  },
);
