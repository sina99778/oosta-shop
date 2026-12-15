import { Markup, type Context } from "telegraf";
import type { getCompareProducts } from "../modules/catalog/catalog.service";

const tasks = {
  code: [
    "برنامه‌نویسی",
    /برنامه نویس|کدنویس|کد نویس|دیباگ|coding|پایتون/,
    ["cursor", "claude", "chatgpt", "gemini"],
  ],
  write: [
    "نوشتن و ترجمه",
    /ترجمه|نوشتن|نویسندگی|تولید محتوا|متن|writing/,
    ["chatgpt", "claude", "gemini", "kimi", "grok"],
  ],
  research: [
    "پژوهش و جست‌وجو",
    /تحقیق|مقاله|پژوهش|جست ?وجو|جستجو|دانشجو|research/,
    ["perplexity", "gemini", "chatgpt", "genspark"],
  ],
  photo: ["ساخت تصویر", /عکس|تصویر|طراحی|گرافیک/, ["krea", "gemini", "chatgpt"]],
  video: ["ساخت ویدئو", /ویدیو|ویدئو|فیلم|کلیپ|video/, ["runway", "minimax", "kling", "veo"]],
  auto: ["خودکارسازی", /اتومات|خودکار|اتوماسیون|automation/, ["manus", "genspark"]],
} as const;
type Task = keyof typeof tasks;
export type CatalogLookup = typeof getCompareProducts;
type Product = Awaited<ReturnType<typeof getCompareProducts>>[number];
type Plan = Product["plans"][number];
const num = (n: number) => n.toLocaleString("fa-IR");
const button = (label: string, value: string) => Markup.button.callback(label, "guide:" + value);
export const guide = button("راهنمای خرید با بودجه", "menu");
const root = "https://oostaai.store/fa/products/";
const slugPattern = /^[a-z0-9-]{1,38}$/;
const pending = new Map<number, { key?: string; budget?: number; until: number }>();
function remember(id: number, key?: string, budget?: number) {
  if (pending.size >= 2000) pending.delete(pending.keys().next().value!);
  pending.set(id, { key, budget, until: Date.now() + 600000 });
}
export function clearGuide(id: number) {
  pending.delete(id);
}

function choices(budget?: number) {
  const keys = Object.keys(tasks) as Task[];
  const items = keys.map((k) => button(tasks[k][0], k + (budget ? ":" + budget : "")));
  return Markup.inlineKeyboard(items, { columns: 2 });
}

function prices(key: string) {
  return Markup.inlineKeyboard([
    [button("۵۰۰ هزار", key + ":500000"), button("۱ میلیون", key + ":1000000")],
    [button("۲ میلیون", key + ":2000000"), button("۵ میلیون", key + ":5000000")],
    [button("بدون سقف", key + ":all"), guide],
  ]);
}

// Accept one unambiguous total in toman. Reject ranges, card numbers and malformed grouping.
export function readBudget(text: string): number | undefined | null {
  const words: Record<string, string> = {
    یه: "1",
    یک: "1",
    دو: "2",
    سه: "3",
    چهار: "4",
    پنج: "5",
    شش: "6",
    هفت: "7",
    هشت: "8",
    نه: "9",
    ده: "10",
    نیم: "0.5",
  };
  const s = text
    .replace(
      /(^|\s)(یه|یک|دو|سه|چهار|پنج|شش|هفت|هشت|نه|ده|نیم)(?=\s+(?:و نیم )?میلیون)/g,
      (match, space: string, word: string, offset: number) =>
        word === "نیم" && text.slice(0, offset).endsWith(" و") ? match : space + words[word],
    )
    .replace(/[۰-۹٠-٩]/g, (d) => String(d.charCodeAt(0) % 16))
    .replace(/٫/g, ".")
    .replace(/٬/g, ",")
    .replace(/(\d)\s+و\s+نیم\s+میلیون/, "$1.5 میلیون");
  if (!/\d/.test(s)) return undefined;
  if (/\d[.,](?!\d)|\d\s*ماه|\d\s*روز/.test(s)) return null;
  const m = s.match(
    /(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,3}))?\s*(میلیون|میلیارد|هزار|تومن|تومان|k|m)?/i,
  );
  if (
    !m ||
    /ریال|دلار|[$€]|[-−+–]\s*\d/.test(s) ||
    /\d/.test(s.replace(m[0], "")) ||
    /[.,]$/.test(s.slice(0, m.index))
  )
    return null;
  const unit = m[3]?.toLowerCase();
  const scale =
    unit === "میلیون" || unit === "m" ? 1000000 : unit === "هزار" || unit === "k" ? 1000 : 1;
  if (unit === "میلیارد" || (m[2] && scale === 1)) return null;
  const value =
    Number(m[1].replace(/,/g, "")) * scale + (Number((m[2] ?? "").padEnd(3, "0")) * scale) / 1000;
  return Number.isSafeInteger(value) && value > 0 && value <= 2000000000 ? value : null;
}

