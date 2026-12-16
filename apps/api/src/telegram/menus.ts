import { Markup } from "telegraf";

// The persistent keyboard: three everyday entries. Everything else lives in
// the main menu screen.
export const shortcuts = {
  home: "🏠 منو",
  today: "📋 کارهای باز",
  receipts: "📥 رسیدهای در انتظار",
};

// Buttons from the previous keyboard layout stay understood, so a keyboard
// already shown on a phone keeps working until /start replaces it.
export const legacyShortcuts = {
  desk: "🏪 مدیریت سایت",
  shop: "🔗 لینک محصول",
  orders: "🧾 سفارش‌های اخیر",
  blu: "💳 وضعیت بلو",
  tools: "⚙️ همه ابزارها",
};

const all = new Set([...Object.values(shortcuts), ...Object.values(legacyShortcuts)]);
export const isShortcut = (text: string) => all.has(text);

export const quickKeyboard = Markup.keyboard([
  [shortcuts.home, shortcuts.today, shortcuts.receipts],
])
  .resize()
  .persistent();

/** Attached to standalone notices: one way back to the main menu. */
export function mainMenu() {
  return Markup.inlineKeyboard([[Markup.button.callback("🏠 منوی اصلی", "desk:home")]]);
}
