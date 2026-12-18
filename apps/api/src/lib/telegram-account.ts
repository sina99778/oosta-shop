// The customer's own Oosta account inside the bot: linking, latest orders and
// Telegram notifications.
//
// The account always comes from the link of the chat that tapped (ctx.from in
// a private chat), never from button data, so one customer cannot see another
// customer's orders. Order details and delivery data stay on the site.
//
// Callback data:
//   me:home                 account screen (or how to link)
//   me:orders               latest orders
//   me:n:on | me:n:off      Telegram notifications
//   me:unlink → me:unlinkok disconnect this chat
// Text: /start link_<code>  link the chat (code from the dashboard)
import { Markup, type Context } from "telegraf";
import {
  consumeLinkToken,
  linkedAccount,
  recentOrders,
  setNotify,
  unlink,
  type LinkResult,
} from "../modules/auth/telegram-link";
import { displayMoney, fmtAmount, oneLine, tehranDateTime } from "../telegram/format";
import { orderStatusLabel } from "../telegram/reports";
import { cb, esc, show, styled, toast, type Row, type Screen } from "../telegram/ui";
import { siteUrl } from "./telegram-site";

type Account = { userId: string; notify: boolean; name: string };
type Order = Awaited<ReturnType<typeof recentOrders>>[number];
export type AccountSource = {
  linked(chatId: number): Promise<Account | null>;
  link(token: string, chatId: number, username?: string): Promise<LinkResult>;
  orders(userId: string): Promise<Order[]>;
  notify(userId: string, on: boolean): Promise<void>;
  unlink(userId: string): Promise<void>;
};
export const defaultAccountSource: AccountSource = {
  linked: linkedAccount,
  link: consumeLinkToken,
  orders: recentOrders,
  notify: setNotify,
  unlink,
};
let source = defaultAccountSource;
/** Tests use a fake source instead of the database. */
export function useAccountSource(next: AccountSource) {
  source = next;
}

export const accountButton = cb("👤 حساب و سفارش‌های من", "me:home");
export const isAccountData = (text: string) =>
  /^me:(?:home|orders|n:on|n:off|unlink|unlinkok)$/.test(text) || /^\/start\s+link_/.test(text);

const page = (path: string, campaign: string) => siteUrl("/fa" + path, campaign);
const url = (label: string, path: string, campaign: string, style?: "primary" | "success") =>
  styled(Markup.button.url(label, page(path, campaign)), style);
const menuRow: Row = [cb("🏠 منو", "shop:menu")];
const safeId = /^[A-Za-z0-9_-]{1,64}$/;

const notLinked = (note?: string): Screen => ({
  text: [
    ...(note ? [note, ""] : []),
    "👤 <b>حساب اوستا در تلگرام</b>",
    "با وصل کردن حسابت، سفارش‌هایت را همین‌جا می‌بینی و خبر تحویل سفارش و پاسخ پشتیبانی را در تلگرام می‌گیری.",
    "",
    "۱. وارد حسابت در سایت شو و به «امنیت حساب» برو.",
    "۲. «اتصال به تلگرام» را بزن؛ ربات باز می‌شود و حساب خودکار وصل می‌شود.",
  ].join("\n"),
  rows: [[url("🔗 اتصال حساب در سایت", "/dashboard/security", "bot-link", "primary")], menuRow],
});

const home = (account: Account, note?: string): Screen => ({
  text: [
    ...(note ? [note, ""] : []),
    "👤 <b>" + esc(account.name) + "</b>",
    "حساب اوستا به این تلگرام وصل است.",
    "🔔 اعلان سفارش و پشتیبانی: " + (account.notify ? "روشن" : "خاموش"),
  ].join("\n"),
  rows: [
    [cb("📦 سفارش‌های من", "me:orders", "primary")],
    [
      account.notify
        ? cb("🔕 خاموش کردن اعلان‌ها", "me:n:off")
        : cb("🔔 روشن کردن اعلان‌ها", "me:n:on", "success"),
    ],
    [url("🌐 داشبورد سایت", "/dashboard", "bot-account"), cb("✂️ قطع اتصال", "me:unlink")],
    menuRow,
  ],
});

