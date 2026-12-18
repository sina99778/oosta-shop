import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Prisma, type CustomInvoice } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { env } from "../../config/env";
import { SYSTEM_ACTOR, writeAuditLog, type AuditActor } from "../../lib/audit";
import { notifyAdmin } from "../../bot";
import { AppError } from "../../utils/httpError";
import { getGatewayConfig } from "../../lib/gatewayConfig";
import { getPaymentConfig } from "../orders/orders.service";
import {
  getPaymentProvider,
  getPaymentProviderForOrder,
  getPaystarCheckoutProvider,
} from "../payments/provider";
import {
  createDigipayTicket,
  deliverDigipayPurchase,
  digipayCallbackUrl,
  isDigipayEnabled,
  normalizeIranCellNumber,
  verifyDigipayPurchase,
} from "../payments/digipay";
import { publicFxRates } from "../suppliers/fx.service";
import { calculateCurrencyPayment } from "./fx-pricing";
import type {
  AdminInvoicesQuery,
  CreateInvoiceInput,
  PayInvoiceInput,
} from "./invoices.schemas";

const ALLOWED_RECEIPT_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "application/pdf",
]);

type InvoiceAuth = {
  token?: string;
  userId?: string;
  isAdmin?: boolean;
};

type InvoiceWithRelations = Prisma.CustomInvoiceGetPayload<{
  include: {
    user: { select: { id: true; name: true; email: true; phone: true } };
    receipts: { omit: { imageData: true } };
  };
}>;

function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

function tokensMatch(candidate: string | undefined, expected: string): boolean {
  if (!candidate) return false;
  return timingSafeEqual(sha256(candidate), sha256(expected));
}

function assertInvoiceAccess(invoice: CustomInvoice, auth: InvoiceAuth): void {
  if (auth.isAdmin) return;
  if (invoice.userId && auth.userId && invoice.userId === auth.userId) return;
  if (tokensMatch(auth.token, invoice.accessToken)) return;
  throw new AppError(404, "NOT_FOUND", "Invoice not found");
}

