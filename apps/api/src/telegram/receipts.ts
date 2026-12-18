// Card-to-card receipt review from the admin chat.
import { Markup, type Context, type Telegraf, type Telegram } from "telegraf";
import {
  approveReceipt,
  getReceiptImage,
  listReceipts,
  rejectReceipt,
} from "../modules/admin/admin.service";
import { prisma } from "../lib/prisma";
import { resolveBotActor } from "./actor";
import { createConfirmations, expiredText, tokenPattern } from "./confirmations";
import { displayMoney, errorText, fmtAmount, tehranDateTime } from "./format";
import { mainMenu } from "./menus";
import { orderAlertDetails } from "./notifications";
import { orderStatusLabel } from "./reports";
import { cb, toast } from "./ui";

function receiptCaption(r: {
  id: string;
  reference: string | null;
  status: string;
  createdAt: Date;
  order: { id: string; totalAmount: number; currency: string };
}): string {
  const status =
    r.status === "APPROVED"
      ? "✅ تأیید شده"
      : r.status === "REJECTED"
        ? "❌ رد شده"
        : "🕒 منتظر بررسی";
  const total = displayMoney(Number(r.order.totalAmount), r.order.currency);
  return [
    `🧾 رسید سفارش #${r.order.id.slice(-8)}`,
    `💰 ${fmtAmount(Math.round(total.amount))} ${total.currency}`,
    `🏷 توضیح مشتری: ${r.reference ?? "—"}`,
    status,
    `🕒 ${tehranDateTime.format(new Date(r.createdAt))}`,
  ].join("\n");
}

// Send each receipt's image + (for pending ones) Approve/Reject buttons.
export async function sendReceipts(
  telegram: Telegram,
  chatId: number,
  status: "PENDING" | undefined,
): Promise<void> {
  const { items, pendingCount } = await listReceipts({ status, page: 1, pageSize: 10 });
  if (items.length === 0) {
    await telegram.sendMessage(
      chatId,
      status === "PENDING" ? "✅ رسیدی در انتظار بررسی نیست." : "هنوز رسیدی ثبت نشده.",
      mainMenu(),
    );
    return;
  }
  await telegram.sendMessage(
    chatId,
    status === "PENDING"
      ? `📥 ${fmtAmount(pendingCount)} رسید منتظر بررسی` +
          (pendingCount > items.length ? ` · ${fmtAmount(items.length)} مورد اول` : "") +
          "\nروی هر رسید «تأیید» یا «رد» را بزن؛ هر کار یک تأیید دوم هم می‌خواهد."
      : `🗂 ${fmtAmount(items.length)} رسید اخیر`,
  );
  for (const r of items) {
    const details = await orderAlertDetails(r.order.id).catch(() => null);
    const caption = details
      ? ["🧾 رسید سفارش", ...details].join("\n").slice(0, 1000)
      : receiptCaption(r);
    const buttons = r.status === "PENDING" ? reviewButtons(r.id) : undefined;
    try {
      // Loading the image is inside the try so one unreadable receipt is skipped
      // (text-only fallback) instead of aborting the whole queue.
      const { data, mimeType } = await getReceiptImage(r.id);
      if (mimeType === "application/pdf") {
        await telegram.sendDocument(
          chatId,
          { source: data, filename: `receipt-${r.id}.pdf` },
          { caption, ...(buttons ?? {}) },
        );
      } else {
        await telegram.sendPhoto(chatId, { source: data }, { caption, ...(buttons ?? {}) });
      }
    } catch {
      // Fall back to a text-only card if the media can't be sent.
      await telegram.sendMessage(chatId, caption, buttons ?? {});
    }
  }
}

type PendingReview = { action: "approve" | "reject"; receiptId: string; actorId: string };
const confirmations = createConfirmations<PendingReview>();

/** First-step buttons on a pending receipt card. */
export const reviewButtons = (receiptId: string) =>
  Markup.inlineKeyboard([
    [
      cb("✅ تأیید", `rcp_ok_${receiptId}`, "success"),
      cb("❌ رد", `rcp_no_${receiptId}`, "danger"),
    ],
  ]);

