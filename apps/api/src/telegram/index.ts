// Telegram admin bot and storefront guide.
//
//   runtime.ts        bot instance, supervised polling, alert outbox
//   polling.ts        retrying long-poll loop with per-chat ordering (pure)
//   outbox.ts         retrying serial alert queue (pure)
//   guards.ts         public guide + admin-only gate (registered first)
//   admin-commands.ts commands, shortcuts, read-only reports
//   receipts.ts       card-to-card receipt review
//   gateways.ts       payment gateway toggles
//   models.ts         AI model picker
//   backup.ts         encrypted backups
//   agent-chat.ts     AI agent (registered last: it accepts any text)
//   notifications.ts  alerts used by the rest of the API
import type { CatalogLookup } from "../lib/telegram-advisor";
import { configureProfile } from "./profile";
import { registerEmojiStudio } from "./emoji-studio";
import { startCustomerNotifications } from "./customer-notify";
import { setTelegramBotUsername } from "../modules/auth/telegram-link";
import { env } from "../config/env";
import type { SupplierRegistry } from "../modules/suppliers/fulfillment";
import { liveSupplierRegistry } from "../modules/suppliers/live-adapters";
import { registerSupplierTelegram } from "../modules/suppliers/telegram-actions";
import { registerAdminCommands } from "./admin-commands";
import { registerAgentChat } from "./agent-chat";
import { registerBackup, scheduleBackups } from "./backup";
import { registerGateways } from "./gateways";
import { registerTicketDesk } from "./ticket-desk";
import { registerGuards } from "./guards";
import { registerModels } from "./models";
import { setPaidSupplierSender } from "./notifications";
import { registerReceipts } from "./receipts";
import {
  configureOutbox,
  createBot,
  startPolling,
  stopPolling,
  type RuntimeOptions,
} from "./runtime";

export {
  notifyAdmin,
  notifyNewSignup,
  notifyOrderCreated,
  notifyOrderReceipt,
  notifyPaidSupplierOrder,
} from "./notifications";
export { initAdminSender, telegramBot, telegramStatus } from "./runtime";

export type StartBotOptions = RuntimeOptions & {
  /** false: register handlers without polling (tests drive handleUpdate directly). */
  polling?: boolean;
};

let stopBackups: (() => void) | undefined;
let stopCustomerNotifications: (() => void) | undefined;

export function startBot(
  registry: () => SupplierRegistry = liveSupplierRegistry,
  lookup?: CatalogLookup,
  options: StartBotOptions = {},
): void {
  const token = env.TELEGRAM_BOT_TOKEN;
  const adminId = env.TELEGRAM_ADMIN_ID;

  if (!token || !adminId) {
    console.log(
      "[telegram] admin bot disabled (set TELEGRAM_BOT_TOKEN and TELEGRAM_ADMIN_ID to enable)",
    );
    return;
  }

  configureOutbox(options);
  const bot = createBot(token);

  registerGuards(bot, adminId, lookup);
  registerTicketDesk(bot);
  registerAdminCommands(bot);
  registerBackup(bot, adminId);
  registerGateways(bot);
  registerModels(bot);
  registerReceipts(bot, adminId);
  setPaidSupplierSender(registerSupplierTelegram(bot, adminId, registry));
  registerEmojiStudio(bot);
  registerAgentChat(bot);

  stopBackups = scheduleBackups(bot, adminId);
  setTelegramBotUsername(() => bot.botInfo?.username);

  if (options.polling === false) return;
  console.log("[telegram] starting admin bot…");
  startPolling(bot, adminId, options);
  stopCustomerNotifications = startCustomerNotifications(bot.telegram);
  void configureProfile(bot.telegram, adminId);
}

/** Stop polling and scheduled work; waits briefly for in-flight updates. */
export async function stopBot(): Promise<void> {
  stopBackups?.();
  stopBackups = undefined;
  stopCustomerNotifications?.();
  stopCustomerNotifications = undefined;
  await stopPolling();
}
