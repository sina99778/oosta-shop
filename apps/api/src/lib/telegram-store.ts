import { Markup, type Context } from "telegraf";
import { advise, guide, type CatalogLookup } from "./telegram-advisor";
import { prisma } from "./prisma";
import { searchProducts } from "../modules/catalog/catalog.search";
import { listProductsQuery } from "../modules/catalog/catalog.schemas";
import { siteUrl } from "./telegram-site";
import { styled, type Screen } from "../telegram/ui";
import { browse, catalogButton, defaultSource, premiumButton } from "./telegram-catalog";
import { currency, fxButton } from "./telegram-fx";
import { account, accountButton, isAccountData } from "./telegram-account";

// Customer links carry utm tags (campaign = where in the bot they were tapped).
const page = (path: string, campaign: string) => siteUrl("/fa" + path, campaign);
const link = (label: string, url: string, style?: "primary" | "success") =>
  styled(Markup.button.url(label, url), style);
// Opens the store inside Telegram (Mini App) in private chats.
const shop = Markup.button.webApp("🌐 ورود به سایت فروشگاه", page("/products", "bot-shop"));
const catalog = link("🗂 همهٔ محصولات", page("/products", "bot-search"));
const links = Markup.inlineKeyboard([
  [link("🛍 همهٔ محصولات", page("/products", "bot-notice"), "primary")],
  [
    link("🔥 قیمت اشتراک‌ها", page("/ai-prices", "bot-notice")),
    link("💬 پشتیبانی", page("/support", "bot-notice")),
  ],
]);

const welcomeText = [
  "👋 <b>به اوستا خوش آمدی</b>",
  "اشتراک ChatGPT، Gemini، Claude و ابزارهای هوش مصنوعی با تحویل سریع و پشتیبانی فارسی.",
  "",
  "🛍 محصولات، پلن‌ها و قیمت روز را همین‌جا ببین",
  "🔎 یا اسم محصول را بفرست، مثلاً <i>جمنای</i> یا <i>چت جی‌پی‌تی</i>",
  "🧭 یا با «راهنمای خرید» بر اساس نیاز و بودجه انتخاب کن",
  "💳 خرید نهایی و پرداخت از درگاه‌های امن سایت انجام می‌شود",
  "",
  "🔒 رمز، رسید یا اطلاعات کارت را اینجا نفرست.",
].join("\n");

const menu = Markup.inlineKeyboard([
  [catalogButton],
  [premiumButton, fxButton],
  [styled(guide, "success")],
  [shop, link("🔥 قیمت اشتراک‌ها", page("/ai-prices", "bot-menu"))],
  [accountButton, link("💬 پشتیبانی", page("/support", "bot-menu"))],
]);
const welcome = (): Screen => ({ text: welcomeText, rows: menu.reply_markup.inline_keyboard });
const html = { parse_mode: "HTML" as const, link_preview_options: { is_disabled: true } };
const esc = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Per-customer and global limits per minute. A customer over the limit is told
// once per window, then ignored until the window resets.
const limits = new Map<number, number>();
const noticed = new Set<number>();
let windowStart = 0;
let requests = 0;
function admit(id: number): "ok" | "notice" | "silent" {
  const now = Date.now();
  if (now - windowStart >= 60000) {
    limits.clear();
    noticed.clear();
    windowStart = now;
    requests = 0;
  }
  const count = limits.get(id) ?? 0;
  if (count < 12 && requests < 180) {
    limits.set(id, count + 1);
    requests++;
    return "ok";
  }
  if (noticed.has(id) || noticed.size >= 500) return "silent";
  noticed.add(id);
  return "notice";
}

const busyText = "پیام‌ها زیاد شد. چند لحظه صبر کن و دوباره بفرست.";

/** Sends a short customer notice with site links only, within the same limits. */
export async function customerNotice(ctx: Context, text: string) {
  if (!ctx.from || admit(ctx.from.id) !== "ok") return;
  await ctx.reply(text, links);
}

// Words around a product name that are not part of it ("قیمت اکانت جمنای چنده؟").
const filler =
  /^(?:لطفا|لطفاً|سلام|خرید|قیمت|اکانت|اشتراک|پلن|حساب|میخوام|می‌خوام|میخواستم|دارید|دارین|buy|price)$/;
const tail =
  /^(?:چنده|چند|چقدره|چقدر|هست|است|دارید|دارین|میخوام|می‌خوام|میخواستم|لطفا|لطفاً|رو|را)$/;

