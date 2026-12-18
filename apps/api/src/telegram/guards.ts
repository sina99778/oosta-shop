// Access gates. Order matters and they must be registered before any handler:
//  1. the public shopping guide and catalog (private one-to-one chats only),
//  2. the admin gate: everyone except the configured admin in their private chat
//     terminates here and can never reach management or AI handlers; customers
//     get Persian explanations (admin-only, maintenance, rate limit, media),
//     groups get nothing but a toast for a tapped button,
//  3. a global error handler that only answers inside the admin chat.
import type { Telegraf } from "telegraf";
import { ticketParent } from "./ticket-desk";
import { message } from "telegraf/filters";
import { isMaintenance } from "../lib/maintenance";
import { clearGuide, inGuide, type CatalogLookup } from "../lib/telegram-advisor";
import { customerNotice, storeReply } from "../lib/telegram-store";
import { clearFx, fxWaiting, readFxAmount } from "../lib/telegram-fx";
import { isShortcut, mainMenu } from "./menus";

const adminOnlyCommand = /^\/(?:tickets|orders|blu|today|lastimage|admin|panel|status)(?:@|\s|$)/i;

const adminOnlyText = "این بخش فقط برای مدیر فروشگاه است. برای دیدن محصولات اسم محصول را بفرست.";
const maintenanceText = "سایت در حال به‌روزرسانی است. چند دقیقهٔ دیگر دوباره پیام بده.";
const mediaText =
  "اینجا فقط پیام متنی جواب داده می‌شود. رسید پرداخت و درخواست پشتیبانی را از داخل سایت بفرست و رمز یا اطلاعات کارت را برای کسی نفرست.";

// One maintenance notice per customer per minute.
const notices = new Map<number, number>();
function firstNotice(id: number) {
  const now = Date.now();
  if ((notices.get(id) ?? 0) > now - 60_000) return false;
  if (notices.size > 1000) notices.clear();
  notices.set(id, now);
  return true;
}

export function registerGuards(bot: Telegraf, adminId: number, lookup?: CatalogLookup) {
  // The guide accepts only public catalog actions, in a one-to-one chat.
  bot.use(async (ctx, next) => {
    if (ctx.chat?.type !== "private" || ctx.from?.id !== ctx.chat.id || isMaintenance())
      return next();
    const data = ctx.callbackQuery && "data" in ctx.callbackQuery ? ctx.callbackQuery.data : "";
    const text = ctx.has(message("text")) ? ctx.message.text.trim() : "";
    const admin = ctx.from.id === adminId;
    if (admin && ticketParent(ctx)) return next();
    if (text.startsWith("/") || isShortcut(text)) {
      clearGuide(ctx.from.id);
      clearFx(ctx.from.id);
    }
    if (
      data.startsWith("guide:") ||
      data.startsWith("shop:") ||
      data.startsWith("fx:") ||
      data.startsWith("me:") ||
      /^\/start\s+link_/.test(text) ||
      (admin && !!fxWaiting(adminId) && readFxAmount(text) !== null) ||
      (admin && (/^\/guide\b/.test(text) || (inGuide(adminId) && !!text)))
    ) {
      await storeReply(ctx, data || text, admin, lookup);
      return;
    }
    return next();
  });

  // Customers terminate here and cannot reach any management or AI handler.
  bot.use(async (ctx, next) => {
    if (ctx.from?.id !== adminId || ctx.chat?.type !== "private" || ctx.chat.id !== adminId) {
      const oneToOne = ctx.chat?.type === "private" && ctx.from?.id === ctx.chat.id;
      const text = ctx.has(message("text")) ? ctx.message.text : "";
      // Groups and channels get no messages; a tapped button only gets a toast.
      if (!oneToOne) {
        if (ctx.callbackQuery) await ctx.answerCbQuery(adminOnlyText).catch(() => {});
        return;
      }
      if (isMaintenance()) {
        if (ctx.callbackQuery) await ctx.answerCbQuery(maintenanceText).catch(() => {});
        if (ctx.from && firstNotice(ctx.from.id) && !ctx.callbackQuery)
          await ctx.reply(maintenanceText).catch(() => {});
        return;
      }
      if (ctx.callbackQuery) {
        await ctx.answerCbQuery(adminOnlyText, { show_alert: true }).catch(() => {});
      } else if (isShortcut(text) || adminOnlyCommand.test(text)) {
        await customerNotice(ctx, adminOnlyText);
      } else if (text) {
        await storeReply(ctx, text, false, lookup);
      } else if (ctx.message) {
        // Photos, files and voice notes are not read here; payment receipts
        // and support go through the site.
        await customerNotice(ctx, mediaText);
      }
      return;
    }
    if (isMaintenance()) {
      await ctx.reply("بازیابی پایگاه داده در جریان است. چند دقیقهٔ دیگر دوباره امتحان کن.");
      return;
    }
    return next();
  });

  // Global safety net: any handler error is reported to the admin instead of
  // crashing the update (Telegraf's default handler sets exitCode=1 and rethrows).
  bot.catch(async (_error, ctx) => {
    console.error("[telegram] handler error");
    if (ctx.chat?.type !== "private" || ctx.chat.id !== adminId || ctx.from?.id !== adminId) return;
    await ctx.reply("عملیات انجام نشد. دوباره تلاش کن.", mainMenu()).catch(() => {});
  });
}
