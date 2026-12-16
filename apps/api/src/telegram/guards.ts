// Access gates. Order matters and they must be registered before any handler:
//  1. the public shopping guide (private one-to-one chats only),
//  2. the admin gate: everyone except the configured admin in their private chat
//     terminates here and can never reach management or AI handlers,
//  3. a global error handler that only answers inside the admin chat.
import type { Telegraf } from "telegraf";
import { message } from "telegraf/filters";
import { isMaintenance } from "../lib/maintenance";
import { clearGuide, inGuide, type CatalogLookup } from "../lib/telegram-advisor";
import { storeReply } from "../lib/telegram-store";
import { isShortcut, mainMenu } from "./menus";

const adminOnlyCommand = /^\/(?:orders|blu|today|lastimage|admin|panel|status)(?:@|\s|$)/i;

export function registerGuards(bot: Telegraf, adminId: number, lookup?: CatalogLookup) {
  // The guide accepts only public catalog actions, in a one-to-one chat.
  bot.use(async (ctx, next) => {
    if (ctx.chat?.type !== "private" || ctx.from?.id !== ctx.chat.id || isMaintenance())
      return next();
    const data = ctx.callbackQuery && "data" in ctx.callbackQuery ? ctx.callbackQuery.data : "";
    const text = ctx.has(message("text")) ? ctx.message.text.trim() : "";
    const admin = ctx.from.id === adminId;
    if (text.startsWith("/") || isShortcut(text)) clearGuide(ctx.from.id);
    if (
      data.startsWith("guide:") ||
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
      const text = ctx.has(message("text")) ? ctx.message.text : "";
      if (ctx.callbackQuery || isShortcut(text) || adminOnlyCommand.test(text)) {
        await ctx.reply("⛔ Unauthorized.");
      } else if (text && ctx.chat?.type === "private" && ctx.from?.id === ctx.chat.id) {
        if (!isMaintenance()) await storeReply(ctx, text, false, lookup);
      }
      return;
    }
    if (isMaintenance()) {
      await ctx.reply("A database restore is in progress. Please retry shortly.");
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
