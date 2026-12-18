// Process-wide Telegram runtime: the bot instance, the supervised poller and the
// alert outbox. The HTTP standby replica only sends (initAdminSender); the
// primary process also polls (startPolling).
import { installPremiumEmojiBot, loadEmojis } from "./emoji";
import { Telegraf } from "telegraf";
import type { Update } from "telegraf/types";
import { env } from "../config/env";
import { createOutbox, type Outbox } from "./outbox";
import {
  createPoller,
  type OutageEvent,
  type Poller,
  type PollerState,
  type PollerStatus,
} from "./polling";

export type RuntimeOptions = {
  /** Test seam: replaces backoff/retry waits. */
  sleep?: (ms: number) => Promise<void>;
};

export type TelegramStatus = Omit<PollerStatus, "state"> & {
  state: PollerState | "disabled" | "sendOnly";
};

// AI agent runs and media uploads can take minutes; Telegraf's default is 90 s.
const HANDLER_TIMEOUT_MS = 10 * 60_000;

let bot: Telegraf | undefined;
let poller: Poller | undefined;
let outbox: Outbox = createOutbox();

export function createBot(token: string): Telegraf {
  bot = new Telegraf(token, { handlerTimeout: HANDLER_TIMEOUT_MS });
  // Every outgoing message and button goes through the premium emoji rewrite.
  installPremiumEmojiBot(bot);
  void loadEmojis();
  return bot;
}

// The rolling replacement serves HTTP requests but must never poll for updates.
export function initAdminSender(): void {
  if (!bot && env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_ADMIN_ID) createBot(env.TELEGRAM_BOT_TOKEN);
}

export function telegramBot(): Telegraf | undefined {
  return bot;
}

export function configureOutbox(options: RuntimeOptions) {
  outbox = createOutbox(options.sleep ? { sleep: options.sleep } : {});
}

/** Queue a send with retry. Resolves undefined when the bot is off or delivery failed. */
export function deliver<T>(label: string, task: (bot: Telegraf) => Promise<T>) {
  const current = bot;
  if (!current) return Promise.resolve(undefined);
  return outbox.send(label, () => task(current));
}

function outageText(event: OutageEvent) {
  if (event.kind === "recovered")
    return `✅ دریافت پیام‌های ربات دوباره برقرار شد (قطعی حدود ${Math.max(1, Math.round(event.downMs / 60_000)).toLocaleString("fa-IR")} دقیقه).`;
  return [
    "⚠️ ربات بیش از ۵ دقیقه است پیام و دکمه‌ها را دریافت نمی‌کند.",
    event.reason.startsWith("conflict")
      ? "علت: نمونهٔ دیگری از ربات با همین توکن در حال دریافت پیام است (409). نسخه‌های قدیمی یا تکراری را متوقف کن."
      : "علت: " + event.reason + ". ربات خودکار دوباره تلاش می‌کند.",
    "هشدارهای سفارش همچنان ارسال می‌شوند.",
  ].join("\n");
}

export function startPolling(target: Telegraf, adminId: number, options: RuntimeOptions = {}) {
  poller = createPoller({
    ...(options.sleep ? { sleep: options.sleep } : {}),
    api: {
      async start() {
        target.botInfo ??= await target.telegram.getMe();
        await target.telegram.deleteWebhook();
      },
      getUpdates: (offset, timeout, signal, limit) =>
        target.telegram.callApi("getUpdates", { offset, timeout, ...(limit ? { limit } : {}) }, {
          signal,
        } as Parameters<typeof target.telegram.callApi>[2]) as Promise<Update[]>,
    },
    handle: (update) => target.handleUpdate(update),
    onOutage: (event) =>
      void deliver("polling outage notice", (b) =>
        b.telegram.sendMessage(adminId, outageText(event)),
      ),
  });
  poller.start();
}

export function telegramStatus(): TelegramStatus {
  if (poller) return poller.status();
  return {
    state: bot ? "sendOnly" : "disabled",
    since: 0,
    lastPollAt: null,
    failures: 0,
    retries: 0,
    lastError: null,
    pending: 0,
  };
}

export async function stopPolling() {
  await poller?.stop();
}
