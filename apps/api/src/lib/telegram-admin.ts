// The admin chat's main menu, sections and read-only lists. Every screen is
// rendered with show(): a tapped button edits its own message in place.
import { Markup, type Context, type Telegraf } from "telegraf";
import { env } from "../config/env";
import { prisma } from "./prisma";
import { getAdminQueues } from "../modules/admin/admin.service";
import { manualSupplierPendingCount } from "../modules/suppliers/manual-admin";
import { clearGuide, guide } from "./telegram-advisor";
import { telegramStatus } from "../telegram/runtime";
import { cb, nav, pairs, show, type Row, type Screen } from "../telegram/ui";

const groups = {
  sales: {
    title: "🧾 سفارش و پرداخت",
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
    title: "🛍 محصول و مشتری",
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
    title: "📊 گزارش و محتوا",
    pages: [
      ["داشبورد", "dashboard"],
      ["بازدید سایت", "visits"],
      ["مرکز سئو", "seo"],
      ["مجله", "blog"],
      ["مقاله جدید", "blog/new"],
    ],
  },
  system: {
    title: "⚙️ سیستم و امنیت",
    pages: [
      ["تنظیمات", "settings"],
      ["کلیدهای API", "api-keys"],
      ["گزارش حسابرسی", "audit-logs"],
    ],
  },
} as const;
type Group = keyof typeof groups;
const number = (n: number) => n.toLocaleString("fa-IR");
const count = (n: number) => (n > 0 ? " (" + number(n) + ")" : "");

/** Admin panel page: opens inside Telegram as a web app when the site is https. */
function page(label: string, path: string, external = false) {
  const url = new URL("/fa/admin" + (path ? "/" + path : ""), env.WEB_BASE_URL);
  return external || url.protocol !== "https:"
    ? Markup.button.url(label, url.href)
    : Markup.button.webApp(label, url.href);
}

async function snapshot() {
  const [q, s, waiting] = await Promise.all([
    getAdminQueues(),
    manualSupplierPendingCount(),
    prisma.order.count({ where: { paymentStatus: "PAID_PENDING_FULFILLMENT" } }),
  ]);
  return { q, supplier: s.count, waiting };
}

const botHealth: Record<string, string> = {
  running: "🟢 ربات متصل است",
  starting: "🟡 ربات در حال اتصال",
  retrying: "🟠 اتصال ربات قطع شده، در حال تلاش",
  conflict: "🟠 نمونهٔ دیگری از ربات در حال اجراست",
  unauthorized: "🔴 توکن ربات پذیرفته نشد",
};

export async function homeScreen(): Promise<Screen> {
  // The menu never depends on the counters: if they fail, buttons still show.
  const counts = await snapshot().catch(() => null);
  const open = counts
    ? counts.waiting +
      counts.q.receiptsPending +
      counts.q.ticketsOpen +
      counts.q.invoicesAction +
      counts.q.topupsPending +
      counts.q.reviewsPending +
      counts.supplier
    : 0;
  const lines = ["🏠 <b>مدیریت اوستا</b>", ""];
  if (counts)
    lines.push(
      open ? "📌 " + number(open) + " کار باز" : "✅ همهٔ صف‌ها خالی است",
      "📥 رسید منتظر بررسی: " + number(counts.q.receiptsPending),
      "📦 منتظر تحویل: " + number(counts.waiting),
      "🎫 تیکت باز: " + number(counts.q.ticketsOpen),
    );
  else lines.push("⚠️ شمارش صف‌ها الان در دسترس نیست.");
  const health = botHealth[telegramStatus().state];
  if (health) lines.push("", health);
  return {
    text: lines.join("\n"),
    rows: [
      [
        cb("📋 کارهای باز" + count(open), "desk:queue"),
        cb(
          "📥 رسیدها" + count(counts?.q.receiptsPending ?? 0),
          "receipts",
          counts?.q.receiptsPending ? "primary" : undefined,
        ),
      ],
      [cb("🧾 سفارش و پرداخت", "desk:sales"), cb("🛍 محصول و مشتری", "desk:store")],
      [cb("📊 گزارش و محتوا", "desk:growth"), cb("⚙️ سیستم", "desk:system")],
      [page("🌐 پنل کامل سایت", "")],
      [cb("🔄 به‌روزرسانی", "desk:home")],
    ],
  };
}