// Writes the outcome under the card (photo caption or text) and removes its buttons.
async function annotate(ctx: Context, line: string) {
  const message = ctx.callbackQuery?.message;
  if (!message) return;
  const base =
    "caption" in message && message.caption !== undefined
      ? message.caption
      : "text" in message
        ? message.text
        : "";
  const text = (base + "\n\n" + line).slice(0, "caption" in message ? 1024 : 4000);
  const edited =
    "caption" in message || "photo" in message || "document" in message
      ? ctx.editMessageCaption(text)
      : ctx.editMessageText(text);
  await edited.catch(async () => {
    await ctx.editMessageReplyMarkup(undefined).catch(() => {});
    await ctx.reply(line, mainMenu());
  });
}

export function registerReceipts(bot: Telegraf, adminId: number) {
  bot.action("receipts", async (ctx) => {
    await toast(ctx, "در حال دریافت…");
    await sendReceipts(ctx.telegram, ctx.chat?.id ?? adminId, "PENDING");
  });
  bot.action("receipts_history", async (ctx) => {
    await toast(ctx, "در حال دریافت…");
    await sendReceipts(ctx.telegram, ctx.chat?.id ?? adminId, undefined);
  });

  // First tap: the card's own buttons turn into a final confirmation. Nothing changes yet.
  bot.action(/^rcp_(ok|no)_([a-z0-9]{1,100})$/, async (ctx) => {
    const action = ctx.match[1] === "ok" ? "approve" : "reject";
    const receiptId = ctx.match[2]!;
    const who = await resolveBotActor();
    if (!who.ok) {
      await toast(ctx, who.reason, true);
      return;
    }
    const receipt = await prisma.receipt.findUnique({
      where: { id: receiptId },
      select: { status: true },
    });
    if (!receipt || receipt.status !== "PENDING") {
      await toast(ctx, "این رسید پیدا نشد یا قبلاً بررسی شده است.", true);
      await ctx.editMessageReplyMarkup(undefined).catch(() => {});
      return;
    }
    const token = confirmations.issue({ action, receiptId, actorId: who.actor.actorId });
    await toast(
      ctx,
      action === "approve"
        ? "برای ثبت پرداخت و تحویل سفارش، «تأیید نهایی» را بزن."
        : "برای رد رسید، «رد نهایی» را بزن.",
    );
    await ctx.editMessageReplyMarkup(
      Markup.inlineKeyboard([
        [
          cb(
            action === "approve" ? "✅ تأیید نهایی و تحویل" : "❌ رد نهایی",
            "rcpc_" + token,
            action === "approve" ? "success" : "danger",
          ),
          cb("↩️ انصراف", "rcpx_" + token),
        ],
      ]).reply_markup,
    );
  });

  bot.action(new RegExp("^rcpx_(" + tokenPattern + ")$"), async (ctx) => {
    const pending = confirmations.take(ctx.match[1]!);
    await toast(ctx, "لغو شد. رسید بدون تغییر ماند.");
    await ctx
      .editMessageReplyMarkup(pending ? reviewButtons(pending.receiptId).reply_markup : undefined)
      .catch(() => {});
  });

  // Second tap: re-check the admin account, then run the operation once.
  bot.action(new RegExp("^rcpc_(" + tokenPattern + ")$"), async (ctx) => {
    const pending = confirmations.take(ctx.match[1]!);
    if (!pending) {
      await toast(ctx, expiredText, true);
      await ctx.editMessageReplyMarkup(undefined).catch(() => {});
      return;
    }
    const who = await resolveBotActor();
    if (!who.ok || who.actor.actorId !== pending.actorId) {
      await toast(ctx, who.ok ? expiredText : who.reason, true);
      await ctx
        .editMessageReplyMarkup(reviewButtons(pending.receiptId).reply_markup)
        .catch(() => {});
      return;
    }
    await toast(ctx, "در حال ثبت…");
    try {
      const receipt =
        pending.action === "approve"
          ? await approveReceipt(pending.receiptId, {}, false, who.actor.actorId, who.actor)
          : await rejectReceipt(pending.receiptId, {}, who.actor.actorId, who.actor);
      await annotate(
        ctx,
        (pending.action === "approve" ? "✅ تأیید شد" : "❌ رد شد") +
          " · " +
          orderStatusLabel(receipt.order.paymentStatus) +
          " · " +
          tehranDateTime.format(new Date()),
      );
    } catch (error) {
      await ctx
        .editMessageReplyMarkup(reviewButtons(pending.receiptId).reply_markup)
        .catch(() => {});
      await ctx.reply(
        (pending.action === "approve" ? "⚠️ تأیید انجام نشد: " : "⚠️ رد انجام نشد: ") +
          errorText(error),
        mainMenu(),
      );
    }
  });
}
