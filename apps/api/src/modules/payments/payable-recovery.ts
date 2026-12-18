import type { Prisma } from "@prisma/client";
import { notifyAdmin } from "../../bot";
import { prisma } from "../../lib/prisma";
import { verifyInvoicePayment } from "../invoices/invoices.service";
import { verifyTopupPayment } from "../reseller/reseller.service";
import { inquireOnlinePayment } from "./provider";

let sweeping = false;
const MIN_AGE_MS = 2 * 60_000;
const REVIEW_DELAY_MS = 24 * 60 * 60_000;

type PendingInvoiceRow = {
  id: string;
  code: string;
  paymentProvider: "ZARINPAL" | "PAYSTAR";
  paymentAuthority: string;
  paymentMetadata: Prisma.JsonValue;
  expiresAt: Date | null;
  updatedAt: Date;
};

type PendingTopupRow = {
  id: string;
  paymentProvider: "ZARINPAL" | "PAYSTAR";
  paymentAuthority: string;
  paymentMetadata: Prisma.JsonValue;
  updatedAt: Date;
};

async function markInvoiceTerminal(invoice: PendingInvoiceRow, now: Date) {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM custom_invoices WHERE id = ${invoice.id} FOR UPDATE`;
    const current = await tx.customInvoice.findUnique({ where: { id: invoice.id } });
    if (
      !current ||
      current.paidAt ||
      !["PENDING", "EXPIRED"].includes(current.status) ||
      current.paymentAuthority !== invoice.paymentAuthority
    ) {
      return;
    }
    const metadata = (current.paymentMetadata as Prisma.JsonObject | null) ?? {};
    const shouldExpire =
      current.status === "PENDING" && current.expiresAt && current.expiresAt <= now;
    await tx.customInvoice.update({
      where: { id: invoice.id },
      data: {
        ...(shouldExpire ? { status: "EXPIRED" } : {}),
        paymentMetadata: { ...metadata, reconcileTerminal: true },
      },
    });
  });
}

async function flagInvoiceReview(invoice: PendingInvoiceRow, invalidAuthority: boolean) {
  const flagged = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM custom_invoices WHERE id = ${invoice.id} FOR UPDATE`;
    const current = await tx.customInvoice.findUnique({ where: { id: invoice.id } });
    const metadata = (current?.paymentMetadata as Prisma.JsonObject | null) ?? {};
    if (
      !current ||
      current.paidAt ||
      !["PENDING", "EXPIRED"].includes(current.status) ||
      current.paymentAuthority !== invoice.paymentAuthority ||
      metadata.paymentReviewRequired === true ||
      metadata.latePaymentReviewRequired === true
    ) {
      return false;
    }
    await tx.customInvoice.update({
      where: { id: invoice.id },
      data: { paymentMetadata: { ...metadata, paymentReviewRequired: true } },
    });
    return true;
  });
  if (flagged) {
    await notifyAdmin(
      `⚠️ پرداخت فاکتور ${invoice.code} نیاز به بررسی دستی دارد. ` +
        (invalidAuthority ? "درگاه شناسهٔ پرداخت را نامعتبر گزارش کرد." : "پاسخ قطعی درگاه ثبت نشد."),
    ).catch(() => {});
  }
}

async function markTopupTerminal(topup: PendingTopupRow) {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM wallet_topups WHERE id = ${topup.id} FOR UPDATE`;
    const current = await tx.walletTopup.findUnique({
      where: { id: topup.id },
      omit: { receiptImageData: true },
    });
    if (
      !current ||
      current.paidAt ||
      current.status !== "PENDING" ||
      current.paymentAuthority !== topup.paymentAuthority
    ) {
      return;
    }
    const metadata = (current.paymentMetadata as Prisma.JsonObject | null) ?? {};
    await tx.walletTopup.update({
      where: { id: topup.id },
      data: {
        status: "CANCELLED",
        paymentMetadata: { ...metadata, reconcileTerminal: true },
      },
    });
  });
}

async function flagTopupReview(topup: PendingTopupRow, invalidAuthority: boolean) {
  const flagged = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM wallet_topups WHERE id = ${topup.id} FOR UPDATE`;
    const current = await tx.walletTopup.findUnique({
      where: { id: topup.id },
      omit: { receiptImageData: true },
    });
    const metadata = (current?.paymentMetadata as Prisma.JsonObject | null) ?? {};
    if (
      !current ||
      current.paidAt ||
      current.status !== "PENDING" ||
      current.paymentAuthority !== topup.paymentAuthority ||
      metadata.paymentReviewRequired === true
    ) {
      return false;
    }
    await tx.walletTopup.update({
      where: { id: topup.id },
      data: { paymentMetadata: { ...metadata, paymentReviewRequired: true } },
    });
    return true;
  });
  if (flagged) {
    await notifyAdmin(
      `⚠️ پرداخت شارژ کیف پول #${topup.id.slice(-8)} نیاز به بررسی دستی دارد. ` +
        (invalidAuthority ? "درگاه شناسهٔ پرداخت را نامعتبر گزارش کرد." : "پاسخ قطعی درگاه ثبت نشد."),
    ).catch(() => {});
  }
}