export async function workspace(ctx: Context) {
  await show(ctx, await homeScreen());
}

function browser(ctx: Context) {
  return show(
    ctx,
    {
      text: "🌐 <b>پنل مدیریت در مرورگر</b>\nبرای باز کردن صفحه‌ها وارد حساب مدیر سایت شو.",
      rows: [
        [page("نمای کلی", "", true)],
        ...Object.values(groups).flatMap((g) =>
          pairs(g.pages.map(([title, path]) => page(title, path, true))),
        ),
        nav(),
      ],
    },
    true,
  );
}

// Buttons that work inside the chat, per section.
const quick: Record<Group, Row[]> = {
  sales: [
    [cb("🧾 سفارش‌های اخیر", "desk:orders:0"), cb("📦 منتظر تحویل", "desk:waiting:0")],
    [cb("📥 رسیدهای منتظر", "receipts"), cb("🗂 تاریخچهٔ رسیدها", "receipts_history")],
    [cb("🎫 تیکت‌های باز", "desk:tickets:0"), cb("💳 وضعیت بلو", "blu_status")],
    [cb("🏦 درگاه‌های پرداخت", "gateways")],
  ],
  store: [
    [cb("📦 محصولات", "desk:products:0"), cb("👤 کاربران جدید", "desk:users:0")],
    [guide, cb("🔗 لینک محصول برای مشتری", "desk:link")],
  ],
  growth: [
    [cb("📊 آمار فروش", "stats"), cb("📈 آمار بازدید", "visits")],
    [cb("📝 مقاله‌ها", "desk:blog:0")],
  ],
  system: [
    [cb("🩺 وضعیت ربات", "bot_status"), cb("🧠 مدل‌های هوش مصنوعی", "models")],
    [cb("💾 بکاپ", "backup_menu"), cb("🏦 درگاه‌های پرداخت", "gateways")],
    [cb("✨ ایموجی‌های پریمیوم", "emo:home")],
  ],
};

export const sectionOf: Record<string, [string, string]> = {
  sales: [groups.sales.title, "desk:sales"],
  store: [groups.store.title, "desk:store"],
  growth: [groups.growth.title, "desk:growth"],
  system: [groups.system.title, "desk:system"],
};

function sectionScreen(key: Group): Screen {
  const g = groups[key];
  return {
    text:
      "<b>" +
      g.title +
      "</b>\n\nدکمه‌های بالا همین‌جا در تلگرام کار می‌کنند. دکمه‌های ↗ صفحهٔ کامل پنل را باز می‌کنند.",
    rows: [
      ...quick[key],
      ...pairs(g.pages.map(([label, path]) => page("↗ " + label, path))),
      nav(),
    ],
  };
}

export async function adminInbox(ctx: Context) {
  const { q, supplier, waiting } = await snapshot();
  const tasks: [string, number, string][] = [
    ["📦 منتظر تحویل", waiting, "orders"],
    ["📥 رسید منتظر بررسی", q.receiptsPending, "receipts"],
    ["🎫 تیکت باز", q.ticketsOpen, "tickets"],
    ["🧾 فاکتور نیازمند اقدام", q.invoicesAction, "invoices"],
    ["💰 شارژ منتظر بررسی", q.topupsPending, "resellers"],
    ["⭐️ نظر منتظر تأیید", q.reviewsPending, "reviews"],
    ["🚚 پیگیری تأمین‌کننده", supplier, "orders#supplier-orders"],
  ];
  const active = tasks.filter(([, n]) => n > 0);
  await show(ctx, {
    text: [
      "📋 <b>کارهای باز</b>",
      "",
      ...(active.length
        ? active.map(([label, n]) => label + ": <b>" + number(n) + "</b>")
        : ["✅ در هیچ صفی کاری باقی نمانده."]),
    ].join("\n"),
    rows: [
      ...(q.receiptsPending ? [[cb("📥 بررسی رسیدها در چت", "receipts")]] : []),
      ...(q.ticketsOpen ? [[cb("🎫 تیکت‌ها در چت", "desk:tickets:0")]] : []),
      ...pairs(active.map(([label, n, path]) => page("↗ " + label + " " + number(n), path))),
      nav(undefined, [cb("🔄", "desk:queue")]),
    ],
  });
}

