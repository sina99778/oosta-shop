import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { env } from "../../config/env";
import { writeAuditLog, type AuditActor } from "../../lib/audit";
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
import {
  getResellerConfig,
  RESELLER_CONFIG_KEY,
  resolveResellerStatus,
  saveResellerConfig,
} from "./reseller.config";
import type {
  AdminUpdateResellerUserInput,
  CreateTopupInput,
  UpdateResellerConfigInput,
} from "./reseller.schemas";

const ALLOWED_RECEIPT_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "application/pdf",
]);

async function lockTopup(tx: Prisma.TransactionClient, id: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM wallet_topups WHERE id = ${id} FOR UPDATE`;
}

async function lockUser(tx: Prisma.TransactionClient, id: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM users WHERE id = ${id} FOR UPDATE`;
}

export async function getPublicProgram() {
  const config = await getResellerConfig();
  return { program: config };
}

export async function getMyResellerSummary(userId: string) {
  const [config, user, topups, transactions, paymentConfig] = await Promise.all([
    getResellerConfig(),
    prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        id: true,
        walletBalanceIrr: true,
        resellerEnabled: true,
        resellerDiscountOverride: true,
        resellerTotalTopupIrr: true,
      },
    }),
    prisma.walletTopup.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 25,
      omit: { receiptImageData: true, paymentMetadata: true },
    }),
    prisma.walletTransaction.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 40,
    }),
    getPaymentConfig(),
  ]);

  const status = resolveResellerStatus(config, user);
  const walletBalanceIrr = Math.max(0, Math.round(Number(user.walletBalanceIrr)));

  return {
    program: config,
    walletBalanceIrr,
    walletBalanceToman: Math.floor(walletBalanceIrr / 10),
    reseller: status,
    topups: topups.map((t) => ({
      id: t.id,
      amountIrr: Number(t.amountIrr),
      amountToman: Math.round(Number(t.amountIrr) / 10),
      status: t.status,
      paymentProvider: t.paymentProvider,
      paymentRefId: t.paymentRefId,
      receiptReference: t.receiptReference,
      reviewerNote: t.reviewerNote,
      paidAt: t.paidAt,
      createdAt: t.createdAt,
    })),
    transactions: transactions.map((tx) => ({
      id: tx.id,
      type: tx.type,
      amountIrr: Number(tx.amountIrr),
      amountToman: Math.round(Number(tx.amountIrr) / 10),
      balanceAfterIrr: Number(tx.balanceAfterIrr),
      balanceAfterToman: Math.floor(Number(tx.balanceAfterIrr) / 10),
      orderId: tx.orderId,
      topupId: tx.topupId,
      note: tx.note,
      createdAt: tx.createdAt,
    })),
    paymentConfig,
  };
}