function offer(p: Product, plan: Plan, now: number) {
  if (
    !plan.inStock ||
    plan.supplierStockUnconfirmed ||
    plan.availability === "ON_REQUEST" ||
    plan.availability === "OUT_OF_STOCK" ||
    !/^[a-zA-Z0-9_-]{1,100}$/.test(plan.id)
  )
    return [];
  const quote = plan.indicativePrice;
  const total = plan.quoteRequired
    ? quote?.currency === "IRR" && Date.parse(quote.expiresAt) > now
      ? quote.amount / 10
      : 0
    : plan.currency === "IRT"
      ? plan.effectivePrice
      : plan.currency === "IRR"
        ? plan.effectivePrice / 10
        : 0;
  if (!Number.isFinite(total) || total <= 0) return [];
  const inquiry =
    plan.quoteRequired && (!plan.supplierCheckoutEligible || plan.supplierInquiryOnly);
  const card = /(?<!\bno\s)(?<!\bnot\s)\b(?:needs?\s+card|card\s+(?:needed|required))\b/i.test(
    plan.label,
  );
  return [{ p, plan, total, inquiry, card }];
}

type Offer = ReturnType<typeof offer>[number];
function duration(plan: Plan) {
  return /\d+\s+th\s*ng\s+warranty|\d+\s*-\s*\d+\s*days/i.test(plan.label)
    ? null
    : plan.durationDays;
}

const purpose: Record<Task, string> = {
  code: "برای توضیح خطا و بازبینی کد، دستیار گفت‌وگویی مناسب است. برای کار در ویرایشگر، سازگاری پلن با ابزار کدنویسی‌ات را بررسی کن.",
  write: "برای ترجمه و بازنویسی، نمونه‌ای از متن و لحن موردنظرت را به دستیار بده.",
  research: "برای تحقیق، امکان جست‌وجو و ارجاع به منابع را در پلن بررسی کن.",
  photo: "برای ساخت تصویر، تعداد خروجی و محدودیت ویرایش را با مصرفت بسنج.",
  video: "برای ویدئو، اعتبار هر خروجی و طول کلیپ را در نظر بگیر.",
  auto: "برای کارهای چندمرحله‌ای، میزان اعتبار مصرفی هر اجرا را بررسی کن.",
};

function detail({ p, plan, total, card, inquiry }: Offer, index: number) {
  const v = plan.variant;
  const days = duration(plan);
  const label = /th\s*ng\s+warranty/i.test(plan.label)
    ? p.name
    : plan.label
        .replace(/[\r\n]+/g, " ")
        .replace(/\bchatgpt\b/gi, "ChatGPT")
        .replace(/\b(?:non?|without)\s+warr(?:an|na)ty\b|\(NW\)/gi, "بدون ضمانت")
        .replace(/\b(?:need[s]? card|card needed)\b/gi, "نیازمند کارت")
        .slice(0, 90);
  const facts = [days ? num(days) + " روز" : "مدت را تأیید کن"];
  if (v) {
    facts.push({ PERSONAL: "اختصاصی", TEAM: "تیمی", SHARED: "اشتراکی" }[v.access]);
    facts.push(
      { ACCOUNT: "حساب آماده", INVITE: "دعوت‌نامه", UPGRADE: "ارتقای حساب", CODE: "کد فعال‌سازی" }[
        v.fulfillment
      ],
    );
    if (v.warranty.kind === "WARRANTED")
      facts.push(
        "ضمانت " +
          (v.warranty.coverage === "LOGIN" ? "ورود " : "") +
          num(v.warranty.days) +
          " روزه",
      );
  }
  if (card) facts.push("نیازمند کارت");
  if (inquiry) facts.push("فقط استعلام");
  else if (v) facts.push(v.delivery === "AUTOMATIC" ? "تحویل خودکار" : "تحویل دستی");
  const title = label.toLowerCase().includes(p.name.toLowerCase()) ? label : p.name + " · " + label;
  return (
    num(index + 1) +
    ") " +
    title +
    "\n" +
    facts.join(" · ") +
    "\n" +
    (plan.quoteRequired ? "تخمینی " : "") +
    num(total) +
    " تومان"
  );
}