/** The product name a customer message is about, or "" when there is none. */
export function searchTerm(text: string): string {
  const words = text
    .trim()
    .replace(/^\/(?:start|shop|link|search)(?:@\w+)?(?:\s+|$)/i, "")
    .replace(/[?!؟.,،؛:«»"']+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  while (words.length && filler.test(words[0]!)) words.shift();
  while (words.length && tail.test(words[words.length - 1]!)) words.pop();
  return words.join(" ");
}

export async function storeReply(
  ctx: Context,
  text: string,
  manager = false,
  lookup?: CatalogLookup,
) {
  if (!manager) {
    const admitted = ctx.from ? admit(ctx.from.id) : "silent";
    if (admitted !== "ok") {
      if (admitted === "notice") {
        if (ctx.callbackQuery) await ctx.answerCbQuery(busyText).catch(() => {});
        else await ctx.reply(busyText);
      }
      return;
    }
  }
  // The customer's own account: linking, orders, notifications.
  if (isAccountData(text)) {
    await account(ctx, text);
    return;
  }
  // Currency calculator buttons, or an amount typed right after choosing a currency.
  if (text.startsWith("fx:")) {
    await currency(ctx, text);
    return;
  }
  if (!ctx.callbackQuery && (await currency(ctx, text))) return;
  if (text.startsWith("shop:")) {
    await browse(
      ctx,
      text,
      welcome,
      lookup ? { ...defaultSource, compare: lookup } : defaultSource,
    );
    return;
  }
  const callback = !!ctx.callbackQuery;
  if (callback) await ctx.answerCbQuery().catch(() => {});
  if (text.length > 180) {
    await ctx.reply("✂️ پیام طولانی است. فقط نوع استفاده و سقف بودجه را کوتاه بنویس.", menu);
    return;
  }
  if (
    callback ||
    (!manager && !/^\/(?:start|shop|link|search)\b/.test(text)) ||
    /^\/guide\b/.test(text) ||
    (manager && !text.startsWith("/") && !!text)
  ) {
    try {
      if (await advise(ctx, text, callback, lookup)) return;
    } catch {
      await ctx.reply("⚠️ دریافت قیمت ممکن نشد. کمی بعد دوباره امتحان کن.", menu);
      return;
    }
  }
  const term = searchTerm(text);
  if (
    !term ||
    term.startsWith("/") ||
    term.length < 2 ||
    term.length > 64 ||
    !/^[\p{L}\p{N} +._‌-]+$/u.test(term)
  ) {
    if (manager) await ctx.reply("برای گرفتن لینک قابل ارسال به مشتری، مثلاً بنویس /link جمنای");
    else await ctx.reply(welcomeText, { ...menu, ...html });
    return;
  }
  if (/^(?:پرداخت|محاسبه|محاسبه‌گر|محاسبه گر)? ?(?:ارزی|دلار|یورو)$/.test(term)) {
    await currency(ctx, "fx:home");
    return;
  }
  if (/^(?:تلگرام )?(?:پریمیوم|پرمیوم|premium|telegram premium)$/i.test(term)) {
    await browse(
      ctx,
      "shop:premium",
      welcome,
      lookup ? { ...defaultSource, compare: lookup } : defaultSource,
    );
    return;
  }
  const q = /^(جی\s*پی\s*تی|جیپیتی|چت\s*جیپیتی|gpt)$/i.test(term) ? "chatgpt" : term;
  try {
    const matches = await searchProducts(q, listProductsQuery.parse({ q }));
    const ids = matches.slice(0, 5).map((p) => p.id);
    const products = ids.length
      ? await prisma.product.findMany({
          where: { id: { in: ids }, isActive: true },
          select: { id: true, name: true, slug: true },
        })
      : [];
    const found = products
      .filter((p) => /^[a-z0-9-]{1,100}$/.test(p.slug))
      .sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    if (!found.length) {
      await ctx.reply(
        "🔎 محصولی با این نام پیدا نشد.\nنام کوتاه‌تر یا انگلیسی را امتحان کن، یا از راهنمای خرید کمک بگیر.",
        menu,
      );
      return;
    }
    // Admin links are meant to be forwarded, so they carry their own campaign.
    const productUrl = (slug: string) =>
      page("/products/" + slug, manager ? "admin-link" : "bot-search");
    // Customers open the plans inside the bot; the admin gets forwardable links.
    const rows = manager
      ? found.map((p) => [link("🔗 " + p.name.slice(0, 44), productUrl(p.slug))])
      : found
          .filter((p) => /^[a-z0-9-]{1,50}$/.test(p.slug))
          .map((p, i) => [
            styled(
              Markup.button.callback(
                "🛍 " + p.name.slice(0, 40) + " · پلن‌ها و قیمت",
                "shop:p:" + p.slug + ":s",
              ),
              i ? undefined : "primary",
            ),
          ]);
    await ctx.reply(
      (manager
        ? "🔗 <b>لینک برای مشتری</b>\n" + esc(productUrl(found[0]!.slug))
        : "🔎 <b>" +
          found.length.toLocaleString("fa-IR") +
          " محصول پیدا شد</b>\nمحصول را انتخاب کن تا پلن‌ها و قیمت روز را همین‌جا ببینی.") as string,
      {
        ...html,
        ...Markup.inlineKeyboard([
          ...rows,
          [guide, Markup.button.callback("🗂 دسته‌بندی‌ها", "shop:home")],
          [catalog],
        ]),
      },
    );
  } catch {
    await ctx.reply("⚠️ جست‌وجو فعلاً در دسترس نیست. از فهرست سایت استفاده کن.", links);
  }
}
