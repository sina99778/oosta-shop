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
import { privateReply } from "../lib/support-preview";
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
  // Resolve the batch in one owner-scoped query, without reading inventory or credentials.
  const deliveries = rows.flatMap((row) => {
    const id =
      row.kind === "ORDER_DELIVERED"
        ? /^\/(?:fa|en)\/dashboard\/orders\/([A-Za-z0-9_-]{1,100})$/.exec(row.href)?.[1]
        : undefined;
    return id ? [{ id, userId: row.userId }] : [];
  });
  const orders = deliveries.length
    ? await prisma.order.findMany({
        where: { OR: deliveries },
        select: {
          id: true,
          userId: true,
          items: {
            select: {
              product: { select: { name: true } },
              supplierFulfillment: { select: { id: true } },
            },
          },
        },
      })
    : [];
  let sent = 0;
  for (const row of rows) {
    const link = row.user.telegramLink;
    if (!link) continue;
    const claimed = await prisma.userNotification.updateMany({
      where: {
        id: row.id,
        telegramAt: null,
        user: {
          role: "USER",
          suspendedAt: null,
          telegramLink: {
            is: { chatId: link.chatId, linkedAt: link.linkedAt, notify: true },
          },
        },
      },
      data: { telegramAt: now },
    });
    if (!claimed.count || row.createdAt < link.linkedAt) continue;
    const chatId = Number(link.chatId);
    if (!Number.isSafeInteger(chatId)) continue;
    let body = oneLine(row.body, 300);
    let button = "مشاهده در سایت";
    let showLink = safeHref.test(row.href);
    if (row.kind === "ORDER_DELIVERED") {
      const order = orders.find(
        (o) =>
          o.userId === row.userId &&
          (row.href === "/fa/dashboard/orders/" + o.id ||
            row.href === "/en/dashboard/orders/" + o.id),
      );
      if (!order) showLink = false;
      else {
        const event = row.key.slice("ORDER_DELIVERED:".length);
        const items =
          event === order.id + ":internal"
            ? order.items.filter((item) => !item.supplierFulfillment)
            : order.items.length > 1 && event !== order.id
              ? order.items.filter((item) => item.supplierFulfillment?.id === event)
              : order.items;
        const names = [...new Set(items.map((item) => oneLine(item.product.name, 85)))];
        const products = names.slice(0, 3).join("، ") + (names.length > 3 ? " و بیشتر" : "");
        body = [products, "شماره سفارش #" + order.id.slice(-8), "", body].join("\n").trim();
        button = "مشاهده اطلاعات تحویل";
      }
    } else if (row.kind === "TICKET_REPLY") {
      // Older records contain the customer's unfiltered subject, not a staff preview.
      if (!row.key.startsWith("TICKET_REPLY:v2:")) body = privateReply;
      button = "مشاهده پاسخ و ادامه گفتگو";
    }
    const text = "🔔 <b>" + esc(oneLine(row.title, 120)) + "</b>\n" + esc(body);
    const rows = showLink
      ? [[styled(Markup.button.url(button, siteUrl(row.href, "bot-notify")), "primary")]]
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
