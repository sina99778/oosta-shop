// Read-only admin reports rendered as plain chat text.
import { env } from "../config/env";
import { prisma } from "../lib/prisma";
import { getStats, listTickets } from "../modules/admin/admin.service";
import { funnelStepLabels, getVisitStats } from "../modules/analytics/analytics.service";
import { readBluPollStatus } from "../modules/orders/blu-poll-status";
import { countryFlag, displayMoney, fmtAmount, tehranDateTime } from "./format";
import { telegramStatus } from "./runtime";

export async function bluStatusMessage(): Promise<string> {
  const { state, checkedAt } = await readBluPollStatus();
  const labels: Record<string, string> = {
    disabled: "جمع‌آوری وضعیت تنظیم نشده",
    waiting: "در انتظار اولین بررسی",
    idle: "رسیدی در صف بررسی نیست",
    matched: "آخرین بررسی، واریز مطابق رسید پیدا کرد",
    pending: "هنوز واریزی مطابق رسید پیدا نشده",
    review: "آخرین نتیجه نیاز به بررسی مدیر دارد",
    enrollmentRequired: "ورود مجدد به بلو لازم است",
    unavailable: "وضعیت بررسی در دسترس نیست",
    stale: "بیش از ۱۰ دقیقه از آخرین بررسی گذشته",
  };
  const lines = [
    "💳 وضعیت بلو",
    `تأیید خودکار: ${env.BLU_AUTO_APPROVE_ENABLED ? "روشن" : "خاموش"}`,
    `بررسی رسید: ${labels[state] ?? labels.unavailable}`,
  ];
  if (checkedAt)
    lines.push(`آخرین بررسی به وقت تهران: ${tehranDateTime.format(new Date(checkedAt))}`);
  return lines.join("\n");
}

export async function visitsMessage(): Promise<string> {
  const s = await getVisitStats();
  const range = (label: string, r: { views: number; visitors: number }) =>
    `${label}: ${fmtAmount(r.views)} بازدید · ${fmtAmount(r.visitors)} نفر`;
  const lines = [
    "📈 آمار بازدید سایت",
    "",
    range("امروز", s.today),
    range("۷ روز اخیر", s.week),
    range("۳۰ روز اخیر", s.month),
  ];
  if (s.daily.length > 0) {
    lines.push("", "📅 روز به روز");
    for (const d of s.daily)
      lines.push(`${d.day} · ${fmtAmount(d.views)} بازدید · ${fmtAmount(d.visitors)} نفر`);
  }
  if (s.countriesMonth.length > 0) {
    lines.push("", "🌍 کشورها در ۳۰ روز اخیر");
    for (const c of s.countriesMonth) {
      lines.push(
        `${countryFlag(c.country)} ${c.country === "??" ? "نامشخص" : c.country} · ${fmtAmount(c.views)}`,
      );
    }
  }
  if (s.stepsWeek.length) {
    lines.push("", "🛒 از انتخاب تا پرداخت در ۷ روز اخیر");
    const counts = new Map(s.stepsWeek.map(({ step, count }) => [step, count]));
    for (const [step, label] of Object.entries(funnelStepLabels))
      lines.push(`${label}: ${fmtAmount(counts.get(step) ?? 0)}`);
  }
  if (s.month.views === 0) {
    lines.push("", "در ۳۰ روز اخیر بازدیدی ثبت نشده است.");
  }
  return lines.join("\n");
}

export async function statsMessage(): Promise<string> {
  const s = await getStats();
  const money = (amount: number) => {
    const shown = displayMoney(amount, s.currency);
    return `${fmtAmount(Math.round(shown.amount))} ${shown.currency}`;
  };
  const lines = [
    "📊 آمار فروش",
    "",
    `💰 درآمد کل: ${money(s.revenueTotal)}`,
    `📆 ۳۰ روز اخیر: ${money(s.revenue30)}`,
    `✅ سفارش موفق: ${fmtAmount(s.paidOrders)} از ${fmtAmount(s.totalOrders)}`,
    `🧾 منتظر بررسی رسید: ${fmtAmount(s.pendingReview)}`,
    `👤 مشتری: ${fmtAmount(s.customers)}`,
  ];
  if (s.salesByDay.length > 0) {
    lines.push("", "📅 هفت روز اخیر");
    for (const d of s.salesByDay.slice(-7)) {
      lines.push(`${d.day} · ${fmtAmount(d.count)} سفارش · ${money(d.revenue)}`);
    }
  }
  if (s.topProducts.length > 0) {
    lines.push("", "🏆 پرفروش‌ها");
    for (const p of s.topProducts) lines.push(`• ${p.name} · ${fmtAmount(p.unitsSold)} فروش`);
  }
  if (s.lowStock.length > 0) {
    lines.push("", "⚠️ موجودی رو به اتمام");
    for (const p of s.lowStock) lines.push(`• ${p.name} · ${fmtAmount(p.stock)} عدد`);
  }
  return lines.join("\n");
}

