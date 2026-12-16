// Admin commands, keyboard shortcuts and read-only report buttons.
// Registered after the guards and before the AI text handler.
import type { Telegraf } from "telegraf";
import { message } from "telegraf/filters";
import { adminInbox, registerAdminDesk, workspace } from "../lib/telegram-admin";
import { storeReply } from "../lib/telegram-store";
import { errorText } from "./format";
import { mainMenu, quickKeyboard, shortcuts } from "./menus";
import { sendReceipts } from "./receipts";
import {
  bluStatusMessage,
  botStatusMessage,
  ordersMessage,
  statsMessage,
  ticketsMessage,
  visitsMessage,
} from "./reports";

export function registerAdminCommands(bot: Telegraf) {
  bot.command(["start", "menu"], (ctx) =>
    ctx.reply(
      "پنل مدیریت اوستا\n/admin همه بخش‌های سایت\n/today کارهای باز\n/panel نسخه مرورگر\n/status وضعیت ربات\nیکی از دکمه‌های پایین را انتخاب کن.",
      quickKeyboard,
    ),
  );
  registerAdminDesk(bot, mainMenu);
  bot.hears(shortcuts.desk, workspace);
  bot.command("today", adminInbox);
  bot.hears(shortcuts.today, adminInbox);
  bot.command(["link", "shop"], (ctx) => storeReply(ctx, ctx.message.text, true));
  bot.hears(shortcuts.shop, (ctx) => storeReply(ctx, "", true));
  bot.command("blu", async (ctx) => ctx.reply(await bluStatusMessage(), mainMenu()));
  bot.command("orders", async (ctx) => ctx.reply(await ordersMessage(), mainMenu()));
  bot.command("status", (ctx) => ctx.reply(botStatusMessage(), mainMenu()));
  bot.hears(shortcuts.blu, async (ctx) => ctx.reply(await bluStatusMessage()));
  bot.hears(shortcuts.orders, async (ctx) => ctx.reply(await ordersMessage()));
  bot.hears(shortcuts.receipts, async (ctx) => sendReceipts(ctx.telegram, ctx.chat.id, "PENDING"));
  bot.hears(shortcuts.tools, (ctx) => ctx.reply("ابزارهای مدیریت اوستا", mainMenu()));

  bot.action("blu_status", async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.reply(await bluStatusMessage(), mainMenu());
  });
  bot.action("bot_status", async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.reply(botStatusMessage(), mainMenu());
  });
  bot.action("stats", async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.reply(await statsMessage(), mainMenu());
  });
  bot.action("orders", async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.reply(await ordersMessage(), mainMenu());
  });
  bot.action("tickets", async (ctx) => {
    await ctx.answerCbQuery("در حال دریافت…");
    try {
      await ctx.reply(await ticketsMessage(), mainMenu());
    } catch (error) {
      await ctx.reply(`❌ ${errorText(error)}`, mainMenu());
    }
  });
  bot.action("visits", async (ctx) => {
    await ctx.answerCbQuery("در حال دریافت…");
    try {
      await ctx.reply(await visitsMessage(), mainMenu());
    } catch (error) {
      await ctx.reply(`❌ ${errorText(error)}`, mainMenu());
    }
  });

  bot.on(message("document"), async (ctx) => {
    if ((ctx.message.caption ?? "").trim().toLowerCase() === "restore") {
      await ctx.reply("بازیابی از تلگرام غیرفعال است.", mainMenu());
    }
  });
}
