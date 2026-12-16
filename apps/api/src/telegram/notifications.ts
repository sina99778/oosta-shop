// Admin alerts used by the rest of the API. Every send goes through the retrying
// outbox; failures are logged without content and never reach the caller.
import { Markup } from "telegraf";
import { bold, code, fmt, type FmtString } from "telegraf/format";
import { env } from "../config/env";
import { prisma } from "../lib/prisma";
import { getReceiptImage } from "../modules/admin/admin.service";
import { supplierEndpoints, type SupplierId } from "../modules/suppliers/catalog";
import { displayMoney, fmtAmount, oneLine, tehranDateTime } from "./format";
import { deliver, telegramBot } from "./runtime";

type PaidSupplierSender = (orderId: string, fulfillmentId?: string) => Promise<boolean>;
let sendPaidSupplierCard: PaidSupplierSender | undefined;

export function setPaidSupplierSender(sender: PaidSupplierSender | undefined) {
  sendPaidSupplierCard = sender;
}

// Fire-and-forget notification to the admin (used by e.g. the tickets module).
export async function notifyAdmin(
  text: string | FmtString,
  button?: { label: string; data: string },
): Promise<void> {
  const adminId = env.TELEGRAM_ADMIN_ID;
  if (!adminId) return;
  await deliver("admin alert", (bot) =>
    bot.telegram.sendMessage(
      adminId,
      text,
      button
        ? Markup.inlineKeyboard([Markup.button.callback(button.label, button.data)])
        : undefined,
    ),
  );
}

export function notifyNewSignup(user: {
  id: string;
  email: string | null;
  phone: string | null;
  createdAt: Date;
}) {
  const method = user.email ? (user.phone ? "ایمیل و شمارهٔ موبایل" : "ایمیل") : "شمارهٔ موبایل";
  return notifyAdmin(fmt`${bold("👤 ثبت‌نام جدید در اوستا")}

${bold("شناسهٔ عضو:")} ${code(user.id.slice(-8))}
${bold("روش ثبت‌نام:")} ${method}
${bold("ایمیل:")} ${user.email ? code(user.email) : "ثبت نشده"}
${bold("شمارهٔ موبایل:")} ${user.phone ? code(user.phone) : "ثبت نشده"}
${bold("زمان ثبت‌نام (تهران):")} ${tehranDateTime.format(user.createdAt)}`);
}

const providerLabels: Record<string, string> = {
  CARD_TO_CARD: "کارت‌به‌کارت",
  ZARINPAL: "زرین‌پال",
  PAYSTAR: "پی‌استار",
  DIGIPAY: "دیجی‌پی",
  SNAPPPAY: "اسنپ‌پی",
  STRIPE: "استرایپ",
  MANUAL: "پرداخت دستی",
  WALLET: "کیف پول",
};

/** Order summary for admin alerts: no buyer contacts, credentials or tokens. */
export async function orderAlertDetails(orderId: string) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      paymentProvider: true,
      totalAmount: true,
      currency: true,
      items: {
        orderBy: { id: "asc" },
        take: 10,
        select: {
          id: true,
          product: { select: { name: true } },
          plan: { select: { label: true } },
        },
      },
      supplierFulfillments: {
        orderBy: { id: "asc" },
        take: 10,
        select: {
          orderItemId: true,
          supplier: true,
          externalId: true,
          maximumCost: true,
          currency: true,
        },
      },
    },
  });
  if (!order) return null;
  const provider = providerLabels[order.paymentProvider ?? "MANUAL"];
  const items = order.items.map(
    (item) => `• ${oneLine(item.product.name)} · ${oneLine(item.plan.label)}`,
  );
  const suppliers = order.supplierFulfillments.map((job) => {
    const label =
      job.supplier === "ventebot"
        ? "StoreBat"
        : (supplierEndpoints[job.supplier as SupplierId]?.label ?? oneLine(job.supplier));
    const item = order.items.find((candidate) => candidate.id === job.orderItemId);
    return `تأمین: ${label} · کد ${oneLine(job.externalId)} · ${job.maximumCost.toString()} ${job.currency}${item ? " · " + oneLine(item.plan.label) : ""}`;
  });
  const total = displayMoney(Number(order.totalAmount), order.currency);
  return [
    `#${orderId.slice(-8)} · ${provider ?? "پرداخت"} · ${fmtAmount(total.amount)} ${total.currency}`,
    ...suppliers,
    ...items,
    new URL(`/fa/admin/orders/${encodeURIComponent(orderId)}`, env.WEB_BASE_URL).href,
  ];
}

export async function notifyOrderCreated(orderId: string) {
  if (!telegramBot() || !env.TELEGRAM_ADMIN_ID) return;
  try {
    const details = await orderAlertDetails(orderId);
    if (details) await notifyAdmin(["🧾 سفارش جدید · در انتظار پرداخت", ...details].join("\n"));
  } catch {
    console.error("[telegram] order notification failed");
  }
}

export async function notifyOrderReceipt(receiptId: string, orderId: string) {
  const chatId = env.TELEGRAM_ADMIN_ID;
  if (!telegramBot() || !chatId) return;
  const details = await orderAlertDetails(orderId).catch(() => null);
  const caption = [
    "📥 رسید ثبت شد · نیازمند بررسی",
    ...(details ?? ["#" + orderId.slice(-8)]),
  ].join("\n");
  const buttons = Markup.inlineKeyboard([
    [
      Markup.button.callback("تأیید رسید", "rcp_ok_" + receiptId),
      Markup.button.callback("رد رسید", "rcp_no_" + receiptId),
    ],
  ]);
  const image = await getReceiptImage(receiptId).catch(() => null);
  const sent = image
    ? await deliver("receipt alert", (bot) =>
        bot.telegram.sendDocument(
          chatId,
          {
            source: image.data,
            filename:
              image.mimeType === "application/pdf"
                ? "receipt.pdf"
                : image.mimeType === "image/png"
                  ? "receipt.png"
                  : "receipt.jpg",
          },
          { caption: caption.slice(0, 1000), ...buttons },
        ),
      )
    : undefined;
  // Without the media the admin still gets the decision buttons.
  if (!sent)
    await deliver("receipt alert text", (bot) =>
      bot.telegram.sendMessage(chatId, caption, buttons),
    );
}

export async function notifyPaidSupplierOrder(orderId: string, fulfillmentId?: string) {
  try {
    return (await sendPaidSupplierCard?.(orderId, fulfillmentId)) ?? false;
  } catch {
    console.error("[telegram] paid supplier notification failed");
    return false;
  }
}
