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
import { renewalEmailPrefix, renewalReminderDetails } from "../modules/orders/renewals";
import { oneLine } from "./format";
import { cb, esc, styled, type Row } from "./ui";

const batch = 20;
const tehranDate = new Intl.DateTimeFormat("fa-IR", { dateStyle: "long", timeZone: "Asia/Tehran" });
const maxAgeMs = 2 * 24 * 60 * 60_000;
// Same shape as the paths the site writes (order, ticket, product plan, dashboard).
const safeHref = /^\/(?:fa|en)\/[A-Za-z0-9/_-]{0,200}(?:\?plan=[A-Za-z0-9_-]{1,100})?$/;

type Notice = {
  userId: string;
  kind: string;
  key: string;
  title: string;
  body: string;
  href: string;
};

/** The Telegram text and buttons for a notification, or null to skip it. */
async function render(row: Notice, now: Date): Promise<{ text: string; rows: Row[] } | null> {
  if (row.kind === "SUBSCRIPTION_RENEWAL" && row.key.startsWith(renewalEmailPrefix)) {
    // Read at send time: a refunded order or a plan that can no longer be renewed
    // gets no reminder. Only the customer's own order item is read.
    const item = await renewalReminderDetails(
      row.key.slice(renewalEmailPrefix.length),
      row.userId,
      now,
    );
    if (!item || !/^[A-Za-z0-9_-]{1,64}$/.test(item.orderId + item.itemId)) return null;
    const days = item.daysRemaining.toLocaleString("fa-IR");
    return {
      text: [
        "🔄 <b>یادآوری تمدید اشتراک</b>",
        "",
        "📦 " + esc(oneLine(item.product, 80)) + " · " + esc(oneLine(item.plan, 60)),
        "⌛ حدود <b>" + days + " روز</b> دیگر تمام می‌شود",
        "📅 پایان تقریبی: " + esc(tehranDate.format(item.estimatedEndAt)),
        "",
        "برای اینکه سرویست قطع نشود، همین حالا تمدیدش کن؛ پرداخت از درگاه‌های امن سایت انجام می‌شود.",
      ].join("\n"),
      rows: [
        [
          styled(
            Markup.button.url(
              "🔄 تمدید اشتراک",
              siteUrl(`/fa/dashboard/orders/${item.orderId}`, "bot-renewal") +
                `#renew-${item.itemId}`,
            ),
            "success",
          ),
        ],
        [cb("📦 سفارش‌های من", "me:orders")],
      ],
    };
  }
  return {
    text: "🔔 <b>" + esc(oneLine(row.title, 120)) + "</b>\n" + esc(oneLine(row.body, 300)),
    rows: safeHref.test(row.href)
      ? [[styled(Markup.button.url("مشاهده در سایت", siteUrl(row.href, "bot-notify")), "primary")]]
      : [],
  };
}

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
      userId: true,
      kind: true,
      key: true,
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
    // A failed lookup skips this copy only; the site notification remains.
    const message = await render(row, now).catch(() => null);
    if (!message) continue;
    const { text, rows } = message;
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