export async function startWalletTopup(userId: string, input: CreateTopupInput) {
  const config = await getResellerConfig();
  if (!config.enabled) {
    throw new AppError(409, "RESELLER_DISABLED", "Wallet top-ups are currently disabled");
  }
  if (input.amountToman < config.minTopupToman) {
    throw new AppError(
      400,
      "MIN_TOPUP_REQUIRED",
      `Minimum top-up amount is ${config.minTopupToman.toLocaleString("en-US")} Toman`,
    );
  }
  const amountIrr = Math.round(input.amountToman * 10);
  if (!Number.isSafeInteger(amountIrr) || amountIrr <= 0) {
    throw new AppError(400, "INVALID_PAYMENT_AMOUNT", "Invalid top-up amount");
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, phone: true, suspendedAt: true },
  });
  if (!user || user.role !== "USER" || user.suspendedAt) {
    throw new AppError(403, "FORBIDDEN", "Customer account required");
  }

  if (input.method === "card_to_card") {
    const gw = await getGatewayConfig();
    if (!gw.cardEnabled || !/^\d{16}$/.test(gw.cardNumber) || !gw.cardHolder.trim()) {
      throw new AppError(409, "METHOD_UNAVAILABLE", "Card-to-card payment is unavailable");
    }
    const topup = await prisma.walletTopup.create({
      data: {
        userId,
        amountIrr: new Prisma.Decimal(amountIrr),
        status: "PENDING",
        paymentProvider: "CARD_TO_CARD",
      },
    });
    return {
      topupId: topup.id,
      method: "card_to_card" as const,
      card: { number: gw.cardNumber, holder: gw.cardHolder, bank: gw.cardBank },
    };
  }

  if (input.method === "digipay") {
    if (!isDigipayEnabled()) {
      throw new AppError(409, "METHOD_UNAVAILABLE", "DigiPay payment is unavailable");
    }
    const cellNumber = normalizeIranCellNumber(input.cellNumber ?? user.phone);
    if (!cellNumber) {
      throw new AppError(
        400,
        "INVALID_CELL_NUMBER",
        "A valid Iranian mobile number (09xxxxxxxxx) is required",
      );
    }
    const topup = await prisma.walletTopup.create({
      data: {
        userId,
        amountIrr: new Prisma.Decimal(amountIrr),
        status: "PENDING",
        paymentProvider: "DIGIPAY",
      },
    });
    try {
      const ticket = await createDigipayTicket({
        orderId: topup.id,
        amountIrr,
        cellNumber,
        callbackUrl: digipayCallbackUrl(),
        items: [{ productCode: "WALLET_TOPUP", brand: "Oosta Wallet", count: 1 }],
      });
      await prisma.walletTopup.update({
        where: { id: topup.id },
        data: {
          paymentAuthority: ticket.ticket,
          paymentMetadata: { amountIrr, walletTopup: true },
        },
      });
      return { topupId: topup.id, method: "digipay" as const, redirectUrl: ticket.redirectUrl };
    } catch (error) {
      await prisma.walletTopup
        .updateMany({ where: { id: topup.id, status: "PENDING" }, data: { status: "CANCELLED" } })
        .catch(() => {});
      throw error;
    }
  }

  if (input.method === "online" && !(await getPaymentConfig()).online) {
    throw new AppError(409, "METHOD_UNAVAILABLE", "Online payment is unavailable");
  }
  const provider =
    input.method === "paystar"
      ? await getPaystarCheckoutProvider()
      : await getPaymentProvider();

  const topup = await prisma.walletTopup.create({
    data: {
      userId,
      amountIrr: new Prisma.Decimal(amountIrr),
      status: "PENDING",
      paymentProvider: provider.name,
    },
  });

  const base = env.WEB_BASE_URL.replace(/\/$/, "");
  try {
    const created = await provider.createPayment({
      orderId: topup.id,
      amount: amountIrr,
      currency: "IRR",
      description: `Oosta wallet top-up (${input.amountToman} Toman)`.slice(0, 200),
      callbackUrl: `${base}/fa/checkout/callback`,
    });
    await prisma.walletTopup.update({
      where: { id: topup.id },
      data: {
        paymentProvider: created.provider,
        paymentAuthority: created.authority,
        paymentMetadata: {
          ...(created.verificationContext ?? {}),
          amountIrr,
          walletTopup: true,
        },
      },
    });
    return { topupId: topup.id, method: input.method, redirectUrl: created.redirectUrl };
  } catch (error) {
    await prisma.walletTopup
      .updateMany({ where: { id: topup.id, status: "PENDING" }, data: { status: "CANCELLED" } })
      .catch(() => {});
    throw error;
  }
}

export async function uploadTopupReceipt(
  userId: string,
  topupId: string,
  file: { buffer: Buffer; mimetype: string } | undefined,
  reference?: string,
) {
  if (!file) throw new AppError(400, "NO_FILE", "A receipt image is required");
  const mimeType = file.mimetype.toLowerCase();
  if (!ALLOWED_RECEIPT_TYPES.has(mimeType)) {
    throw new AppError(400, "BAD_FILE_TYPE", "Receipt must be an image (JPG/PNG/WebP) or PDF");
  }

  const saved = await prisma.$transaction(async (tx) => {
    await lockTopup(tx, topupId);
    const topup = await tx.walletTopup.findFirst({ where: { id: topupId, userId } });
    if (!topup) throw new AppError(404, "NOT_FOUND", "Top-up request not found");
    // A receipt belongs to a card transfer only. Accepting one for an online session would
    // rewrite its provider, so the gateway callback could no longer verify the real payment.
    if (topup.paymentProvider !== "CARD_TO_CARD") {
      throw new AppError(409, "TOPUP_NOT_CARD", "This top-up is not a card-to-card transfer");
    }
    if (!["PENDING", "REJECTED"].includes(topup.status)) {
      throw new AppError(409, "ALREADY_PAID", "This top-up request can no longer accept receipts");
    }
    await tx.walletTopup.update({
      where: { id: topup.id },
      data: {
        status: "PENDING_REVIEW",
        receiptImageData: new Uint8Array(file.buffer),
        receiptMimeType: mimeType,
        receiptReference: reference?.trim() || null,
        reviewerNote: null,
        reviewedAt: null,
      },
    });
    return { ok: true, topupId: topup.id, status: "PENDING_REVIEW" as const };
  });

  void notifyAdmin(
    `💳 رسید کارت‌به‌کارت برای شارژ کیف پول همکار (#${saved.topupId.slice(-8)}) ثبت شد.`,
  ).catch(() => {});

  return saved;
}

