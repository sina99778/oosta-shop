import { Markup, type Context, type Telegraf } from "telegraf";
import { env } from "../config/env";
import { prisma } from "./prisma";
import { getAdminQueues } from "../modules/admin/admin.service";
import { manualSupplierPendingCount } from "../modules/suppliers/manual-admin";
import { clearGuide } from "./telegram-advisor";

const groups = {
  sales: {
    title: "سفارش و پرداخت",
    pages: [
      ["سفارش‌ها", "orders"],
      ["رسیدها", "receipts"],
      ["فاکتور ارزی", "invoices"],
      ["بازپرداخت", "refunds"],
      ["سفارش تأمین‌کننده", "orders#supplier-orders"],
      ["تیکت‌ها", "tickets"],
    ],
  },
  store: {
    title: "محصول و مشتری",
    pages: [
      ["محصولات و موجودی", "products"],
      ["افزودن محصول", "products/new"],
      ["تأمین‌کننده‌ها", "suppliers"],
      ["کد تخفیف", "discount-codes"],
      ["کاربران", "users"],
      ["همکاری در فروش", "resellers"],
      ["نظرات", "reviews"],
    ],
  },
  growth: {
    title: "گزارش و محتوا",
    pages: [
      ["داشبورد", "dashboard"],
      ["بازدید سایت", "visits"],
      ["مرکز سئو", "seo"],
      ["مجله", "blog"],
      ["مقاله جدید", "blog/new"],
    ],
  },
  system: {
    title: "تنظیمات و امنیت",
    pages: [
      ["تنظیمات", "settings"],
      ["کلیدهای API", "api-keys"],
      ["گزارش حسابرسی", "audit-logs"],
    ],
  },
} as const;
type Group = keyof typeof groups;
const cb = Markup.button.callback;
const number = (n: number) => n.toLocaleString("fa-IR");
const home = cb("مدیریت اوستا", "desk:home");
const queue = cb("📋 کارهای باز", "desk:queue");
const back = [home, cb("ابزارهای ربات", "desk:tools")];
function page(label: string, path: string, external = false) {
  const url = new URL("/fa/admin" + (path ? "/" + path : ""), env.WEB_BASE_URL);
  return external || url.protocol !== "https:"
    ? Markup.button.url(label, url.href)
    : Markup.button.webApp(label, url.href);
}
function pairs<T>(buttons: T[]) {
  const rows: T[][] = [];
  for (let i = 0; i < buttons.length; i += 2) rows.push(buttons.slice(i, i + 2));
  return rows;
}
function render(
  ctx: Context,
  title: string,
  rows: Array<Array<ReturnType<typeof page> | ReturnType<typeof cb>>>,
) {
  return ctx.reply(title, { ...Markup.inlineKeyboard(rows), protect_content: true });
}
export function workspace(ctx: Context) {
  return render(
    ctx,
    "مدیریت اوستا\nبرای بررسی سریع، کارهای باز را ببین. برای ویرایش یا تأیید، وارد حساب مدیر سایت شو.\nاگر پنل داخل تلگرام باز نشد، /panel را بزن.",
    [
      [queue, cb("ابزارهای ربات", "desk:tools")],
      ...pairs(Object.entries(groups).map(([key, g]) => cb(g.title, "desk:" + key))),
      [page("باز کردن پنل کامل", "")],
    ],
  );
}
function browser(ctx: Context) {
  return render(ctx, "پنل مدیریت در مرورگر · ورود مدیر لازم است", [
    [page("نمای کلی", "", true)],
    ...Object.values(groups).flatMap((g) =>
      pairs(g.pages.map(([title, path]) => page(title, path, true))),
    ),
    [home],
  ]);
}
const quick = {
  sales: [
    [cb("سفارش‌های اخیر", "desk:orders:0"), cb("منتظر تحویل", "desk:waiting:0")],
    [cb("تیکت‌های باز", "desk:tickets:0"), cb("بررسی رسیدها", "receipts")],
    [cb("وضعیت بلو", "blu_status"), cb("تاریخچه رسیدها", "receipts_history")],
  ],
  store: [[cb("مرور محصولات", "desk:products:0"), cb("کاربران جدید", "desk:users:0")]],
  growth: [
    [cb("فروش", "stats"), cb("آمار بازدید", "visits")],
    [cb("مرور مقاله‌ها", "desk:blog:0")],
  ],
  system: [[cb("درگاه‌ها", "gateways"), cb("مدل‌ها", "models")]],
};
function section(ctx: Context, key: Group) {
  const g = groups[key];
  return render(
    ctx,
    g.title + "\nدکمه‌های اول در چت کار می‌کنند. با دکمه‌های ↗ فرم کامل پنل را باز کن.",
    [...quick[key], ...pairs(g.pages.map(([label, path]) => page("↗ " + label, path))), back],
  );
}