function orderLabel(order: Order) {
  const name = oneLine(order.products[0] || "سفارش", 100);
  const chars = Array.from(name);
  const label = chars.length > 23 ? chars.slice(0, 22).join("").trimEnd() + "…" : name;
  return `🧾 ${label}${order.products.length > 1 ? " و بیشتر" : ""} · #${order.id.slice(-8)}`;
}

function ordersScreen(orders: Order[]): Screen {
  if (!orders.length)
    return {
      text: "📦 <b>سفارش‌های من</b>\nهنوز سفارشی ثبت نکرده‌ای.",
      rows: [
        [url("🛍 همهٔ محصولات", "/products", "bot-orders", "primary")],
        [cb("« بازگشت", "me:home")],
      ],
    };
  const lines = orders.map((order) => {
    const money = displayMoney(order.total, order.currency);
    return [
      "🧾 <b>" +
        esc(oneLine(order.products.join("، ") || "سفارش", 180)) +
        "</b> · <code>#" +
        esc(order.id.slice(-8)) +
        "</code>",
      "   " +
        tehranDateTime.format(order.createdAt) +
        " · " +
        fmtAmount(money.amount) +
        " " +
        esc(money.currency),
      "   " + esc(orderStatusLabel(order.status)),
    ].join("\n");
  });
  const buttons = orders
    .filter((order) => safeId.test(order.id))
    .slice(0, 6)
    .map((order) => url(orderLabel(order), "/dashboard/orders/" + order.id, "bot-orders"));
  const rows: Row[] = buttons.map((button) => [button]);
  return {
    text: ["📦 <b>سفارش‌های اخیر من</b>", "", ...lines.flatMap((l, i) => (i ? ["", l] : [l]))].join(
      "\n",
    ),
    rows: [
      ...rows,
      [url("📋 همهٔ سفارش‌ها در سایت", "/dashboard/orders", "bot-orders")],
      [cb("« بازگشت", "me:home"), ...menuRow],
    ],
  };
}

/** Handles me:* buttons and /start link_<code>. Private chats only. */
export async function account(ctx: Context, text: string): Promise<void> {
  const chatId = ctx.chat?.type === "private" ? ctx.from?.id : undefined;
  if (!chatId) return;
  try {
    const start = /^\/start\s+link_(\S*)$/.exec(text);
    if (start) {
      const result = await source.link(start[1]!, chatId, ctx.from?.username);
      const linked = result.ok ? await source.linked(chatId) : null;
      await show(
        ctx,
        linked
          ? home(
              linked,
              "✅ حسابت وصل شد. از این به بعد خبر سفارش‌ها و پاسخ پشتیبانی را همین‌جا می‌گیری.",
            )
          : notLinked(
              "⚠️ این لینک اتصال نامعتبر است یا منقضی شده. از داشبورد سایت یک لینک تازه بگیر.",
            ),
        true,
      );
      return;
    }
    const linked = await source.linked(chatId);
    if (!linked) {
      await toast(ctx);
      await show(ctx, notLinked());
      return;
    }
    if (text === "me:orders") {
      await toast(ctx);
      await show(ctx, ordersScreen(await source.orders(linked.userId)));
    } else if (text === "me:n:on" || text === "me:n:off") {
      const on = text === "me:n:on";
      await source.notify(linked.userId, on);
      await toast(ctx, on ? "اعلان‌ها روشن شد" : "اعلان‌ها خاموش شد");
      await show(ctx, home({ ...linked, notify: on }));
    } else if (text === "me:unlink") {
      await toast(ctx);
      await show(ctx, {
        text: "✂️ اتصال حساب اوستا از این تلگرام قطع شود؟ بعداً می‌توانی دوباره از داشبورد وصلش کنی.",
        rows: [[cb("✅ بله، قطع کن", "me:unlinkok", "danger"), cb("↩ انصراف", "me:home")]],
      });
    } else if (text === "me:unlinkok") {
      await source.unlink(linked.userId);
      await toast(ctx, "اتصال قطع شد");
      await show(ctx, notLinked("✂️ اتصال قطع شد."));
    } else {
      await toast(ctx);
      await show(ctx, home(linked));
    }
  } catch {
    await toast(ctx);
    await show(ctx, {
      text: "⚠️ اطلاعات حساب الان در دسترس نیست. کمی بعد دوباره امتحان کن.",
      rows: [[cb("🔄 دوباره", "me:home")], menuRow],
    });
  }
}
