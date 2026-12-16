// Card-to-card receipt review from the admin chat.
import { Markup, type Telegraf, type Telegram } from "telegraf";
import {
  approveReceipt,
  getReceiptImage,
  listReceipts,
  rejectReceipt,
} from "../modules/admin/admin.service";
import { prisma } from "../lib/prisma";
import { resolveBotActor } from "./actor";
import { createConfirmations, expiredText, tokenPattern } from "./confirmations";
import { displayMoney, errorText, fmtAmount } from "./format";
import { mainMenu } from "./menus";
import { orderAlertDetails } from "./notifications";
import { orderStatusLabel } from "./reports";

function receiptCaption(r: {
  id: string;
  reference: string | null;
  status: string;
  createdAt: Date;
  order: { id: string; totalAmount: number; currency: string };
}): string {
  const when = new Date(r.createdAt).toISOString().replace("T", " ").slice(0, 16);
  const statusIcon = r.status === "APPROVED" ? "✅" : r.status === "REJECTED" ? "❌" : "🕒";
  return [
    `🧾 Receipt — order #${r.order.id.slice(-8)}`,
    `💰 ${r.order.totalAmount} ${r.order.currency}`,
    `🏷 Note: ${r.reference ?? "—"}`,
    `${statusIcon} Status: ${r.status}`,
    `🕒 ${when}`,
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
      ? `🧾 ${fmtAmount(pendingCount)} رسید در انتظار بررسی`
      : `🗂 ${fmtAmount(items.length)} رسید اخیر`,
  );
  for (const r of items) {
    const details = await orderAlertDetails(r.order.id).catch(() => null);
    const caption = details
      ? ["🧾 رسید سفارش", ...details].join("\n").slice(0, 1000)
      : receiptCaption(r);
    const buttons =
      r.status === "PENDING"
        ? Markup.inlineKeyboard([
            [
              Markup.button.callback("✅ تأیید", `rcp_ok_${r.id}`),
              Markup.button.callback("❌ رد", `rcp_no_${r.id}`),
            ],
          ])
        : undefined;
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

export function registerReceipts(bot: Telegraf, adminId: number) {
  bot.action("receipts", async (ctx) => {
    await ctx.answerCbQuery("در حال دریافت…");
    await sendReceipts(ctx.telegram, ctx.chat?.id ?? adminId, "PENDING");
  });
  bot.action("receipts_history", async (ctx) => {
    await ctx.answerCbQuery("در حال دریافت…");
    await sendReceipts(ctx.telegram, ctx.chat?.id ?? adminId, undefined);
  });

  // First tap: show what will happen and ask once more. Nothing changes yet.
  bot.action(/^rcp_(ok|no)_([a-z0-9]{1,100})$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const action = ctx.match[1] === "ok" ? "approve" : "reject";
    const receiptId = ctx.match[2]!;
    const who = await resolveBotActor();
    if (!who.ok) {
      await ctx.reply(who.reason, mainMenu());
      return;
    }
    const receipt = await prisma.receipt.findUnique({
      where: { id: receiptId },
      select: {
        status: true,
        order: { select: { id: true, totalAmount: true, currency: true } },
      },
    });
    if (!receipt || receipt.status !== "PENDING") {
      await ctx.reply("این رسید پیدا نشد یا قبلاً بررسی شده است.", mainMenu());
      return;
    }
    const total = displayMoney(Number(receipt.order.totalAmount), receipt.order.currency);
    const token = confirmations.issue({ action, receiptId, actorId: who.actor.actorId });
    await ctx.reply(
      [
        action === "approve" ? "تأیید رسید و تحویل سفارش؟" : "رد رسید؟",
        `سفارش #${receipt.order.id.slice(-8)} · ${fmtAmount(total.amount)} ${total.currency}`,
        action === "approve"
          ? "پس از تأیید، سفارش پرداخت‌شده ثبت و تحویل داده می‌شود."
          : "پس از رد، رسید در تاریخچه می‌ماند و سفارش پرداخت‌نشده می‌ماند.",
        "این دکمه تا ۲ دقیقه و فقط یک بار کار می‌کند.",
      ].join("\n"),
      Markup.inlineKeyboard([
        [
          Markup.button.callback(action === "approve" ? "✅ تأیید نهایی" : "❌ رد نهایی", "rcpc_" + token),
          Markup.button.callback("انصراف", "rcpx_" + token),
        ],
      ]),
    );
  });

  bot.action(new RegExp("^rcpx_(" + tokenPattern + ")$"), async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    confirmations.take(ctx.match[1]!);
    await ctx.editMessageReplyMarkup(undefined).catch(() => {});
    await ctx.reply("لغو شد. رسید بدون تغییر ماند.", mainMenu());
  });

  // Second tap: re-check the admin account, then run the operation once.
  bot.action(new RegExp("^rcpc_(" + tokenPattern + ")$"), async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const pending = confirmations.take(ctx.match[1]!);
    if (!pending) {
      await ctx.reply(expiredText, mainMenu());
      return;
    }
    await ctx.editMessageReplyMarkup(undefined).catch(() => {});
    const who = await resolveBotActor();
    if (!who.ok || who.actor.actorId !== pending.actorId) {
      await ctx.reply(who.ok ? expiredText : who.reason, mainMenu());
      return;
    }
    try {
      const receipt =
        pending.action === "approve"
          ? await approveReceipt(pending.receiptId, {}, false, who.actor.actorId, who.actor)
          : await rejectReceipt(pending.receiptId, {}, who.actor.actorId, who.actor);
      await ctx.reply(
        (pending.action === "approve" ? "✅ رسید تأیید شد" : "❌ رسید رد شد") +
          ` — سفارش #${receipt.order.id.slice(-8)}: ${orderStatusLabel(receipt.order.paymentStatus)}`,
        mainMenu(),
      );
    } catch (error) {
      await ctx.reply(
        (pending.action === "approve" ? "❌ تأیید انجام نشد: " : "❌ رد انجام نشد: ") + errorText(error),
        mainMenu(),
      );
    }
  });
}
