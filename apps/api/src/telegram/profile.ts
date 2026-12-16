// The bot's public profile: description shown before /start, command lists
// and the menu button beside the message box. Customers get a "Shop" button
// that opens the store inside Telegram; the admin gets the admin panel.
// Applied once per start; failures are logged and never stop the bot.
import type { Telegram } from "telegraf";
import { env } from "../config/env";
import { siteUrl } from "../lib/telegram-site";

const description = () =>
  [
    "🛍 فروشگاه اوستا: اشتراک ChatGPT، Gemini، Claude و ابزارهای هوش مصنوعی",
    "",
    "🔎 اسم محصول را بفرست تا قیمت روز و لینک خرید را بگیری",
    "🧭 با راهنمای خرید، بر اساس نیاز و بودجه انتخاب کن",
    "📦 سفارش‌ها و پشتیبانی در سایت " + new URL(siteUrl("/")).host,
  ].join("\n");

export async function configureProfile(telegram: Telegram, adminId: number): Promise<void> {
  const admin = new URL("/fa/admin", env.WEB_BASE_URL);
  const steps: [string, () => Promise<unknown>][] = [
    ["description", () => telegram.setMyDescription(description())],
    [
      "short description",
      () => telegram.setMyShortDescription("اشتراک هوش مصنوعی با تحویل سریع و پشتیبانی فارسی"),
    ],
    [
      "commands",
      () =>
        telegram.setMyCommands([
          { command: "start", description: "منوی فروشگاه" },
          { command: "search", description: "جست‌وجوی محصول، مثلاً /search جمنای" },
          { command: "guide", description: "راهنمای خرید بر اساس بودجه" },
        ]),
    ],
    [
      "admin commands",
      () =>
        telegram.setMyCommands(
          [
            { command: "menu", description: "منوی مدیریت" },
            { command: "today", description: "کارهای باز" },
            { command: "status", description: "وضعیت ربات" },
            { command: "link", description: "لینک محصول برای مشتری" },
            { command: "emoji", description: "ایموجی‌های پریمیوم ربات" },
            { command: "panel", description: "پنل در مرورگر" },
            { command: "start", description: "نمایش دوبارهٔ میان‌برها" },
          ],
          { scope: { type: "chat", chat_id: adminId } },
        ),
    ],
    [
      "menu button",
      () =>
        telegram.setChatMenuButton({
          menuButton: {
            type: "web_app",
            text: "🛍 فروشگاه",
            web_app: { url: siteUrl("/fa/products", "bot-menu-button") },
          },
        }),
    ],
    [
      "admin menu button",
      () =>
        telegram.setChatMenuButton({
          chatId: adminId,
          menuButton:
            admin.protocol === "https:"
              ? { type: "web_app", text: "🛠 پنل", web_app: { url: admin.href } }
              : { type: "commands" },
        }),
    ],
  ];
  for (const [name, run] of steps) {
    try {
      await run();
    } catch {
      console.error(`[telegram] profile ${name} not applied`);
    }
  }
}
