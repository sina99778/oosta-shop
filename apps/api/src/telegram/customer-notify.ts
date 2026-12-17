// Sends customers' site notifications (delivery, rejected receipt, refund,
// renewal, back in stock, support reply) to their linked Telegram chat.
//
// The site notification stays the source of truth; Telegram is a copy with a
// link to the page. Each notification is claimed once (telegramAt) before it is
// sent, so a crash or a second process never sends it twice; at worst a copy is
// lost and the site notification remains. Notifications from before the link,
// or older than two days, are claimed and skipped.
import { Markup, type Telegram } from "telegraf";
import { prisma } from "../lib/prisma";
import { siteUrl } from "../lib/telegram-site";
import { oneLine } from "./format";
import { esc, styled } from "./ui";

const batch = 20;
const maxAgeMs = 2 * 24 * 60 * 60_000;
// Same shape as the paths the site writes (order, ticket, product plan, dashboard).
const safeHref = /^\/(?:fa|en)\/[A-Za-z0-9/_-]{0,200}(?:\?plan=[A-Za-z0-9_-]{1,100})?$/;

/** Sends one batch. Returns how many notifications were sent. */
export async function sendCustomerNotifications(telegram: Telegram, now = new Date()) {
  const rows = await prisma.userNotification.findMany({
    where: {
      telegramAt: null,
      createdAt: { gte: new Date(now.getTime() - maxAgeMs) },
      user: { role: "USER", suspendedAt: null, telegramLink: { is: { notify: true } } },
    },
    orderBy: { createdAt: "asc" },
    take: batch,
    select: {
      id: true,
      title: true,
      body: true,
      href: true,
      createdAt: true,
      user: { select: { telegramLink: { select: { chatId: true, linkedAt: true } } } },
    },
  });
  let sent = 0;
  for (const row of rows) {
    const link = row.user.telegramLink;
    const claimed = await prisma.userNotification.updateMany({
      where: { id: row.id, telegramAt: null },
      data: { telegramAt: now },
    });
    if (!claimed.count || !link || row.createdAt < link.linkedAt) continue;
    const chatId = Number(link.chatId);
    if (!Number.isSafeInteger(chatId)) continue;
    const text = "🔔 <b>" + esc(oneLine(row.title, 120)) + "</b>\n" + esc(oneLine(row.body, 300));
    const rows = safeHref.test(row.href)
      ? [[styled(Markup.button.url("مشاهده در سایت", siteUrl(row.href, "bot-notify")), "primary")]]
      : [];
    try {
      await telegram.sendMessage(chatId, text, {
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
        ...(rows.length ? Markup.inlineKeyboard(rows) : {}),
      });
      sent++;
    } catch (error) {
      const code = (error as { code?: number }).code;
      // The customer blocked the bot or deleted the chat: stop sending to it.
      if (code === 403 || code === 400)
        await prisma.telegramLink
          .updateMany({ where: { chatId: link.chatId }, data: { notify: false } })
          .catch(() => {});
      else console.error("[telegram] customer notification failed", code ?? "");
    }
  }
  return sent;
}

/** Polls for new notifications every 15 seconds. Returns a stop function. */
export function startCustomerNotifications(telegram: Telegram): () => void {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await sendCustomerNotifications(telegram);
    } catch (error) {
      console.error("[telegram] customer notifications paused", (error as Error).name);
    } finally {
      running = false;
    }
  }, 15_000);
  timer.unref?.();
  return () => clearInterval(timer);
}