async function lockInvoiceById(tx: Prisma.TransactionClient, id: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM custom_invoices WHERE id = ${id} FOR UPDATE`;
}

function isExpired(invoice: Pick<CustomInvoice, "expiresAt" | "status">, now = Date.now()): boolean {
  return Boolean(
    invoice.expiresAt &&
      invoice.expiresAt.getTime() <= now &&
      invoice.status === "PENDING",
  );
}

function serializeReceipt(r: {
  id: string;
  status: string;
  reference: string | null;
  reviewerNote: string | null;
  mimeType: string;
  createdAt: Date;
  reviewedAt: Date | null;
}) {
  return {
    id: r.id,
    status: r.status,
    reference: r.reference,
    reviewerNote: r.reviewerNote,
    mimeType: r.mimeType,
    createdAt: r.createdAt,
    reviewedAt: r.reviewedAt,
  };
}

function serializeCustomerInvoice(invoice: InvoiceWithRelations, includeToken = false) {
  const amountIrr = Number(invoice.amountIrr);
  return {
    id: invoice.id,
    code: invoice.code,
    ...(includeToken ? { accessToken: invoice.accessToken } : {}),
    title: invoice.title,
    description: invoice.description,
    targetSiteUrl: invoice.targetSiteUrl,
    customerName: invoice.customerName,
    customerContact: invoice.customerContact,
    foreignCurrency: invoice.foreignCurrency,
    foreignAmount: invoice.foreignAmount ? Number(invoice.foreignAmount) : null,
    feeForeign: invoice.feeForeign ? Number(invoice.feeForeign) : null,
    exchangeRateIrr: invoice.exchangeRateIrr ? Number(invoice.exchangeRateIrr) : null,
    amountIrr,
    amountToman: Math.round(amountIrr / 10),
    currency: invoice.currency,
    status: invoice.status,
    paymentProvider: invoice.paymentProvider,
    paymentRefId: invoice.paymentRefId,
    fulfillmentNote: invoice.fulfillmentNote,
    paidAt: invoice.paidAt,
    completedAt: invoice.completedAt,
    expiresAt: invoice.expiresAt,
    createdAt: invoice.createdAt,
    receipts: invoice.receipts.map(serializeReceipt),
    ...(includeToken && invoice.user ? { user: invoice.user } : {}),
  };
}

async function generateUniqueCode(): Promise<string> {
  for (let i = 0; i < 6; i++) {
    const code = `INV-${randomBytes(4).toString("hex").toUpperCase()}`;
    const exists = await prisma.customInvoice.findUnique({
      where: { code },
      select: { id: true },
    });
    if (!exists) return code;
  }
  throw new AppError(500, "INVOICE_CODE_ERROR", "Unable to generate unique invoice code");
}

export async function createCustomInvoice(input: CreateInvoiceInput, actor?: AuditActor) {
  if (input.userId) {
    const user = await prisma.user.findUnique({
      where: { id: input.userId },
      select: { id: true },
    });
    if (!user) throw new AppError(404, "USER_NOT_FOUND", "Linked customer user was not found");
  }

  let expectedToman: number | null = null;
  let feeForeign: number | null = null;
  let exchangeRateIrr: number | null = null;
  if (input.foreignCurrency && input.foreignAmount) {
    const rates = await publicFxRates();
    const entry = rates.currencies[input.foreignCurrency];
    if (entry) {
      const calc = calculateCurrencyPayment(
        input.foreignCurrency,
        input.foreignAmount,
        entry.irr,
      );
      expectedToman = calc.totalToman;
      feeForeign = calc.feeForeign;
      exchangeRateIrr = entry.irr;
    } else {
      const rough = calculateCurrencyPayment(input.foreignCurrency, input.foreignAmount, 10);
      feeForeign = rough.feeForeign;
    }
  }

  const code = await generateUniqueCode();
  const accessToken = randomBytes(16).toString("hex");
  if (input.foreignCurrency && !input.overrideReason && expectedToman !== input.amountToman) {
    throw new AppError(409, "FX_QUOTE_CHANGED", "Refresh the exchange rate and review the total");
  }
  const amountIrr = (input.overrideReason ? input.amountToman : expectedToman ?? input.amountToman) * 10;
  const expiresAt = input.expiresInHours
    ? new Date(Date.now() + input.expiresInHours * 3600_000)
    : null;

  const created = await prisma.$transaction(async (tx) => {
    const row = await tx.customInvoice.create({
      data: {
        code,
        accessToken,
        userId: input.userId ?? null,
        customerName: input.customerName ?? null,
        customerContact: input.customerContact ?? null,
        title: input.title,
        description: input.description ?? null,
        targetSiteUrl: input.targetSiteUrl ?? null,
        foreignCurrency: input.foreignCurrency ?? null,
        foreignAmount: input.foreignAmount != null ? new Prisma.Decimal(input.foreignAmount) : null,
        feeForeign: feeForeign != null ? new Prisma.Decimal(feeForeign) : null,
        exchangeRateIrr: exchangeRateIrr != null ? new Prisma.Decimal(exchangeRateIrr) : null,
        amountIrr: new Prisma.Decimal(amountIrr),
        currency: "IRR",
        expiresAt,
      },
      include: {
        user: { select: { id: true, name: true, email: true, phone: true } },
        receipts: { omit: { imageData: true }, orderBy: { createdAt: "desc" } },
      },
    });
    await writeAuditLog(tx, {
      actor,
      action: "invoice.create",
      entityType: "custom_invoice",
      entityId: row.id,
      after: {
        code: row.code,
        title: row.title,
        amountIrr,
        ...(input.foreignCurrency ? {
          expectedToman, overrideReason: input.overrideReason ?? null,
          adjustmentToman: expectedToman === null ? null : input.amountToman - expectedToman,
        } : {}),
        userId: row.userId,
        foreignCurrency: row.foreignCurrency,
        foreignAmount: row.foreignAmount ? Number(row.foreignAmount) : null,
      },
    });
    return row;
  });

  return serializeCustomerInvoice(created, true);
}

export async function listAdminInvoices(query: AdminInvoicesQuery) {
  const where: Prisma.CustomInvoiceWhereInput = {};
  if (query.status) where.status = query.status;
  if (query.q) {
    where.OR = [
      { code: { contains: query.q, mode: "insensitive" } },
      { title: { contains: query.q, mode: "insensitive" } },
      { customerName: { contains: query.q, mode: "insensitive" } },
      { customerContact: { contains: query.q, mode: "insensitive" } },
      { targetSiteUrl: { contains: query.q, mode: "insensitive" } },
    ];
  }
  const skip = (query.page - 1) * query.pageSize;
  const [total, pendingReviewCount, paidCount, rows] = await Promise.all([
    prisma.customInvoice.count({ where }),
    prisma.customInvoice.count({ where: { status: "PENDING_REVIEW" } }),
    prisma.customInvoice.count({ where: { status: "PAID" } }),
    prisma.customInvoice.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip,
      take: query.pageSize,
      include: {
        user: { select: { id: true, name: true, email: true, phone: true } },
        receipts: { omit: { imageData: true }, orderBy: { createdAt: "desc" } },
      },
    }),
  ]);
  return {
    items: rows.map((row) => serializeCustomerInvoice(row, true)),
    counts: { pendingReview: pendingReviewCount, paidAwaitingFx: paidCount },
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
  };
}

export async function getAdminInvoice(id: string) {
  const row = await prisma.customInvoice.findUnique({
    where: { id },
    include: {
      user: { select: { id: true, name: true, email: true, phone: true } },
      receipts: { omit: { imageData: true }, orderBy: { createdAt: "desc" } },
    },
  });
  if (!row) throw new AppError(404, "NOT_FOUND", "Invoice not found");
  return serializeCustomerInvoice(row, true);
}

export async function listUserInvoices(userId: string) {
  // Same lazy expiry as the single-invoice view, so the list never offers an expired invoice.
  await prisma.customInvoice.updateMany({
    where: { userId, status: "PENDING", expiresAt: { lte: new Date() } },
    data: { status: "EXPIRED" },
  });
  const rows = await prisma.customInvoice.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 50,
    include: {
      user: { select: { id: true, name: true, email: true, phone: true } },
      receipts: { omit: { imageData: true }, orderBy: { createdAt: "desc" } },
    },
  });
  return rows.map((row) => serializeCustomerInvoice(row, false));
}

export async function getCustomerInvoice(code: string, auth: InvoiceAuth) {
  let invoice = await prisma.customInvoice.findUnique({
    where: { code },
    include: {
      user: { select: { id: true, name: true, email: true, phone: true } },
      receipts: { omit: { imageData: true }, orderBy: { createdAt: "desc" } },
    },
  });
  if (!invoice) throw new AppError(404, "NOT_FOUND", "Invoice not found");
  assertInvoiceAccess(invoice, auth);

  if (isExpired(invoice)) {
    await prisma.customInvoice.updateMany({
      where: { id: invoice.id, status: "PENDING" },
      data: { status: "EXPIRED" },
    });
    invoice = await prisma.customInvoice.findUniqueOrThrow({
      where: { id: invoice.id },
      include: {
        user: { select: { id: true, name: true, email: true, phone: true } },
        receipts: { omit: { imageData: true }, orderBy: { createdAt: "desc" } },
      },
    });
  }

  const paymentConfig = await getPaymentConfig();
  return {
    invoice: serializeCustomerInvoice(invoice, false),
    paymentConfig,
  };
}

export async function startInvoicePayment(
  code: string,
  auth: InvoiceAuth,
  input: PayInvoiceInput,
) {
  const existing = await prisma.customInvoice.findUnique({
    where: { code },
    include: { user: { select: { phone: true } } },
  });
  if (!existing) throw new AppError(404, "NOT_FOUND", "Invoice not found");
  assertInvoiceAccess(existing, { ...auth, token: auth.token ?? input.token });

  if (isExpired(existing)) {
    await prisma.customInvoice.updateMany({
      where: { id: existing.id, status: "PENDING" },
      data: { status: "EXPIRED" },
    });
    throw new AppError(409, "INVOICE_EXPIRED", "This invoice has expired");
  }
  if (existing.status !== "PENDING") {
    throw new AppError(409, "INVOICE_NOT_PAYABLE", "This invoice is no longer awaiting payment");
  }

  const amountIrr = Math.round(Number(existing.amountIrr));
  if (!Number.isSafeInteger(amountIrr) || amountIrr <= 0) {
    throw new AppError(400, "INVALID_PAYMENT_AMOUNT", "Invalid invoice amount");
  }

  if (input.method === "card_to_card") {
    const gw = await getGatewayConfig();
    if (!gw.cardEnabled || !/^\d{16}$/.test(gw.cardNumber) || !gw.cardHolder.trim()) {
      throw new AppError(409, "METHOD_UNAVAILABLE", "Card-to-card payment is unavailable");
    }
    await prisma.$transaction(async (tx) => {
      await lockInvoiceById(tx, existing.id);
      const latest = await tx.customInvoice.findUniqueOrThrow({ where: { id: existing.id } });
      if (isExpired(latest)) {
        await tx.customInvoice.update({
          where: { id: latest.id },
          data: { status: "EXPIRED" },
        });
        throw new AppError(409, "INVOICE_EXPIRED", "This invoice has expired");
      }
      if (latest.status !== "PENDING") {
        throw new AppError(409, "INVOICE_NOT_PAYABLE", "This invoice is no longer awaiting payment");
      }
      await tx.customInvoice.update({
        where: { id: latest.id },
        data: { paymentProvider: "CARD_TO_CARD" },
      });
    });
    return {
      method: "card_to_card" as const,
      card: { number: gw.cardNumber, holder: gw.cardHolder, bank: gw.cardBank },
    };
  }

  if (input.method === "digipay") {
    if (!isDigipayEnabled()) {
      throw new AppError(409, "METHOD_UNAVAILABLE", "DigiPay payment is unavailable");
    }
    let userPhone = existing.user?.phone ?? null;
    if (!userPhone && auth.userId) {
      const caller = await prisma.user.findUnique({
        where: { id: auth.userId },
        select: { phone: true },
      });
      userPhone = caller?.phone ?? null;
    }
    const cellNumber = normalizeIranCellNumber(input.cellNumber ?? userPhone);
    if (!cellNumber) {
      throw new AppError(
        400,
        "INVALID_CELL_NUMBER",
        "A valid Iranian mobile number (09xxxxxxxxx) is required",
      );
    }
    const ticket = await createDigipayTicket({
      orderId: existing.id,
      amountIrr,
      cellNumber,
      callbackUrl: digipayCallbackUrl(),
      items: [{ productCode: existing.code, brand: "Oosta FX", count: 1 }],
    });
    await prisma.$transaction(async (tx) => {
      await lockInvoiceById(tx, existing.id);
      const latest = await tx.customInvoice.findUniqueOrThrow({ where: { id: existing.id } });
      if (latest.status !== "PENDING") {
        throw new AppError(409, "INVOICE_NOT_PAYABLE", "This invoice is no longer awaiting payment");
      }
      await tx.customInvoice.update({
        where: { id: latest.id },
        data: {
          paymentProvider: "DIGIPAY",
          paymentAuthority: ticket.ticket,
          paymentMetadata: { amountIrr, customInvoice: true },
        },
      });
    });
    return { method: "digipay" as const, redirectUrl: ticket.redirectUrl };
  }

  if (input.method === "online" && !(await getPaymentConfig()).online) {
    throw new AppError(409, "METHOD_UNAVAILABLE", "Online payment is unavailable");
  }
  const provider =
    input.method === "paystar"
      ? await getPaystarCheckoutProvider()
      : await getPaymentProvider();
  const base = env.WEB_BASE_URL.replace(/\/$/, "");
  const created = await provider.createPayment({
    orderId: existing.id,
    amount: amountIrr,
    currency: "IRR",
    description: `${existing.code} - ${existing.title}`.slice(0, 200),
    callbackUrl: `${base}/fa/checkout/callback`,
  });

  await prisma.$transaction(async (tx) => {
    await lockInvoiceById(tx, existing.id);
    const latest = await tx.customInvoice.findUniqueOrThrow({ where: { id: existing.id } });
    if (latest.status !== "PENDING") {
      throw new AppError(409, "INVOICE_NOT_PAYABLE", "This invoice is no longer awaiting payment");
    }
    await tx.customInvoice.update({
      where: { id: latest.id },
      data: {
        paymentProvider: created.provider,
        paymentAuthority: created.authority,
        paymentMetadata: {
          ...(created.verificationContext ?? {}),
          amountIrr,
          customInvoice: true,
        },
      },
    });
  });

  return { method: input.method, redirectUrl: created.redirectUrl };
}

export async function uploadInvoiceReceipt(
  code: string,
  auth: InvoiceAuth,
  file: { buffer: Buffer; mimetype: string } | undefined,
  reference?: string,
) {
  if (!file) throw new AppError(400, "NO_FILE", "A receipt image is required");
  const mimeType = file.mimetype.toLowerCase();
  if (!ALLOWED_RECEIPT_TYPES.has(mimeType)) {
    throw new AppError(400, "BAD_FILE_TYPE", "Receipt must be an image (JPG/PNG/WebP) or PDF");
  }

  const found = await prisma.customInvoice.findUnique({ where: { code } });
  if (!found) throw new AppError(404, "NOT_FOUND", "Invoice not found");
  assertInvoiceAccess(found, auth);

  const saved = await prisma.$transaction(async (tx) => {
    await lockInvoiceById(tx, found.id);
    const invoice = await tx.customInvoice.findUniqueOrThrow({ where: { id: found.id } });
    if (isExpired(invoice)) {
      await tx.customInvoice.update({
        where: { id: invoice.id },
        data: { status: "EXPIRED" },
      });
      throw new AppError(409, "INVOICE_EXPIRED", "This invoice has expired");
    }
    if (!["PENDING", "PENDING_REVIEW"].includes(invoice.status)) {
      throw new AppError(409, "ALREADY_PAID", "This invoice cannot accept new receipts");
    }
    const count = await tx.customInvoiceReceipt.count({ where: { invoiceId: invoice.id } });
    if (count >= 5) {
      throw new AppError(429, "RECEIPT_LIMIT", "Receipt upload limit reached for this invoice");
    }
    const receipt = await tx.customInvoiceReceipt.create({
      data: {
        invoiceId: invoice.id,
        imageData: new Uint8Array(file.buffer),
        mimeType,
        reference: reference?.trim() || null,
        status: "PENDING",
      },
    });
    await tx.customInvoice.update({
      where: { id: invoice.id },
      data: { status: "PENDING_REVIEW", paymentProvider: "CARD_TO_CARD" },
    });
    return {
      ok: true,
      receiptId: receipt.id,
      status: "PENDING_REVIEW" as const,
      invoiceCode: invoice.code,
    };
  });

  void notifyAdmin(
    `🧾 رسید کارت‌به‌کارت برای فاکتور ${saved.invoiceCode} ثبت شد و در انتظار بررسی است.`,
  ).catch(() => {});

  return saved;
}

async function markInvoicePaid(invoiceId: string, refId: string | null) {
  const result = await prisma.$transaction(async (tx) => {
    await lockInvoiceById(tx, invoiceId);
    const current = await tx.customInvoice.findUniqueOrThrow({ where: { id: invoiceId } });
    if (current.status === "PAID" || current.status === "COMPLETED") {
      return { newlyPaid: false, latePaymentFlagged: false, invoice: current };
    }
    if (current.status === "CANCELLED" || current.status === "EXPIRED") {
      const metadata = (current.paymentMetadata as Prisma.JsonObject | null) ?? {};
      if (metadata.latePaymentReviewRequired === true) {
        return { newlyPaid: false, latePaymentFlagged: false, invoice: current };
      }
      const now = new Date();
      const nextRefId = refId ?? current.paymentRefId;
      const updated = await tx.customInvoice.update({
        where: { id: invoiceId },
        data: {
          paidAt: current.paidAt ?? now,
          paymentRefId: nextRefId,
          paymentMetadata: {
            ...metadata,
            latePaymentReviewRequired: true,
            latePaymentRefId: refId ?? null,
            latePaymentAt: now.toISOString(),
            latePaymentPreviousStatus: current.status,
          },
        },
      });
      await writeAuditLog(tx, {
        actor: SYSTEM_ACTOR,
        action: "invoice.late_payment",
        entityType: "custom_invoice",
        entityId: current.id,
        before: { status: current.status },
        after: {
          status: current.status,
          paymentRefId: nextRefId,
          latePaymentReviewRequired: true,
        },
      });
      return { newlyPaid: false, latePaymentFlagged: true, invoice: updated };
    }
    const updated = await tx.customInvoice.update({
      where: { id: invoiceId },
      data: {
        status: "PAID",
        paidAt: current.paidAt ?? new Date(),
        paymentRefId: refId ?? current.paymentRefId,
      },
    });
    return { newlyPaid: true, latePaymentFlagged: false, invoice: updated };
  });

  if (result.newlyPaid) {
    const toman = Math.round(Number(result.invoice.amountIrr) / 10).toLocaleString("fa-IR");
    void notifyAdmin(
      `✅ فاکتور ${result.invoice.code} (${result.invoice.title}) به مبلغ ${toman} تومان پرداخت شد و آماده انجام پرداخت ارزی است.`,
    ).catch(() => {});
  } else if (result.latePaymentFlagged) {
    const toman = Math.round(Number(result.invoice.amountIrr) / 10).toLocaleString("fa-IR");
    void notifyAdmin(
      `⚠️ پرداخت دیرهنگام برای فاکتور ${result.invoice.code} (${result.invoice.status}) به مبلغ ${toman} تومان در درگاه تایید شد و نیاز به بررسی دستی یا بازپرداخت دارد.`,
    ).catch(() => {});
  }
  return result.invoice;
}

export async function verifyInvoicePayment(authority: string, status: string) {
  const invoice = await prisma.customInvoice.findUnique({
    where: { paymentAuthority: authority },
  });
  if (!invoice) return null;

  if (invoice.status === "PAID" || invoice.status === "COMPLETED") {
    return { status: "paid" as const, invoiceCode: invoice.code, invoiceToken: invoice.accessToken };
  }
  const metadata = invoice.paymentMetadata as Prisma.JsonObject | null;
  if (
    (invoice.status === "CANCELLED" || invoice.status === "EXPIRED") &&
    (status !== "OK" || Boolean(invoice.paidAt) || metadata?.latePaymentReviewRequired === true)
  ) {
    return { status: "failed" as const, invoiceCode: invoice.code };
  }
  if (status !== "OK") {
    return { status: "failed" as const, invoiceCode: invoice.code };
  }

  const provider = getPaymentProviderForOrder(invoice.paymentProvider);
  const verification = await provider.verifyPayment({
    authority,
    amount: Number(invoice.amountIrr),
    currency: invoice.currency,
    verificationContext: invoice.paymentMetadata,
  });
  if (!verification.success) {
    return { status: "failed" as const, invoiceCode: invoice.code };
  }

  const saved = await markInvoicePaid(invoice.id, verification.refId);
  if (saved.status === "PAID" || saved.status === "COMPLETED") {
    return { status: "paid" as const, invoiceCode: saved.code, invoiceToken: saved.accessToken };
  }
  return { status: "failed" as const, invoiceCode: saved.code };
}

export async function handleInvoicePaystarCallback(input: {
  refNum: string;
  orderId: string;
  status: string;
  cardNumber: string;
  trackingCode: string;
  transactionId: string;
}) {
  const invoice = await prisma.customInvoice.findUnique({
    where: { paymentAuthority: input.refNum },
  });
  if (!invoice || invoice.paymentProvider !== "PAYSTAR") return null;
  if (input.orderId && input.orderId !== invoice.id) return null;

  if (invoice.status === "PAID" || invoice.status === "COMPLETED") {
    return { status: "paid" as const, invoiceCode: invoice.code, invoiceToken: invoice.accessToken };
  }

  const cardNumber = /^[0-9*]{6,19}$/.test(input.cardNumber) ? input.cardNumber : undefined;
  const trackingCode = /^[A-Za-z0-9_-]{1,64}$/.test(input.trackingCode)
    ? input.trackingCode
    : undefined;
  const transactionId = /^[A-Za-z0-9_-]{1,64}$/.test(input.transactionId)
    ? input.transactionId
    : undefined;

  await prisma.$transaction(async (tx) => {
    await lockInvoiceById(tx, invoice.id);
    const current = await tx.customInvoice.findUniqueOrThrow({ where: { id: invoice.id } });
    if (current.paidAt || current.status !== "PENDING") return;
    const metadata = (current.paymentMetadata as Prisma.JsonObject | null) ?? {};
    await tx.customInvoice.update({
      where: { id: invoice.id },
      data: {
        paymentMetadata: {
          ...metadata,
          paystarReturn: {
            status: input.status.slice(0, 8),
            ...(cardNumber ? { cardNumber } : {}),
            ...(trackingCode ? { trackingCode } : {}),
            ...(transactionId ? { transactionId } : {}),
            at: new Date().toISOString(),
          },
        },
      },
    });
  });

  return verifyInvoicePayment(input.refNum, input.status === "1" ? "OK" : "NOK");
}

export async function handleInvoiceDigipayCallback(input: {
  providerId: string;
  trackingCode: string;
  type: number;
  result: string;
}) {
  const invoice = await prisma.customInvoice.findUnique({
    where: { id: input.providerId },
  });
  if (!invoice || invoice.paymentProvider !== "DIGIPAY") {
    throw new AppError(404, "NOT_FOUND", "No DigiPay invoice found for this callback");
  }
  if (invoice.status === "PAID" || invoice.status === "COMPLETED") {
    return { status: "paid" as const, invoiceCode: invoice.code, invoiceToken: invoice.accessToken };
  }
  const metadata = invoice.paymentMetadata as Prisma.JsonObject | null;
  if (
    (invoice.status === "CANCELLED" || invoice.status === "EXPIRED") &&
    (Boolean(invoice.paidAt) || metadata?.latePaymentReviewRequired === true)
  ) {
    return { status: "failed" as const, invoiceCode: invoice.code, invoiceToken: invoice.accessToken };
  }
  if (
    !input.trackingCode ||
    !Number.isInteger(input.type) ||
    input.result.toUpperCase() === "FAILURE"
  ) {
    return { status: "failed" as const, invoiceCode: invoice.code, invoiceToken: invoice.accessToken };
  }

  const expectedAmountIrr = Math.round(Number(invoice.amountIrr));
  const verification = await verifyDigipayPurchase({
    trackingCode: input.trackingCode,
    providerId: invoice.id,
    type: input.type,
    expectedAmountIrr,
  });
  if (!verification.verified) {
    return { status: "failed" as const, invoiceCode: invoice.code, invoiceToken: invoice.accessToken };
  }

  const saved = await markInvoicePaid(invoice.id, verification.trackingCode);
  if (saved.status !== "PAID" && saved.status !== "COMPLETED") {
    return { status: "failed" as const, invoiceCode: saved.code, invoiceToken: saved.accessToken };
  }
  await deliverDigipayPurchase({
    trackingCode: verification.trackingCode,
    invoiceNumber: invoice.id,
    type: verification.type,
    products: [`${invoice.code}: ${invoice.title}`],
  }).catch(() => {});

  return { status: "paid" as const, invoiceCode: saved.code, invoiceToken: saved.accessToken };
}

export async function getInvoiceReceiptImage(invoiceId: string, receiptId: string) {
  const receipt = await prisma.customInvoiceReceipt.findFirst({
    where: { id: receiptId, invoiceId },
    select: { imageData: true, mimeType: true },
  });
  if (!receipt) throw new AppError(404, "NOT_FOUND", "Receipt not found");
  return { data: Buffer.from(receipt.imageData), mimeType: receipt.mimeType };
}

export async function approveInvoiceReceipt(
  invoiceId: string,
  receiptId: string,
  note?: string | null,
  actor?: AuditActor,
) {
  const updated = await prisma.$transaction(async (tx) => {
    await lockInvoiceById(tx, invoiceId);
    const invoice = await tx.customInvoice.findUnique({ where: { id: invoiceId } });
    if (!invoice) throw new AppError(404, "NOT_FOUND", "Invoice not found");
    const receipt = await tx.customInvoiceReceipt.findFirst({
      where: { id: receiptId, invoiceId },
    });
    if (!receipt) throw new AppError(404, "NOT_FOUND", "Receipt not found");
    if (receipt.status !== "PENDING") {
      throw new AppError(409, "ALREADY_REVIEWED", "This receipt has already been reviewed");
    }
    if (!["PENDING", "PENDING_REVIEW"].includes(invoice.status)) {
      throw new AppError(409, "INVOICE_CLOSED", "This invoice is already closed");
    }
    const now = new Date();
    await tx.customInvoiceReceipt.update({
      where: { id: receiptId },
      data: { status: "APPROVED", reviewerNote: note ?? null, reviewedAt: now },
    });
    const row = await tx.customInvoice.update({
      where: { id: invoiceId },
      data: {
        status: "PAID",
        paidAt: invoice.paidAt ?? now,
        paymentProvider: "CARD_TO_CARD",
        paymentRefId: receipt.reference ?? invoice.paymentRefId,
      },
      include: {
        user: { select: { id: true, name: true, email: true, phone: true } },
        receipts: { omit: { imageData: true }, orderBy: { createdAt: "desc" } },
      },
    });
    await writeAuditLog(tx, {
      actor,
      action: "invoice.receipt.approve",
      entityType: "custom_invoice",
      entityId: invoiceId,
      before: { status: invoice.status, receiptId, receiptStatus: receipt.status },
      after: {
        status: row.status,
        receiptId,
        receiptStatus: "APPROVED",
        paymentRefId: row.paymentRefId,
        reviewerNote: note ?? null,
      },
    });
    return row;
  });
  return serializeCustomerInvoice(updated, true);
}

export async function rejectInvoiceReceipt(
  invoiceId: string,
  receiptId: string,
  note?: string | null,
  actor?: AuditActor,
) {
  const updated = await prisma.$transaction(async (tx) => {
    await lockInvoiceById(tx, invoiceId);
    const invoice = await tx.customInvoice.findUnique({ where: { id: invoiceId } });
    if (!invoice) throw new AppError(404, "NOT_FOUND", "Invoice not found");
    const receipt = await tx.customInvoiceReceipt.findFirst({
      where: { id: receiptId, invoiceId },
    });
    if (!receipt) throw new AppError(404, "NOT_FOUND", "Receipt not found");
    if (receipt.status !== "PENDING") {
      throw new AppError(409, "ALREADY_REVIEWED", "This receipt has already been reviewed");
    }
    const now = new Date();
    await tx.customInvoiceReceipt.update({
      where: { id: receiptId },
      data: { status: "REJECTED", reviewerNote: note ?? null, reviewedAt: now },
    });
    const nextStatus = invoice.status === "PENDING_REVIEW" ? "PENDING" : invoice.status;
    const row = await tx.customInvoice.update({
      where: { id: invoiceId },
      data: { status: nextStatus },
      include: {
        user: { select: { id: true, name: true, email: true, phone: true } },
        receipts: { omit: { imageData: true }, orderBy: { createdAt: "desc" } },
      },
    });
    await writeAuditLog(tx, {
      actor,
      action: "invoice.receipt.reject",
      entityType: "custom_invoice",
      entityId: invoiceId,
      before: { status: invoice.status, receiptId, receiptStatus: receipt.status },
      after: {
        status: row.status,
        receiptId,
        receiptStatus: "REJECTED",
        reviewerNote: note ?? null,
      },
    });
    return row;
  });
  return serializeCustomerInvoice(updated, true);
}

export async function completeCustomInvoice(
  invoiceId: string,
  fulfillmentNote?: string | null,
  actor?: AuditActor,
) {
  const updated = await prisma.$transaction(async (tx) => {
    await lockInvoiceById(tx, invoiceId);
    const invoice = await tx.customInvoice.findUnique({ where: { id: invoiceId } });
    if (!invoice) throw new AppError(404, "NOT_FOUND", "Invoice not found");
    if (invoice.status !== "PAID") {
      throw new AppError(409, "INVOICE_NOT_PAID", "Only paid invoices can be marked completed");
    }
    const row = await tx.customInvoice.update({
      where: { id: invoiceId },
      data: {
        status: "COMPLETED",
        completedAt: new Date(),
        fulfillmentNote: fulfillmentNote ?? invoice.fulfillmentNote,
      },
      include: {
        user: { select: { id: true, name: true, email: true, phone: true } },
        receipts: { omit: { imageData: true }, orderBy: { createdAt: "desc" } },
      },
    });
    await writeAuditLog(tx, {
      actor,
      action: "invoice.complete",
      entityType: "custom_invoice",
      entityId: invoiceId,
      before: { status: invoice.status },
      after: { status: row.status, fulfillmentNote: row.fulfillmentNote },
    });
    return row;
  });
  return serializeCustomerInvoice(updated, true);
}

export async function cancelCustomInvoice(invoiceId: string, actor?: AuditActor) {
  const updated = await prisma.$transaction(async (tx) => {
    await lockInvoiceById(tx, invoiceId);
    const invoice = await tx.customInvoice.findUnique({ where: { id: invoiceId } });
    if (!invoice) throw new AppError(404, "NOT_FOUND", "Invoice not found");
    if (invoice.status !== "PENDING") {
      throw new AppError(409, "INVOICE_NOT_CANCELLABLE", "Only pending invoices can be cancelled");
    }
    const row = await tx.customInvoice.update({
      where: { id: invoiceId },
      data: { status: "CANCELLED" },
      include: {
        user: { select: { id: true, name: true, email: true, phone: true } },
        receipts: { omit: { imageData: true }, orderBy: { createdAt: "desc" } },
      },
    });
    await writeAuditLog(tx, {
      actor,
      action: "invoice.cancel",
      entityType: "custom_invoice",
      entityId: invoiceId,
      before: { status: invoice.status },
      after: { status: row.status },
    });
    return row;
  });
  return serializeCustomerInvoice(updated, true);
}