async function show(ctx: Context, key: string, limit: number, lookup: CatalogLookup) {
  const product = key.startsWith("p-");
  const task = product ? null : tasks[key as Task];
  if (!task && (!product || !slugPattern.test(key.slice(2)))) return;
  const slugs: string[] = task ? [...task[2]] : [key.slice(2)];
  const products = await lookup(slugs);
  const now = Date.now();
  const options = products
    .filter((p) => slugs.includes(p.slug))
    .flatMap((p) =>
      p.plans
        .filter((plan) => product || !/\bapi\b/i.test(plan.label))
        .flatMap((plan) => offer(p, plan, now)),
    )
    .filter((x) => x.total <= limit)
    .sort(
      (a, b) =>
        Number(a.inquiry) - Number(b.inquiry) ||
        Number(a.card) - Number(b.card) ||
        a.total - b.total,
    );
  const picks: Offer[] = [];
  if (task) {
    for (const x of options) {
      if (!picks.some((y) => y.p.slug === x.p.slug)) picks.push(x);
      if (picks.length === 3) break;
    }
  }
  for (const x of options) {
    if (picks.length === 3) break;
    if (!picks.includes(x)) picks.push(x);
  }
  const cap = Number.isFinite(limit) ? " تا " + num(limit) + " تومان" : "";
  if (!picks.length) {
    await ctx.reply(
      "پلن موجود با قیمت معتبر" + cap + " پیدا نکردم. بودجه را تغییر بده یا از پشتیبانی بپرس.",
      Markup.inlineKeyboard([
        [button("تغییر بودجه", key), guide],
        [Markup.button.url("پشتیبانی", "https://oostaai.store/fa/p/contact")],
      ]),
    );
    return;
  }
  const rows = picks.map(({ p, plan, inquiry }, i) => [
    Markup.button.url(
      num(i + 1) + (inquiry ? " · استعلام " : " · خرید ") + p.name.slice(0, 32),
      root + p.slug + "?plan=" + encodeURIComponent(plan.id),
    ),
  ]);
  const title = task ? "پیشنهاد برای " + task[0] : "مقایسهٔ پلن‌های " + picks[0]!.p.name;
  const [a, b] = picks;
  const notes: string[] = [];
  if (a && b) {
    if (a.total !== b.total)
      notes.push(
        "گزینهٔ " +
          (a.total < b.total ? "۱" : "۲") +
          " نسبت به گزینهٔ " +
          (a.total < b.total ? "۲" : "۱") +
          "، " +
          num(Math.abs(a.total - b.total)) +
          " تومان کمتر هزینه دارد.",
      );
    const daysA = duration(a.plan);
    const daysB = duration(b.plan);
    if (daysA && daysB && daysA !== daysB)
      notes.push(
        "مدت گزینهٔ " +
          (daysA > daysB ? "۱" : "۲") +
          "، " +
          num(Math.abs(daysA - daysB)) +
          " روز بیشتر از گزینهٔ " +
          (daysA > daysB ? "۲" : "۱") +
          " است.",
      );
    if (
      a.plan.variant?.fulfillment !== b.plan.variant?.fulfillment &&
      [a, b].some((x) => x.plan.variant?.fulfillment === "CODE")
    )
      notes.push(
        "کد فعال‌سازی را باید روی حساب سازگار وارد کنی. پیش از خرید کد، شرایط حسابت را بررسی کن.",
      );
    if (a.plan.variant?.access !== b.plan.variant?.access && a.plan.variant && b.plan.variant) {
      notes.push(
        "در پلن اختصاصی حساب برای خودت است. در پلن تیمی یا اشتراکی شرایط دسترسی را در سایت بخوان.",
      );
    }
  }
  if (picks.some((x) => x.inquiry))
    notes.push("برای گزینه‌های استعلامی، ابتدا قیمت و امکان تهیه را با پشتیبانی چک کن.");
  if (picks.some((x) => x.card))
    notes.push("اگر کارت لازم را نداری، قبل از خرید شرایط فعال‌سازی را بررسی کن.");
  const compare = task
    ? [...new Set(picks.map((x) => x.p.slug))].map((slug) => [
        button(
          "مقایسهٔ پلن‌های " + picks.find((x) => x.p.slug === slug)!.p.name.slice(0, 32),
          "p-" + slug + ":" + (Number.isFinite(limit) ? limit : "all"),
        ),
      ])
    : [];
  await ctx.reply(
    [
      title + cap,
      ...(task ? [purpose[key as Task]] : []),
      picks.map(detail).join("\n\n"),
      ...notes,
      "مبلغ برای کل دوره است. قیمت و موجودی نهایی را قبل از پرداخت در سایت بررسی کن.",
    ].join("\n\n"),
    Markup.inlineKeyboard([...rows, ...compare, [button("تغییر بودجه", key), guide]]),
  );
}

