// Admin commands, keyboard shortcuts and read-only report screens.
// Registered after the guards and before the AI text handler.
import type { Context, Telegraf } from "telegraf";
import { message } from "telegraf/filters";
import { adminInbox, registerAdminDesk, sectionOf, workspace } from "../lib/telegram-admin";
import { storeReply } from "../lib/telegram-store";
import { errorText } from "./format";
import { legacyShortcuts, mainMenu, quickKeyboard, shortcuts } from "./menus";
import { sendReceipts } from "./receipts";
import {
  bluStatusMessage,
  botStatusMessage,
  ordersMessage,
  statsMessage,
  ticketsMessage,
  visitsMessage,
} from "./reports";
import { cb, esc, failure, nav, show, toast } from "./ui";

type Report = { data: string; back: [string, string]; build: () => string | Promise<string> };

const reports: Report[] = [
  { data: "stats", back: sectionOf.growth!, build: statsMessage },
  { data: "visits", back: sectionOf.growth!, build: visitsMessage },
  { data: "orders", back: sectionOf.sales!, build: ordersMessage },
  { data: "tickets", back: sectionOf.sales!, build: ticketsMessage },
  { data: "blu_status", back: sectionOf.sales!, build: bluStatusMessage },
  { data: "bot_status", back: sectionOf.system!, build: botStatusMessage },
];

// Plain report text becomes a screen: the first line is the title.
async function showReport(ctx: Context, report: Report, fresh = false) {
  try {
    const [title, ...rest] = (await report.build()).split("\n");
    await show(
      ctx,
      {
        text: "<b>" + esc(title ?? "") + "</b>\n" + esc(rest.join("\n")),
        rows: [
          ...(report.data === "tickets" ? [[cb("💬 خواندن و پاسخ", "desk:tickets:0")]] : []),
          nav(report.back, [cb("🔄", report.data)]),
        ],
      },
      fresh,
    );
  } catch (error) {
    await show(ctx, failure(errorText(error), report.back), fresh);
  }
}

const report = (data: string) => reports.find((r) => r.data === data)!;

export function registerAdminCommands(bot: Telegraf) {
  bot.command("start", async (ctx) => {
    await ctx.reply(
      "سلام 👋 میان‌برها پایین صفحه هستند. هر کاری را هم می‌توانی به زبان ساده بنویسی تا دستیار انجام بدهد.",
      quickKeyboard,
    );
    await workspace(ctx);
  });
  bot.command("menu", (ctx) => workspace(ctx));
  registerAdminDesk(bot);
  bot.hears([shortcuts.home, legacyShortcuts.desk, legacyShortcuts.tools], (ctx) => workspace(ctx));
  bot.command("today", adminInbox);
  bot.hears(shortcuts.today, adminInbox);
  bot.command(["link", "shop"], (ctx) => storeReply(ctx, ctx.message.text, true));
  bot.hears(legacyShortcuts.shop, (ctx) => storeReply(ctx, "", true));
  bot.command("blu", (ctx) => showReport(ctx, report("blu_status"), true));
  bot.command("orders", (ctx) => showReport(ctx, report("orders"), true));
  bot.command("status", (ctx) => showReport(ctx, report("bot_status"), true));
  bot.hears(legacyShortcuts.blu, (ctx) => showReport(ctx, report("blu_status"), true));
  bot.hears(legacyShortcuts.orders, (ctx) => showReport(ctx, report("orders"), true));
  bot.hears(shortcuts.receipts, (ctx) => sendReceipts(ctx.telegram, ctx.chat.id, "PENDING"));

  for (const r of reports)
    bot.action(r.data, async (ctx) => {
      await toast(ctx, "در حال دریافت…");
      await showReport(ctx, r);
    });

  bot.on(message("document"), async (ctx) => {
    if ((ctx.message.caption ?? "").trim().toLowerCase() === "restore") {
      await ctx.reply("بازیابی از تلگرام غیرفعال است.", mainMenu());
    }
  });
}