export async function creditVerifiedTopup(
  topupId: string,
  refId: string | null,
  reviewerNote?: string | null,
  options: { requireReceiptReview?: boolean; actor?: AuditActor } = {},
) {
  const result = await prisma.$transaction(async (tx) => {
    await lockTopup(tx, topupId);
    const topup = await tx.walletTopup.findUnique({
      where: { id: topupId },
      omit: { receiptImageData: true },
    });
    if (!topup) throw new AppError(404, "NOT_FOUND", "Top-up not found");
    if (topup.status === "PAID") {
      return { newlyCredited: false, topup };
    }
    // Manual approval credits money no gateway confirmed, so it is limited to a card
    // transfer whose receipt is waiting for review.
    if (
      options.requireReceiptReview &&
      (topup.status !== "PENDING_REVIEW" ||
        topup.paymentProvider !== "CARD_TO_CARD" ||
        !topup.receiptMimeType)
    ) {
      throw new AppError(
        409,
        "TOPUP_NOT_REVIEWABLE",
        "Only a card-to-card top-up with a receipt under review can be approved",
      );
    }
    if (!["PENDING", "PENDING_REVIEW"].includes(topup.status)) {
      throw new AppError(409, "TOPUP_CLOSED", "Top-up is closed");
    }

    await lockUser(tx, topup.userId);
    const user = await tx.user.findUniqueOrThrow({ where: { id: topup.userId } });
    const config = await getResellerConfig(tx);
    const newBalance = user.walletBalanceIrr.add(topup.amountIrr);
    const newTotalTopup = user.resellerTotalTopupIrr.add(topup.amountIrr);
    const resolvedAfter = resolveResellerStatus(config, {
      resellerEnabled: true,
      resellerDiscountOverride: user.resellerDiscountOverride,
      resellerTotalTopupIrr: newTotalTopup,
    });
    const now = new Date();

    await tx.user.update({
      where: { id: user.id },
      data: {
        walletBalanceIrr: newBalance,
        resellerTotalTopupIrr: newTotalTopup,
        resellerEnabled: user.resellerEnabled || resolvedAfter.discountPercent > 0,
      },
    });

    const updated = await tx.walletTopup.update({
      where: { id: topup.id },
      data: {
        status: "PAID",
        paidAt: now,
        paymentRefId: refId ?? topup.paymentRefId,
        ...(reviewerNote !== undefined ? { reviewerNote, reviewedAt: now } : {}),
      },
    });

    await tx.walletTransaction.create({
      data: {
        userId: user.id,
        type: "TOPUP",
        amountIrr: topup.amountIrr,
        balanceAfterIrr: newBalance,
        topupId: topup.id,
        actorId: options.actor?.actorId ?? null,
        note: refId ? `شارژ کیف پول (${refId})` : "شارژ کیف پول",
      },
    });

    if (options.requireReceiptReview) {
      await writeAuditLog(tx, {
        actor: options.actor,
        action: "topup.approve",
        entityType: "wallet_topup",
        entityId: topup.id,
        before: {
          status: topup.status,
          walletBalanceIrr: Number(user.walletBalanceIrr),
          resellerEnabled: user.resellerEnabled,
        },
        after: {
          status: updated.status,
          amountIrr: Number(topup.amountIrr),
          walletBalanceIrr: Number(newBalance),
          resellerEnabled: user.resellerEnabled || resolvedAfter.discountPercent > 0,
          reviewerNote: reviewerNote ?? null,
        },
      });
    }

    return { newlyCredited: true, topup: updated, newBalance, discount: resolvedAfter.discountPercent };
  });

  if (result.newlyCredited) {
    const toman = Math.round(Number(result.topup.amountIrr) / 10).toLocaleString("fa-IR");
    void notifyAdmin(
      `✅ شارژ کیف پول #${result.topup.id.slice(-8)} به مبلغ ${toman} تومان تایید شد (تخفیف فعال همکار: ${result.discount}٪).`,
    ).catch(() => {});
  }
  return result.topup;
}