export function inGuide(id: number) {
  return (pending.get(id)?.until ?? 0) > Date.now();
}

export async function advise(
  ctx: Context,
  input: string,
  callback = false,
  lookup: CatalogLookup = async (slugs) =>
    (await import("../modules/catalog/catalog.service")).getCompareProducts(slugs),
) {
  const id = ctx.from!.id;
  const text = input
    .trim()
    .toLowerCase()
    .replace(/[\u200c\s]+/g, " ")
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک");
  const state = inGuide(id) ? pending.get(id) : undefined;
  const reset = /^\/(?:guide|start|menu|shop)(?:@\w+)?$/.test(text);
  let key: string | undefined;
  let amount: number | null | undefined;
  if (callback) {
    const m = text.match(/^guide:(menu|[a-z]+|p-[a-z0-9-]{1,38})(?::(all|\d{1,10}))?$/);
    if (!m) return true;
    key = m[1];
    if (key === "menu") key = undefined;
    amount = m[2] === "all" ? Infinity : m[2] ? readBudget(m[2]) : undefined;
  } else if (!reset) {
    const query = text.replace(/^\/guide(?:@\w+)?\s*/, "");
    const topic = (Object.keys(tasks) as Task[]).find((k) => tasks[k][1].test(query));
    const named = /جی\s*پی\s*تی|chat\s*gpt|\bgpt\b/.test(query)
      ? "chatgpt"
      : /ج[می]+نای|جمینی|gemini/.test(query)
        ? "gemini"
        : /کلود|claude/.test(query)
          ? "claude"
          : /کرسر|cursor/.test(query)
            ? "cursor"
            : undefined;
    const hint = /بودجه|پیشنهاد|راهنما|مقایسه|تفاوت|میلیون|هزار|تومن|تومان|^\/guide/.test(text);
    if (
      !state &&
      !hint &&
      !topic &&
      !/^\d{5,}$|^[۰-۹]{5,}$/.test(text) &&
      !(named && /\d{4}|[۰-۹]{4}/.test(text))
    )
      return false;
    key = named ? "p-" + named : (topic ?? state?.key);
    amount = /بدون (سقف|محدودیت)/.test(query) ? Infinity : readBudget(query);
    if (amount === undefined && key && state?.budget && (topic || named)) amount = state.budget;
    if (amount === undefined && named && /مقایسه|تفاوت/.test(text)) amount = Infinity;
  }
  pending.delete(id);
  if (key && !key.startsWith("p-") && !Object.hasOwn(tasks, key)) return true;
  if (key && amount) {
    remember(id, key, Number.isFinite(amount) ? amount : undefined);
    await show(ctx, key, amount, lookup);
  } else if (key) {
    remember(id, key);
    await ctx.reply(
      (amount === null ? "مبلغ را متوجه نشدم. " : "") +
        "بودجهٔ کل خریدت چند تومان است؟ مثلاً ۸۵۰۰۰۰ یا ۱٫۵ میلیون. فقط مبلغ را بفرست.",
      prices(key),
    );
  } else {
    remember(id, undefined, amount && Number.isFinite(amount) ? amount : undefined);
    await ctx.reply(
      (amount === null ? "مبلغ نامعتبر بود. " : "") +
        "برای چه کاری اشتراک می‌خواهی؟" +
        (amount ? " سقف خرید: " + num(amount) + " تومان" : "") +
        "\nمی‌توانی بنویسی «برای برنامه‌نویسی تا ۲ میلیون تومان» یا نام یک محصول را بفرستی. رمز یا اطلاعات کارت نفرست.",
      Markup.inlineKeyboard([
        ...choices(amount ?? undefined).reply_markup.inline_keyboard,
        [
          Markup.button.url("همهٔ محصولات", root.slice(0, -1)),
          Markup.button.url("پرداخت ارزی", "https://oostaai.store/fa/currency-payment"),
        ],
      ]),
    );
  }
  return true;
}
