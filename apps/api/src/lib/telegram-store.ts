import { Markup, type Context } from "telegraf";
import { advise, guide, type CatalogLookup } from "./telegram-advisor";
import { prisma } from "./prisma";
import { searchProducts } from "../modules/catalog/catalog.search";
import { listProductsQuery } from "../modules/catalog/catalog.schemas";
import { siteUrl } from "./telegram-site";

const root = siteUrl("/fa");
const link = Markup.button.url;
const catalog = link("همهٔ محصولات", root + "/products");
const links = Markup.inlineKeyboard([
  [catalog, link("انتخاب با بودجه", root + "/ai-finder")],
  [link("قیمت اشتراک‌ها", root + "/ai-prices"), link("پرداخت ارزی", root + "/currency-payment")],
  [link("ارتباط با پشتیبانی", root + "/p/contact")],
]);

const menu = Markup.inlineKeyboard([[guide], ...links.reply_markup.inline_keyboard]);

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
  const callback = !!ctx.callbackQuery;
  if (callback) await ctx.answerCbQuery().catch(() => {});
  if (text.length > 180) {
    await ctx.reply("لطفاً فقط نوع استفاده و سقف بودجه را کوتاه بنویس.", menu);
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
      await ctx.reply("دریافت قیمت ممکن نشد. کمی بعد دوباره امتحان کن.", menu);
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
    await ctx.reply(
      manager
        ? "برای گرفتن لینک قابل ارسال به مشتری، مثلاً بنویس /link جمنای"
        : "به اوستا خوش آمدی. برای پیشنهاد بر اساس نیاز و بودجه روی راهنمای خرید بزن یا اسم محصول را بفرست، مثلاً جیپیتی یا جمنای. قیمت و خرید در سایت است. رمز و اطلاعات پرداخت را اینجا نفرست.",
      menu,
    );
    return;
  }
  if (term === "پرداخت ارزی") {
    await ctx.reply(
      "محاسبه هزینه و ثبت درخواست پرداخت ارزی",
      Markup.inlineKeyboard([[link("محاسبه مبلغ", root + "/currency-payment")]]),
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
    const rows = products
      .filter((p) => /^[a-z0-9-]{1,100}$/.test(p.slug))
      .sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id))
      .map((p) => [link(p.name.slice(0, 48) + " · قیمت و خرید", root + "/products/" + p.slug)]);
    if (!rows.length) {
      await ctx.reply("محصولی پیدا نشد. نام کوتاه‌تر یا انگلیسی را امتحان کن.", menu);
      return;
    }
    const first = rows[0]![0]!;
    await ctx.reply(
      "برای دیدن قیمت روز و شرایط خرید، محصول را انتخاب کن." + (manager ? "\n" + first.url : ""),
      {
        ...Markup.inlineKeyboard([
          ...rows,
          ...products
            .filter((p) => /^[a-z0-9-]{1,38}$/.test(p.slug))
            .slice(0, 3)
            .map((p) => [
              Markup.button.callback(
                "مقایسهٔ پلن‌های " + p.name.slice(0, 30),
                "guide:p-" + p.slug + ":all",
              ),
            ]),
          [guide, catalog],
        ]),
        link_preview_options: { is_disabled: true },
      },
    );
  } catch {
    await ctx.reply("جست‌وجو فعلاً در دسترس نیست. از فهرست سایت استفاده کن.", links);
  }
}