const lists = {
  orders: "🧾 سفارش‌های اخیر",
  waiting: "📦 منتظر تحویل",
  tickets: "🎫 تیکت‌های باز",
  products: "📦 محصولات",
  blog: "📝 مقاله‌ها",
  users: "👤 کاربران جدید",
};
type List = keyof typeof lists;
const listSection: Record<List, Group> = {
  orders: "sales",
  waiting: "sales",
  tickets: "sales",
  products: "store",
  users: "store",
  blog: "growth",
};
const size = 6;
const statuses = {
  PAID: "✅ پرداخت شده",
  PENDING: "🕒 منتظر پرداخت",
  PENDING_REVIEW: "🧾 بررسی رسید",
  PAID_PENDING_FULFILLMENT: "📦 منتظر تحویل",
  FAILED: "❌ ناموفق",
  REJECTED: "🚫 رد شده",
  REFUNDED: "↩️ بازپرداخت",
  EXPIRED: "⌛ منقضی",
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
      ).map((x) => ({ id: x.id, label: (x.isActive ? "" : "⏸ ") + x.name }));
    case "blog":
      return (
        await prisma.blogPost.findMany({ ...args, select: { id: true, title: true, status: true } })
      ).map((x) => ({
        id: x.id,
        label: (x.status === "DRAFT" ? "📝 " : "✅ ") + x.title,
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
          ? "⛔ تعلیق‌شده"
          : x.role === "ADMIN"
            ? "🛡 مدیر"
            : x.resellerEnabled
              ? "🤝 همکار"
              : "👤 کاربر",
      }));
  }
}
async function list(ctx: Context, key: List, index: number) {
  const path = key === "waiting" ? "orders" : key;
  const items = await records(key, index);
  const pager: Row = [];
  if (index > 0) pager.push(cb("› قبلی", "desk:" + key + ":" + (index - 1)));
  if (items.length > size && index < 99)
    pager.push(cb("بعدی ‹", "desk:" + key + ":" + (index + 1)));
  await show(ctx, {
    text:
      "<b>" +
      lists[key] +
      "</b> · صفحهٔ " +
      number(index + 1) +
      "\n\n" +
      (items.length ? "برای دیدن جزئیات، مورد را باز کن." : "موردی در این صفحه نیست."),
    rows: [
      ...items
        .slice(0, size)
        .map((x) => [
          key === "tickets"
            ? cb("#" + x.id.slice(-8) + " · " + x.label, "tv:" + x.id)
            : page(
                "#" + x.id.slice(-8) + " · " + x.label.replace(/\s+/g, " ").slice(0, 40),
                path + "/" + encodeURIComponent(x.id),
              ),
        ]),
      ...(pager.length ? [pager] : []),
      [page("↗ فهرست کامل در پنل", path)],
      nav(sectionOf[listSection[key]]),
    ],
  });
}

const linkScreen: Screen = {
  text: [
    "🔗 <b>لینک محصول برای مشتری</b>",
    "",
    "نام محصول را بعد از /link بنویس تا لینک صفحهٔ خرید را بگیری، مثلاً:",
    "<code>/link جمنای</code>",
  ].join("\n"),
  rows: [nav(sectionOf.store)],
};

// Register only behind the private administrator and maintenance guards.
export function registerAdminDesk(bot: Telegraf) {
  bot.command("admin", (ctx) => workspace(ctx));
  bot.command("panel", browser);
  bot.action(
    /^desk:(home|tools|queue|link|sales|store|growth|system|(?:orders|waiting|tickets|products|blog|users):\d{1,2})$/,
    async (ctx) => {
      await ctx.answerCbQuery().catch(() => {});
      clearGuide(ctx.from.id);
      const [key, n] = ctx.match[1]!.split(":");
      if (key === "home" || key === "tools") return workspace(ctx);
      if (key === "queue") return adminInbox(ctx);
      if (key === "link") return show(ctx, linkScreen);
      if (n !== undefined) return list(ctx, key as List, Number(n));
      return show(ctx, sectionScreen(key as Group));
    },
  );
}
