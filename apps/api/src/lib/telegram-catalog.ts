// In-bot catalog for customers: categories -> products -> plans -> plan card.
// Every screen edits the same message and has a way back. The bot only shows
// products and prices; the purchase itself always happens on the site, so the
// last step is a link to the product page with the plan preselected, where the
// site's cart, checkout and payment gateways take over.
//
// Callback data (all under 64 bytes, validated before use):
//   shop:menu                    welcome screen
//   shop:premium                 Telegram Premium plans
//   shop:home                    categories
//   shop:c:<category>:<page>     products of a category
//   shop:p:<product>:<from>      plans of a product (from = category index or "s")
//   shop:v:<product>:<from>:<i>  one plan with the buy link
import { Markup, type Context } from "telegraf";
import {
  detail,
  duration,
  offer,
  planName,
  type CatalogLookup,
  type Offer,
} from "./telegram-advisor";
import { siteUrl } from "./telegram-site";
import { esc, show, styled, toast, type Row, type Screen } from "../telegram/ui";
import { displayMoney, fmtAmount } from "../telegram/format";

export type CatalogItem = {
  name: string;
  slug: string;
  priceFrom: number | null;
  currency: string;
  inStock: boolean;
};
export type CatalogSource = {
  categories(): Promise<{ name: string; slug: string; productCount: number }[]>;
  products(category: string, page: number): Promise<{ items: CatalogItem[]; totalPages: number }>;
  compare: CatalogLookup;
};

const pageSize = 8;
const slug = /^[a-z0-9-]{1,50}$/;
const pattern =
  /^shop:(?:(menu|home|premium)|c:([a-z0-9-]{1,40}):(\d{1,3})|p:([a-z0-9-]{1,50}):(\d{1,3}|s)|v:([a-z0-9-]{1,50}):(\d{1,3}|s):(\d{1,2}))$/;

export const defaultSource: CatalogSource = {
  async categories() {
    return (await import("../modules/catalog/catalog.service")).listCategories();
  },
  async products(category, page) {
    const [{ listProducts }, { listProductsQuery }] = await Promise.all([
      import("../modules/catalog/catalog.service"),
      import("../modules/catalog/catalog.schemas"),
    ]);
    const result = await listProducts(listProductsQuery.parse({ category, page, pageSize }));
    return { items: result.items, totalPages: result.pagination.totalPages };
  },
  async compare(slugs) {
    return (await import("../modules/catalog/catalog.service")).getCompareProducts(slugs);
  },
};

const cb = (label: string, data: string, style?: "primary" | "success") =>
  styled(Markup.button.callback(label, data), style);
const url = (label: string, href: string, style?: "primary" | "success") =>
  styled(Markup.button.url(label, href), style);
const link = (path: string) => siteUrl("/fa" + path, "bot-catalog");
const menuButton = cb("🏠 منو", "shop:menu");
export const catalogButton = cb("🛍 مشاهدهٔ محصولات و قیمت‌ها", "shop:home", "primary");

function money(amount: number, currency: string) {
  const shown = displayMoney(amount, currency);
  return fmtAmount(shown.amount) + " " + shown.currency;
}

async function categories(source: CatalogSource) {
  return (await source.categories()).filter((c) => c.productCount > 0 && slug.test(c.slug));
}

async function home(source: CatalogSource): Promise<Screen> {
  const list = await categories(source);
  const rows: Row[] = [];
  for (let i = 0; i < list.length; i += 2)
    rows.push(
      list
        .slice(i, i + 2)
        .map((c) =>
          cb(
            c.name.slice(0, 28) + " (" + fmtAmount(c.productCount) + ")",
            "shop:c:" + c.slug + ":1",
          ),
        ),
    );
  return {
    text: list.length
      ? "🗂 <b>دسته‌بندی محصولات</b>\nیک دسته را انتخاب کن، یا اسم محصول را همین‌جا بفرست."
      : "🗂 فعلاً محصولی برای نمایش نیست. از سایت دیدن کن.",
    rows: [...rows, [url("🌐 فروشگاه در سایت", link("/products")), menuButton]],
  };
}