export async function adminInbox(ctx: Context) {
  const [q, s, waiting] = await Promise.all([
    getAdminQueues(),
    manualSupplierPendingCount(),
    prisma.order.count({ where: { paymentStatus: "PAID_PENDING_FULFILLMENT" } }),
  ]);
  const tasks: [string, number, string][] = [
    ["منتظر تحویل", waiting, "orders"],
    ["سفارش در انتظار بررسی رسید", q.receiptsPending, "receipts"],
    ["تیکت باز", q.ticketsOpen, "tickets"],
    ["فاکتور نیازمند اقدام", q.invoicesAction, "invoices"],
    ["شارژ در انتظار بررسی", q.topupsPending, "resellers"],
    ["نظر در انتظار تأیید", q.reviewsPending, "reviews"],
    ["پیگیری تأمین‌کننده", s.count, "orders#supplier-orders"],
  ];
  const active = tasks.filter(([, n]) => n > 0);
  return render(
    ctx,
    [
      "📋 کارهای باز",
      ...tasks.map(([label, n]) => label + ": " + number(n)),
      active.length ? "هر دکمه، بخش مربوط را در پنل باز می‌کند." : "در این صف‌ها کاری باقی نمانده.",
    ].join("\n"),
    [
      ...pairs(active.map(([label, n, path]) => page(label + " (" + number(n) + ")", path))),
      [cb("تیکت‌ها در چت", "desk:tickets:0"), cb("رسیدها در چت", "receipts")],
      [cb("تازه‌سازی", "desk:queue"), home],
    ],
  );
}

const lists = {
  orders: "سفارش‌های اخیر",
  waiting: "منتظر تحویل",
  tickets: "تیکت‌های باز",
  products: "محصولات",
  blog: "مقاله‌ها",
  users: "کاربران جدید",
};
type List = keyof typeof lists;
const size = 6;
const statuses = {
  PAID: "پرداخت شده",
  PENDING: "منتظر پرداخت",
  PENDING_REVIEW: "بررسی رسید",
  PAID_PENDING_FULFILLMENT: "منتظر تحویل",
  FAILED: "ناموفق",
  REJECTED: "رد شده",
  REFUNDED: "بازپرداخت",
  EXPIRED: "منقضی",
};
async function records(key: List, index: number) {
  const args = {
    skip: index * size,
    take: size + 1,
    orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }],
  };
  switch (key) {
    case "orders":
    case "waiting":
      return (
        await prisma.order.findMany({
          ...args,
          where: key === "waiting" ? { paymentStatus: "PAID_PENDING_FULFILLMENT" } : undefined,
          select: { id: true, paymentStatus: true },
        })
      ).map((x) => ({ id: x.id, label: statuses[x.paymentStatus] }));
    case "tickets":
      return (
        await prisma.ticket.findMany({
          ...args,
          where: { status: "OPEN" },
          select: { id: true, updatedAt: true },
          orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        })
      ).map((x) => ({
        id: x.id,
        label:
          "آخرین فعالیت " + x.updatedAt.toLocaleDateString("fa-IR", { timeZone: "Asia/Tehran" }),
      }));
    case "products":
      return (
        await prisma.product.findMany({ ...args, select: { id: true, name: true, isActive: true } })
      ).map((x) => ({ id: x.id, label: (x.isActive ? "" : "غیرفعال · ") + x.name }));
    case "blog":
      return (
        await prisma.blogPost.findMany({ ...args, select: { id: true, title: true, status: true } })
      ).map((x) => ({
        id: x.id,
        label: (x.status === "DRAFT" ? "پیش‌نویس · " : "منتشرشده · ") + x.title,
      }));
    case "users":
      return (
        await prisma.user.findMany({
          ...args,
          select: { id: true, role: true, suspendedAt: true, resellerEnabled: true },
        })
      ).map((x) => ({
        id: x.id,
        label: x.suspendedAt
          ? "تعلیق‌شده"
          : x.role === "ADMIN"
            ? "مدیر"
            : x.resellerEnabled
              ? "همکار"
              : "کاربر",
      }));
  }
}
async function list(ctx: Context, key: List, index: number) {
  const path = key === "waiting" ? "orders" : key;
  const items = await records(key, index);
  const nav = [];
  if (index > 0) nav.push(cb("قبلی", "desk:" + key + ":" + (index - 1)));
  if (items.length > size && index < 99) nav.push(cb("بعدی", "desk:" + key + ":" + (index + 1)));
  return render(
    ctx,
    lists[key] +
      " · صفحه " +
      number(index + 1) +
      (items.length
        ? "\nبرای دیدن جزئیات در پنل، مورد را انتخاب کن."
        : "\nموردی در این صفحه نیست."),
    [
      ...items
        .slice(0, size)
        .map((x) => [
          page(
            "#" + x.id.slice(-8) + " · " + x.label.replace(/\s+/g, " ").slice(0, 40),
            path + "/" + encodeURIComponent(x.id),
          ),
        ]),
      ...(nav.length ? [nav] : []),
      [page("فهرست کامل", path), queue],
      back,
    ],
  );
}

// Register only behind the private administrator and maintenance guards.
export function registerAdminDesk(
  bot: Telegraf,
  tools: () => ReturnType<typeof Markup.inlineKeyboard>,
) {
  bot.command("admin", workspace);
  bot.command("panel", browser);
  bot.action(
    /^desk:(home|tools|queue|sales|store|growth|system|(?:orders|waiting|tickets|products|blog|users):\d{1,2})$/,
    async (ctx) => {
      await ctx.answerCbQuery();
      clearGuide(ctx.from.id);
      const [key, n] = ctx.match[1]!.split(":");
      if (key === "home") return workspace(ctx);
      if (key === "tools") return ctx.reply("ابزارهای مدیریت اوستا", tools());
      if (key === "queue") return adminInbox(ctx);
      if (n !== undefined) return list(ctx, key as List, Number(n));
      return section(ctx, key as Group);
    },
  );
}