const orderStatus = {
  PAID: "✅ تحویل‌شده",
  PENDING: "🕒 در انتظار پرداخت",
  PENDING_REVIEW: "🧾 در انتظار بررسی رسید",
  PAID_PENDING_FULFILLMENT: "📦 پرداخت شده، در انتظار تحویل",
  FAILED: "❌ پرداخت ناموفق",
  REJECTED: "🚫 رسید رد شده",
  REFUNDED: "↩️ سفارش بازگشت داده شده",
  EXPIRED: "⌛ مهلت گذشته",
};

export const orderStatusLabel = (status: string) =>
  orderStatus[status as keyof typeof orderStatus] ?? status;

export async function ordersMessage(): Promise<string> {
  const orders = await prisma.order.findMany({
    take: 8,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      paymentStatus: true,
      totalAmount: true,
      currency: true,
      items: {
        take: 3,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { quantity: true, product: { select: { name: true } } },
      },
    },
  });
  if (orders.length === 0) return "🧾 سفارش‌های اخیر\n\nهنوز سفارشی ثبت نشده.";
  const money = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 3 });
  const lines = orders.map((order) => {
    const { amount, currency } = displayMoney(Number(order.totalAmount), order.currency);
    const products = order.items.slice(0, 2).map(({ product, quantity }) => {
      const name = product.name.replace(/\s+/g, " ").trim().slice(0, 80);
      return `${name} × ${fmtAmount(quantity)}`;
    });
    if (order.items.length > 2) products.push("و موارد دیگر");
    const summary = `${orderStatus[order.paymentStatus]} · #${order.id.slice(-8)} · ${money.format(amount)} ${currency}`;
    return products.length ? `${summary}\n${products.join("، ")}` : summary;
  });
  return `🧾 ${fmtAmount(orders.length)} سفارش اخیر\n\n${lines.join("\n\n")}`;
}

export async function ticketsMessage(): Promise<string> {
  const { items, openCount } = await listTickets({ status: "OPEN", page: 1, pageSize: 10 });
  if (items.length === 0) return "🎫 تیکت‌های باز\n\n✅ تیکت بازی وجود ندارد.";
  const lines = items.map((t) =>
    t.user
      ? `#${t.id.slice(-8)} · ${t.subject}\n${t.user.name} · ${fmtAmount(t.messageCount)} پیام`
      : `#${t.id.slice(-8)} · تیکت مهمان (پاسخ از پنل سایت)`,
  );
  return [
    "🎫 تیکت‌های باز",
    openCount > items.length
      ? `${fmtAmount(openCount)} تیکت باز، ${fmtAmount(items.length)} مورد اخیر:`
      : `${fmtAmount(openCount)} تیکت باز:`,
    "",
    lines.join("\n\n"),
    "",
    "💬 برای پاسخ به دستیار بنویس، مثلاً: «تیکت #xxxxxxxx را بخوان و جواب بده»",
  ].join("\n");
}

const pollerLabels: Record<string, string> = {
  running: "فعال ✅",
  starting: "در حال اتصال",
  retrying: "قطع موقت، در حال تلاش دوباره ⚠️",
  conflict: "تداخل با نمونهٔ دیگر ربات (409) ⚠️",
  unauthorized: "توکن ربات پذیرفته نشد ❌",
  stopped: "متوقف",
  idle: "شروع نشده",
  sendOnly: "فقط ارسال (نسخهٔ جایگزین)",
  disabled: "غیرفعال",
};

export function botStatusMessage(): string {
  const s = telegramStatus();
  const lines = ["🩺 وضعیت ربات", `دریافت پیام: ${pollerLabels[s.state] ?? s.state}`];
  if (s.lastPollAt)
    lines.push(`آخرین ارتباط موفق: ${tehranDateTime.format(new Date(s.lastPollAt))}`);
  if (s.failures) lines.push(`تلاش ناموفق پشت سر هم: ${fmtAmount(s.failures)}`);
  if (s.lastError) lines.push(`آخرین خطا: ${s.lastError}`);
  lines.push(`کل قطعی‌ها از آخرین راه‌اندازی: ${fmtAmount(s.retries)}`);
  lines.push(`پیام‌های در حال پردازش: ${fmtAmount(s.pending)}`);
  return lines.join("\n");
}