async function category(source: CatalogSource, name: string, page: number): Promise<Screen> {
  const list = await categories(source);
  const index = list.findIndex((c) => c.slug === name);
  const current = list[index];
  if (!current) return home(source);
  const result = await source.products(name, page);
  const items = result.items.filter((p) => slug.test(p.slug));
  const rows: Row[] = items.map((p) => [
    cb(
      (p.inStock ? "🟢 " : "⚪️ ") +
        p.name.slice(0, 32) +
        " · " +
        (p.priceFrom !== null ? "از " + money(p.priceFrom, p.currency) : "استعلام"),
      "shop:p:" + p.slug + ":" + index,
    ),
  ]);
  const pager: Row = [];
  if (page > 1) pager.push(cb("‹ قبلی", "shop:c:" + name + ":" + (page - 1)));
  if (page < result.totalPages) pager.push(cb("بعدی ›", "shop:c:" + name + ":" + (page + 1)));
  return {
    text:
      "🗂 <b>" +
      esc(current.name) +
      "</b>" +
      (result.totalPages > 1
        ? " · صفحهٔ " + fmtAmount(page) + " از " + fmtAmount(result.totalPages)
        : "") +
      "\n" +
      (items.length
        ? "محصول را انتخاب کن تا پلن‌ها و قیمت‌ها را ببینی.\n🟢 موجود · ⚪️ ناموجود یا استعلامی"
        : "در این دسته محصولی برای نمایش نیست."),
    rows: [
      ...rows,
      ...(pager.length ? [pager] : []),
      [cb("« دسته‌بندی‌ها", "shop:home"), menuButton],
    ],
  };
}

// Same purchasable plans and order as the shopping guide.
async function offers(source: CatalogSource, name: string) {
  const [product] = (await source.compare([name])).filter((p) => p.slug === name);
  if (!product) return null;
  const now = Date.now();
  const list = product.plans
    .flatMap((plan) => offer(product, plan, now))
    .sort(
      (a, b) =>
        Number(a.inquiry) - Number(b.inquiry) ||
        a.total - b.total ||
        (duration(b.plan) ?? 0) - (duration(a.plan) ?? 0),
    )
    .slice(0, 12);
  return { product, list };
}

function back(from: string, list: { slug: string }[]): Row {
  const parent = from === "s" ? undefined : list[Number(from)];
  return [
    parent
      ? cb("« بازگشت به محصولات", "shop:c:" + parent.slug + ":1")
      : cb("« دسته‌بندی‌ها", "shop:home"),
    menuButton,
  ];
}

const price = (x: Offer) =>
  fmtAmount(x.total) + " تومان" + (x.plan.quoteRequired ? " (تخمینی)" : "");

async function product(source: CatalogSource, name: string, from: string): Promise<Screen> {
  // The category list only shapes the back button; without it, back goes to the categories.
  const [found, list] = await Promise.all([
    offers(source, name),
    from === "s" ? [] : categories(source).catch(() => []),
  ]);
  if (!found) return home(source);
  const page = link("/products/" + name);
  if (!found.list.length)
    return {
      text:
        "🛍 <b>" +
        esc(found.product.name) +
        "</b>\nالان پلن قابل خریدی برای این محصول نیست. موجودی و استعلام را در سایت ببین یا از پشتیبانی بپرس.",
      rows: [
        [url("🌐 صفحهٔ محصول در سایت", page, "primary")],
        [url("💬 پشتیبانی", link("/support"))],
        back(from, list),
      ],
    };
  return {
    text: [
      "🛍 <b>" + esc(found.product.name) + "</b>",
      fmtAmount(found.list.length) + " پلن · قیمت‌ها برای کل دوره",
      "",
      ...found.list.map(
        (x, i) => fmtAmount(i + 1) + ") " + esc(planName(x)) + "\n     💰 " + price(x),
      ),
      "",
      "👇 یک پلن را انتخاب کن تا جزئیات و لینک خرید را ببینی.",
    ].join("\n"),
    rows: [
      ...found.list.map((x, i) => [
        cb(
          fmtAmount(i + 1) + " · " + planName(x).slice(0, 34) + " · " + price(x),
          "shop:v:" + name + ":" + from + ":" + i,
          i === 0 ? "primary" : undefined,
        ),
      ]),
      [url("🌐 صفحهٔ محصول در سایت", page)],
      back(from, list),
    ],
  };
}

async function plan(source: CatalogSource, name: string, from: string, index: number) {
  const found = await offers(source, name);
  const x = found?.list[index];
  if (!found || !x) return product(source, name, from);
  const buy = link("/products/" + name + "?plan=" + encodeURIComponent(x.plan.id));
  return {
    text: [
      "🛍 " + esc(found.product.name),
      "",
      detail(x, index),
      "",
      x.inquiry
        ? "📝 این پلن استعلامی است؛ قیمت و موجودی نهایی را در سایت ثبت و پیگیری کن."
        : "🔒 خرید و پرداخت فقط در سایت و از درگاه‌های امن آن انجام می‌شود. بعد از پرداخت، سفارش در «سفارش‌های من» دیده می‌شود.",
      "⚠️ رمز، رسید یا اطلاعات کارت را در ربات نفرست.",
    ].join("\n"),
    rows: [
      [url(x.inquiry ? "📝 استعلام و ثبت در سایت" : "🛒 خرید و پرداخت در سایت", buy, "success")],
      [cb("« بازگشت به پلن‌ها", "shop:p:" + name + ":" + from), menuButton],
    ],
  } satisfies Screen;
}

