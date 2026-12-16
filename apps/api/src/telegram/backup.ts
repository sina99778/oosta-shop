// On-demand and scheduled encrypted database backups to the admin chat.
// Restore through Telegram is intentionally disabled.
import type { Telegraf } from "telegraf";
import { env } from "../config/env";
import { createEncryptedBackup } from "../lib/backup";
import { deliverBackup } from "../lib/telegram-backup";
import { mainMenu } from "./menus";

let backupInProgress = false;

async function sendBackup(bot: Telegraf, chatId: number): Promise<void> {
  if (backupInProgress) return;
  const telegram = bot.telegram;
  backupInProgress = true;
  try {
    await deliverBackup({
      chatId,
      recipient: env.BACKUP_AGE_RECIPIENT,
      create: createEncryptedBackup,
      send: (id, document, caption) => telegram.sendDocument(id, document, { caption }),
    });
  } finally {
    backupInProgress = false;
  }
}

export function registerBackup(bot: Telegraf, adminId: number) {
  bot.action("backup", async (ctx) => {
    if (!env.BACKUP_AGE_RECIPIENT) {
      await ctx.answerCbQuery();
      await ctx.reply("کلید عمومی بکاپ تنظیم نشده است.", mainMenu());
      return;
    }
    if (backupInProgress) {
      await ctx.answerCbQuery("بکاپ در حال آماده‌سازی است.");
      return;
    }
    await ctx.answerCbQuery("آماده‌سازی بکاپ رمزنگاری‌شده…");
    try {
      await sendBackup(bot, adminId);
    } catch {
      console.error("[telegram] encrypted backup failed");
      await ctx.reply("تهیه یا ارسال بکاپ انجام نشد. وضعیت سرور را بررسی کن.", mainMenu());
    }
  });
  bot.action("restore", async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.reply(
      "بازیابی از تلگرام غیرفعال است. فایل بکاپ را با کلید بازیابی باز کن و طبق راهنمای سرور پیش برو.",
      mainMenu(),
    );
  });
  bot.action(/^restore_confirm_[a-f0-9]{24}$/, (ctx) =>
    ctx.answerCbQuery("بازیابی از تلگرام غیرفعال است."),
  );
}

/** Returns a stop function; no-op when backups are disabled. */
export function scheduleBackups(bot: Telegraf, adminId: number): () => void {
  if (!(env.BACKUP_INTERVAL_HOURS > 0 && env.BACKUP_AGE_RECIPIENT)) return () => {};
  const timer = setInterval(
    () => {
      sendBackup(bot, adminId).catch(() =>
        console.error("[telegram] scheduled encrypted backup failed"),
      );
    },
    env.BACKUP_INTERVAL_HOURS * 60 * 60 * 1000,
  );
  timer.unref();
  console.log(`[telegram] automatic backups every ${env.BACKUP_INTERVAL_HOURS}h`);
  return () => clearInterval(timer);
}