export async function verifyTopupPayment(authority: string, status: string) {
  const topup = await prisma.walletTopup.findUnique({
    where: { paymentAuthority: authority },
  });
  if (!topup) return null;

  if (topup.status === "PAID") {
    return { status: "paid" as const, topupId: topup.id };
  }
  if (topup.status === "CANCELLED" || topup.status === "REJECTED") {
    return { status: "failed" as const, topupId: topup.id };
  }
  if (status !== "OK") {
    return { status: "failed" as const, topupId: topup.id };
  }

  const provider = getPaymentProviderForOrder(topup.paymentProvider);
  const verification = await provider.verifyPayment({
    authority,
    amount: Number(topup.amountIrr),
    currency: "IRR",
    verificationContext: topup.paymentMetadata,
  });
  if (!verification.success) {
    return { status: "failed" as const, topupId: topup.id };
  }

  await creditVerifiedTopup(topup.id, verification.refId);
  return { status: "paid" as const, topupId: topup.id };
}

export async function handleTopupPaystarCallback(input: {
  refNum: string;
  orderId: string;
  status: string;
  cardNumber: string;
  trackingCode: string;
  transactionId: string;
}) {
  const topup = await prisma.walletTopup.findUnique({
    where: { paymentAuthority: input.refNum },
  });
  if (!topup || topup.paymentProvider !== "PAYSTAR") return null;
  if (input.orderId && input.orderId !== topup.id) return null;

  if (topup.status === "PAID") {
    return { status: "paid" as const, topupId: topup.id };
  }

  const cardNumber = /^[0-9*]{6,19}$/.test(input.cardNumber) ? input.cardNumber : undefined;
  const trackingCode = /^[A-Za-z0-9_-]{1,64}$/.test(input.trackingCode)
    ? input.trackingCode
    : undefined;
  const transactionId = /^[A-Za-z0-9_-]{1,64}$/.test(input.transactionId)
    ? input.transactionId
    : undefined;

  await prisma.$transaction(async (tx) => {
    await lockTopup(tx, topup.id);
    const current = await tx.walletTopup.findUniqueOrThrow({ where: { id: topup.id } });
    if (current.paidAt || current.status !== "PENDING") return;
    const metadata = (current.paymentMetadata as Prisma.JsonObject | null) ?? {};
    await tx.walletTopup.update({
      where: { id: topup.id },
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

  return verifyTopupPayment(input.refNum, input.status === "1" ? "OK" : "NOK");
}

export async function handleTopupDigipayCallback(input: {
  providerId: string;
  trackingCode: string;
  type: number;
  result: string;
}) {
  const topup = await prisma.walletTopup.findUnique({
    where: { id: input.providerId },
  });
  if (!topup || topup.paymentProvider !== "DIGIPAY") {
    throw new AppError(404, "NOT_FOUND", "No DigiPay topup found for this callback");
  }
  if (topup.status === "PAID") {
    return { status: "paid" as const, topupId: topup.id };
  }
  if (topup.status === "CANCELLED" || topup.status === "REJECTED") {
    return { status: "failed" as const, topupId: topup.id };
  }
  if (
    !input.trackingCode ||
    !Number.isInteger(input.type) ||
    input.result.toUpperCase() === "FAILURE"
  ) {
    return { status: "failed" as const, topupId: topup.id };
  }

  const verification = await verifyDigipayPurchase({
    trackingCode: input.trackingCode,
    providerId: topup.id,
    type: input.type,
    expectedAmountIrr: Math.round(Number(topup.amountIrr)),
  });
  if (!verification.verified) {
    return { status: "failed" as const, topupId: topup.id };
  }

  await creditVerifiedTopup(topup.id, verification.trackingCode);
  await deliverDigipayPurchase({
    trackingCode: verification.trackingCode,
    invoiceNumber: topup.id,
    type: verification.type,
    products: ["Oosta Reseller Wallet Top-Up"],
  }).catch(() => {});

  return { status: "paid" as const, topupId: topup.id };
}

export async function listAdminResellers() {
  const [config, users, pendingTopups] = await Promise.all([
    getResellerConfig(),
    prisma.user.findMany({
      where: {
        role: "USER",
        OR: [
          { resellerEnabled: true },
          { resellerDiscountOverride: { not: null } },
          { walletBalanceIrr: { gt: 0 } },
          { resellerTotalTopupIrr: { gt: 0 } },
        ],
      },
      orderBy: [{ resellerTotalTopupIrr: "desc" }, { createdAt: "desc" }],
      take: 100,
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        walletBalanceIrr: true,
        resellerEnabled: true,
        resellerDiscountOverride: true,
        resellerTotalTopupIrr: true,
        createdAt: true,
      },
    }),
    prisma.walletTopup.findMany({
      where: { status: "PENDING_REVIEW" },
      orderBy: { createdAt: "asc" },
      take: 50,
      omit: { receiptImageData: true, paymentMetadata: true },
      include: {
        user: { select: { id: true, name: true, email: true, phone: true } },
      },
    }),
  ]);

  return {
    config,
    pendingTopups: pendingTopups.map((t) => ({
      id: t.id,
      amountIrr: Number(t.amountIrr),
      amountToman: Math.round(Number(t.amountIrr) / 10),
      status: t.status,
      receiptMimeType: t.receiptMimeType,
      receiptReference: t.receiptReference,
      createdAt: t.createdAt,
      user: t.user,
    })),
    users: users.map((u) => {
      const status = resolveResellerStatus(config, u);
      return {
        id: u.id,
        name: u.name,
        email: u.email,
        phone: u.phone,
        walletBalanceIrr: Number(u.walletBalanceIrr),
        walletBalanceToman: Math.floor(Number(u.walletBalanceIrr) / 10),
        resellerEnabled: u.resellerEnabled,
        resellerDiscountOverride: u.resellerDiscountOverride,
        totalTopupToman: status.totalTopupToman,
        effectiveDiscountPercent: status.discountPercent,
        tier: status.tier,
        createdAt: u.createdAt,
      };
    }),
  };
}

export async function updateResellerConfig(
  patch: UpdateResellerConfigInput,
  actor?: AuditActor,
) {
  return prisma.$transaction(async (tx) => {
    const before = await getResellerConfig(tx);
    const after = await saveResellerConfig(
      {
        enabled: patch.enabled ?? before.enabled,
        minTopupToman: patch.minTopupToman ?? before.minTopupToman,
        maxDiscountPercent: patch.maxDiscountPercent ?? before.maxDiscountPercent,
        tiers: patch.tiers ?? before.tiers,
      },
      tx,
    );
    await writeAuditLog(tx, {
      actor,
      action: "reseller.config.update",
      entityType: "reseller_config",
      entityId: RESELLER_CONFIG_KEY,
      before,
      after,
    });
    return after;
  });
}

export async function adminUpdateResellerUser(
  userId: string,
  patch: AdminUpdateResellerUserInput,
  actor?: AuditActor,
) {
  return prisma.$transaction(async (tx) => {
    await lockUser(tx, userId);
    const user = await tx.user.findUnique({ where: { id: userId } });
    if (!user || user.role !== "USER") {
      throw new AppError(404, "NOT_FOUND", "Customer user not found");
    }
    const adjustIrr = patch.walletAdjustToman
      ? new Prisma.Decimal(Math.round(patch.walletAdjustToman * 10))
      : new Prisma.Decimal(0);
    const nextBalance = user.walletBalanceIrr.add(adjustIrr);
    if (nextBalance.lt(0)) {
      throw new AppError(409, "INSUFFICIENT_WALLET", "Wallet balance cannot become negative");
    }

    const updated = await tx.user.update({
      where: { id: userId },
      data: {
        ...(patch.resellerEnabled !== undefined ? { resellerEnabled: patch.resellerEnabled } : {}),
        ...(patch.resellerDiscountOverride !== undefined
          ? { resellerDiscountOverride: patch.resellerDiscountOverride }
          : {}),
        ...(!adjustIrr.eq(0) ? { walletBalanceIrr: nextBalance } : {}),
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        walletBalanceIrr: true,
        resellerEnabled: true,
        resellerDiscountOverride: true,
        resellerTotalTopupIrr: true,
      },
    });

    if (!adjustIrr.eq(0)) {
      await tx.walletTransaction.create({
        data: {
          userId,
          type: adjustIrr.gt(0) ? "ADMIN_CREDIT" : "ADMIN_DEBIT",
          amountIrr: adjustIrr,
          balanceAfterIrr: nextBalance,
          actorId: actor?.actorId ?? null,
          note: patch.note ?? (adjustIrr.gt(0) ? "افزایش موجودی توسط مدیریت" : "کسر موجودی توسط مدیریت"),
        },
      });
    }

    await writeAuditLog(tx, {
      actor,
      action: !adjustIrr.eq(0) ? "wallet.adjust" : "reseller.user.update",
      entityType: "user",
      entityId: userId,
      before: {
        walletBalanceIrr: Number(user.walletBalanceIrr),
        resellerEnabled: user.resellerEnabled,
        resellerDiscountOverride: user.resellerDiscountOverride,
      },
      after: {
        walletBalanceIrr: Number(updated.walletBalanceIrr),
        resellerEnabled: updated.resellerEnabled,
        resellerDiscountOverride: updated.resellerDiscountOverride,
        adjustIrr: Number(adjustIrr),
        note: patch.note ?? null,
      },
    });

    const config = await getResellerConfig(tx);
    const status = resolveResellerStatus(config, updated);
    return {
      id: updated.id,
      name: updated.name,
      email: updated.email,
      phone: updated.phone,
      walletBalanceIrr: Number(updated.walletBalanceIrr),
      walletBalanceToman: Math.floor(Number(updated.walletBalanceIrr) / 10),
      resellerEnabled: updated.resellerEnabled,
      resellerDiscountOverride: updated.resellerDiscountOverride,
      totalTopupToman: status.totalTopupToman,
      effectiveDiscountPercent: status.discountPercent,
      tier: status.tier,
    };
  });
}

export async function getTopupReceiptImage(topupId: string) {
  const topup = await prisma.walletTopup.findUnique({
    where: { id: topupId },
    select: { receiptImageData: true, receiptMimeType: true },
  });
  if (!topup || !topup.receiptImageData || !topup.receiptMimeType) {
    throw new AppError(404, "NOT_FOUND", "Receipt image not found");
  }
  return { data: Buffer.from(topup.receiptImageData), mimeType: topup.receiptMimeType };
}

export async function approveTopupReceipt(
  topupId: string,
  note?: string | null,
  actor?: AuditActor,
) {
  const topup = await creditVerifiedTopup(topupId, null, note ?? null, {
    requireReceiptReview: true,
    actor,
  });
  return {
    id: topup.id,
    status: topup.status,
    paidAt: topup.paidAt,
    reviewerNote: topup.reviewerNote,
  };
}

export async function rejectTopupReceipt(
  topupId: string,
  note?: string | null,
  actor?: AuditActor,
) {
  return prisma.$transaction(async (tx) => {
    await lockTopup(tx, topupId);
    const topup = await tx.walletTopup.findUnique({
      where: { id: topupId },
      omit: { receiptImageData: true },
    });
    if (!topup) throw new AppError(404, "NOT_FOUND", "Top-up not found");
    if (topup.status !== "PENDING_REVIEW") {
      throw new AppError(409, "ALREADY_REVIEWED", "This receipt is no longer awaiting review");
    }
    const updated = await tx.walletTopup.update({
      where: { id: topup.id },
      data: { status: "REJECTED", reviewerNote: note ?? null, reviewedAt: new Date() },
      select: { id: true, status: true, reviewerNote: true, reviewedAt: true },
    });
    await writeAuditLog(tx, {
      actor,
      action: "topup.reject",
      entityType: "wallet_topup",
      entityId: topup.id,
      before: { status: topup.status },
      after: { status: updated.status, reviewerNote: note ?? null },
    });
    return updated;
  });
}