// Telegram Premium has its own section. Its plans are usually priced on
// request, which the generic plan list hides, so every active plan is shown
// with either its price or "inquiry" and links to the site with the plan chosen.
export const premiumSlug = "telegram-premium";
export const premiumButton = cb("⭐️ تلگرام پریمیوم", "shop:premium");

function months(days: number | null) {
  if (!days) return "";
  const m = Math.round(days / 30);
  return Math.abs(days - m * 30) <= 5 || days === 365
    ? fmtAmount(days === 365 ? 12 : m) + " ماهه"
    : fmtAmount(days) + " روزه";
}

async function premium(source: CatalogSource): Promise<Screen> {
  const [product] = (await source.compare([premiumSlug])).filter((p) => p.slug === premiumSlug);
  const now = Date.now();
  const plans = (product?.plans ?? [])
    .filter(
      (plan) =>
        plan.inStock &&
        plan.availability !== "OUT_OF_STOCK" &&
        /^[a-zA-Z0-9_-]{1,100}$/.test(plan.id),
    )
    .sort((a, b) => (a.durationDays ?? 0) - (b.durationDays ?? 0))
    .slice(0, 8);
  const intro = [
    "⭐️ <b>تلگرام پریمیوم</b>",
    "ارتقای همین حساب تلگرامت به پریمیوم، با ضمانت کامل در طول دوره.",
    "",
    "✨ بدون تبلیغ · آپلود فایل تا ۴ گیگابایت · دانلود سریع‌تر",
    "✨ تبدیل ویس به متن · استیکر و ایموجی پریمیوم · پوشه و پین بیشتر",
    "",
  ];
  if (!plans.length)
    return {
      text: [...intro, "فعلاً پلن فعالی برای فروش نیست. برای موجودی از پشتیبانی بپرس."].join("\n"),
      rows: [
        [url("💬 پشتیبانی", link("/support"), "primary")],
        [cb("« بازگشت", "shop:menu"), menuButton],
      ],
    };
  const priced = plans.map((plan) => {
    const [x] = offer(product!, plan, now);
    return { plan, price: x && !x.inquiry ? price(x) : null };
  });
  return {
    text: [
      ...intro,
      "<b>پلن‌ها</b>",
      ...priced.map(
        ({ plan, price: p }) =>
          "▫️ " +
          (months(plan.durationDays) || esc(plan.label.slice(0, 40))) +
          ": " +
          (p ?? "استعلام قیمت"),
      ),
      "",
      priced.some((x) => !x.price)
        ? "📝 قیمت پلن‌های استعلامی در سایت ثبت و اعلام می‌شود؛ بعد از تأیید، پرداخت از درگاه‌های سایت انجام می‌شود."
        : "🔒 خرید و پرداخت در سایت و از درگاه‌های امن آن انجام می‌شود.",
      "⚠️ کد ورود یا رمز تلگرامت را به هیچ‌کس، حتی پشتیبانی، نده.",
    ].join("\n"),
    rows: [
      ...priced.map(({ plan, price: p }, i) => [
        url(
          "⭐️ " +
            (months(plan.durationDays) || plan.label.slice(0, 30)) +
            (p ? " · " + p : " · استعلام و خرید"),
          link("/products/" + premiumSlug + "?plan=" + encodeURIComponent(plan.id)),
          i === 0 ? "success" : undefined,
        ),
      ]),
      [
        url("💬 پشتیبانی", link("/support")),
        url("🌐 صفحهٔ محصول", link("/products/" + premiumSlug)),
      ],
      [cb("« بازگشت", "shop:menu"), menuButton],
    ],
  };
}

/** Handles a shop:* button. Returns false for data that is not a catalog action. */
export async function browse(
  ctx: Context,
  data: string,
  welcome: () => Screen,
  source: CatalogSource = defaultSource,
): Promise<boolean> {
  if (!data.startsWith("shop:")) return false;
  const m = data.match(pattern);
  await toast(ctx);
  if (!m) return true;
  const [, top, cat, page, prod, from, planProduct, planFrom, planIndex] = m;
  try {
    const screen =
      top === "menu"
        ? welcome()
        : top === "home"
          ? await home(source)
          : top === "premium"
            ? await premium(source)
            : cat
              ? await category(source, cat, Math.max(1, Number(page)))
              : prod
                ? await product(source, prod, from!)
                : await plan(source, planProduct!, planFrom!, Number(planIndex));
    await show(ctx, screen);
  } catch {
    await show(ctx, {
      text: "⚠️ فهرست محصولات الان در دسترس نیست. چند لحظهٔ دیگر دوباره امتحان کن.",
      rows: [
        [cb("🔄 تلاش دوباره", data), menuButton],
        [url("🌐 فروشگاه در سایت", link("/products"))],
      ],
    });
  }
  return true;
}