export async function reconcileOnlinePayables(now = new Date()) {
  if (sweeping) return;
  sweeping = true;
  const cutoff = new Date(now.getTime() - MIN_AGE_MS);
  try {
    const [invoices, topups] = await Promise.all([
      prisma.$queryRaw<PendingInvoiceRow[]>`
        SELECT id, code, "paymentProvider", "paymentAuthority", "paymentMetadata", "expiresAt", "updatedAt"
        FROM custom_invoices
        WHERE status IN ('PENDING', 'EXPIRED')
          AND "paidAt" IS NULL
          AND "paymentAuthority" IS NOT NULL
          AND "paymentProvider" IN ('ZARINPAL', 'PAYSTAR')
          AND "updatedAt" <= ${cutoff}
          AND "paymentMetadata"->>'paymentReviewRequired' IS DISTINCT FROM 'true'
          AND "paymentMetadata"->>'latePaymentReviewRequired' IS DISTINCT FROM 'true'
          AND "paymentMetadata"->>'reconcileTerminal' IS DISTINCT FROM 'true'
        ORDER BY "updatedAt" ASC
        LIMIT 25`,
      prisma.$queryRaw<PendingTopupRow[]>`
        SELECT id, "paymentProvider", "paymentAuthority", "paymentMetadata", "updatedAt"
        FROM wallet_topups
        WHERE status = 'PENDING'
          AND "paidAt" IS NULL
          AND "paymentAuthority" IS NOT NULL
          AND "paymentProvider" IN ('ZARINPAL', 'PAYSTAR')
          AND "updatedAt" <= ${cutoff}
          AND "paymentMetadata"->>'paymentReviewRequired' IS DISTINCT FROM 'true'
          AND "paymentMetadata"->>'reconcileTerminal' IS DISTINCT FROM 'true'
        ORDER BY "updatedAt" ASC
        LIMIT 25`,
    ]);

    await Promise.all(
      invoices.map(async (invoice) => {
        const reviewDue = now.getTime() - invoice.updatedAt.getTime() >= REVIEW_DELAY_MS;
        try {
          const state = await inquireOnlinePayment(
            invoice.paymentProvider,
            invoice.paymentAuthority,
            invoice.paymentMetadata,
          ).catch(() => null);
          if (state === "PAID" || state === "VERIFIED") {
            const result = await verifyInvoicePayment(invoice.paymentAuthority, "OK");
            if (reviewDue && (!result || result.status === "failed")) {
              await flagInvoiceReview(invoice, false);
            }
          } else if (state === "FAILED" || state === "REVERSED" || state === "INVALID_AUTHORITY") {
            await markInvoiceTerminal(invoice, now);
          } else if (reviewDue) {
            await flagInvoiceReview(invoice, false);
          }
        } catch {
          if (reviewDue) {
            await flagInvoiceReview(invoice, false).catch(() =>
              console.warn("[payables] invoice review flag failed", invoice.id),
            );
          } else {
            console.warn("[payables] invoice reconciliation will retry", invoice.id);
          }
        }
      }),
    );

    await Promise.all(
      topups.map(async (topup) => {
        const reviewDue = now.getTime() - topup.updatedAt.getTime() >= REVIEW_DELAY_MS;
        try {
          const state = await inquireOnlinePayment(
            topup.paymentProvider,
            topup.paymentAuthority,
            topup.paymentMetadata,
          ).catch(() => null);
          if (state === "PAID" || state === "VERIFIED") {
            const result = await verifyTopupPayment(topup.paymentAuthority, "OK");
            if (reviewDue && (!result || result.status === "failed")) {
              await flagTopupReview(topup, false);
            }
          } else if (state === "FAILED" || state === "REVERSED") {
            await markTopupTerminal(topup);
          } else if (reviewDue) {
            await flagTopupReview(topup, state === "INVALID_AUTHORITY");
          }
        } catch {
          if (reviewDue) {
            await flagTopupReview(topup, false).catch(() =>
              console.warn("[payables] topup review flag failed", topup.id),
            );
          } else {
            console.warn("[payables] topup reconciliation will retry", topup.id);
          }
        }
      }),
    );
  } finally {
    sweeping = false;
  }
}
