// Card-to-card receipt review from the admin chat.
import { Markup, type Telegraf, type Telegram } from "telegraf";
import {
  approveReceipt,
  getReceiptImage,
  listReceipts,
  rejectReceipt,
} from "../modules/admin/admin.service";
import { errorText, fmtAmount } from "./format";
import { mainMenu } from "./menus";
import { orderAlertDetails } from "./notifications";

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
              Markup.button.callback("✅ Approve", `rcp_ok_${r.id}`),
              Markup.button.callback("❌ Reject", `rcp_no_${r.id}`),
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

export function registerReceipts(bot: Telegraf, adminId: number) {
  bot.action("receipts", async (ctx) => {
    await ctx.answerCbQuery("Loading…");
    await sendReceipts(ctx.telegram, ctx.chat?.id ?? adminId, "PENDING");
  });
  bot.action("receipts_history", async (ctx) => {
    await ctx.answerCbQuery("Loading…");
    await sendReceipts(ctx.telegram, ctx.chat?.id ?? adminId, undefined);
  });

  bot.action(/^rcp_ok_([a-z0-9]{1,100})$/, async (ctx) => {
    const id = ctx.match[1];
    try {
      const receipt = await approveReceipt(
        id,
        {},
        false,
        process.env.SUPPLIER_TELEGRAM_ADMIN_USER_ID,
      );
      await ctx.answerCbQuery("✅ Approved");
      await ctx.editMessageReplyMarkup(undefined).catch(() => {});
      await ctx.reply(
        `✅ Approved — order #${receipt.order.id.slice(-8)}: ${receipt.order.paymentStatus}.`,
        mainMenu(),
      );
    } catch (error) {
      await ctx.answerCbQuery("Failed");
      await ctx.reply(`❌ Could not approve: ${errorText(error)}`, mainMenu());
    }
  });

  bot.action(/^rcp_no_([a-z0-9]{1,100})$/, async (ctx) => {
    const id = ctx.match[1];
    try {
      const receipt = await rejectReceipt(id, {}, process.env.SUPPLIER_TELEGRAM_ADMIN_USER_ID);
      await ctx.answerCbQuery("❌ Rejected");
      await ctx.editMessageReplyMarkup(undefined).catch(() => {});
      await ctx.reply(
        `❌ Rejected — order #${receipt.order.id.slice(-8)} marked ${receipt.order.paymentStatus}. The receipt is kept in history.`,
        mainMenu(),
      );
    } catch (error) {
      await ctx.answerCbQuery("Failed");
      await ctx.reply(`❌ Could not reject: ${errorText(error)}`, mainMenu());
    }
  });
}
