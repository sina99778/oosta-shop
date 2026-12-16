import { Markup } from "telegraf";
import { guide } from "../lib/telegram-advisor";

export const shortcuts = {
  desk: "🏪 مدیریت سایت",
  today: "📋 کارهای باز",
  shop: "🔗 لینک محصول",
  orders: "🧾 سفارش‌های اخیر",
  blu: "💳 وضعیت بلو",
  receipts: "📥 رسیدهای در انتظار",
  tools: "⚙️ همه ابزارها",
};

export const isShortcut = (text: string) => Object.values(shortcuts).includes(text);

export const quickKeyboard = Markup.keyboard([
  [shortcuts.desk],
  [shortcuts.today, shortcuts.shop],
  [shortcuts.orders, shortcuts.blu],
  [shortcuts.receipts, shortcuts.tools],
])
  .resize()
  .persistent();

export function mainMenu() {
  return Markup.inlineKeyboard([
    [Markup.button.callback("🏪 پنل کامل مدیریت", "desk:home"), guide],
    [
      Markup.button.callback("📊 آمار فروش", "stats"),
      Markup.button.callback(shortcuts.orders, "orders"),
    ],
    [Markup.button.callback(shortcuts.blu, "blu_status")],
    [
      Markup.button.callback(shortcuts.receipts, "receipts"),
      Markup.button.callback("🗂 تاریخچه رسیدها", "receipts_history"),
    ],
    [
      Markup.button.callback("🎫 تیکت‌های باز", "tickets"),
      Markup.button.callback("💳 درگاه‌ها", "gateways"),
    ],
    [
      Markup.button.callback("🧠 مدل‌ها", "models"),
      Markup.button.callback("📈 بازدیدها", "visits"),
    ],
    [
      Markup.button.callback("💾 بکاپ فوری", "backup"),
      Markup.button.callback("♻️ بازیابی", "restore"),
    ],
    [Markup.button.callback("🩺 وضعیت ربات", "bot_status")],
  ]);
}
