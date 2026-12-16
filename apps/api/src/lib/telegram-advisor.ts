import { loginGuarantee } from "../modules/suppliers/seller-terms";
import { siteUrl } from "./telegram-site";
import { styled } from "../telegram/ui";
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
export const guide = button("🧭 راهنمای خرید با بودجه", "menu");
// Back to the customer welcome screen (handled by the catalog).
const home = Markup.button.callback("🏠 منو", "shop:menu");
const slugPattern = /^[a-z0-9-]{1,38}$/;
type Preferences = {
  fulfillment?: "ACCOUNT" | "CODE";
  noCard?: boolean;
  minWarrantyDays?: number;
  warranty?: "ANY" | "FULL";
  access?: "PERSONAL" | "SHARED" | "TEAM";
  automatic?: boolean;
};

const warrantyTerm = /(?:ضمانت|گارانتی)(?: کامل)?\s+(?:حداقل\s+)?([۰-۹٠-٩0-9]{1,4})\s*روزه?/;

// Only explicitly mentioned dimensions change. Undefined clears a previous requirement.
function preferenceChanges(text: string): Preferences {
  const change: Preferences = {};
  if (
    /بدون (?:نیاز به )?کارت|کارت(?: بانکی| اعتباری| بین المللی)? ندارم|کارت (?:نخواد|نخواهد|لازم نباشه)/.test(
      text,
    )
  )
    change.noCard = true;
  else if (/کارت(?: بانکی| اعتباری| بین المللی)? دارم|کارت مهم نیست/.test(text))
    change.noCard = false;

  if (/(?:حساب|اکانت) آماده/.test(text) && !/(?:حساب|اکانت) آماده نمی ?خوا/.test(text))
    change.fulfillment = "ACCOUNT";
  else if (/کد فعال ?سازی/.test(text) && !/کد فعال ?سازی نمی ?خوا/.test(text))
    change.fulfillment = "CODE";
  else if (/روش (?:تحویل|فعال ?سازی) (?:فرقی نداره|مهم نیست)/.test(text))
    change.fulfillment = undefined;

  const normalized = text.replace(/گارانتی/g, "ضمانت");
  if (
    /بدون ضمانت (?:نمی ?خوا|نباش)|ضمانت (?:داشته باش|می ?خوا|ضروری|الزامی|مهمه|لازمه)|ضمانت دار|با ?ضمانت/.test(
      normalized,
    )
  )
    change.warranty = /ضمانت کامل/.test(normalized) ? "FULL" : "ANY";
  else if (
    /ضمانت (?:لازم نیست|مهم نیست|نمی ?خوا)|بدون ضمانت (?:هم )?(?:قبول|باشه|اوکی|اشکال نداره|مشکلی ندار)/.test(
      normalized,
    )
  )
    change.warranty = undefined;
  else if (/ضمانت/.test(normalized) && !/بدون ضمانت/.test(normalized))
    change.warranty = /ضمانت کامل/.test(normalized) ? "FULL" : "ANY";

  const days = text.match(warrantyTerm)?.[1];
  if (change.warranty && days)
    change.minWarrantyDays = Number(days.replace(/[۰-۹٠-٩]/g, (d) => String(d.charCodeAt(0) % 16)));
  if ("warranty" in change && !change.warranty) change.minWarrantyDays = undefined;

  if (/اختصاصی|شخصی/.test(text)) change.access = "PERSONAL";
  else if (/اشتراکی/.test(text) && !/اشتراکی نمی ?خوا/.test(text)) change.access = "SHARED";
  else if (/تیمی/.test(text) && !/تیمی نمی ?خوا/.test(text)) change.access = "TEAM";
  else if (/نوع دسترسی (?:فرقی نداره|مهم نیست)/.test(text)) change.access = undefined;
  if (/تحویل (?:خودکار|آنی|فوری)/.test(text)) change.automatic = true;
  else if (/تحویل دستی هم|زمان تحویل مهم نیست/.test(text)) change.automatic = false;
  return change;
}

function requestedFeatures(pref: Preferences) {
  return [
    pref.fulfillment === "ACCOUNT"
      ? "حساب آماده"
      : pref.fulfillment === "CODE"
        ? "کد فعال‌سازی"
        : "",
    pref.access ? { PERSONAL: "اختصاصی", SHARED: "اشتراکی", TEAM: "تیمی" }[pref.access] : "",
    pref.noCard ? "بدون نیاز به کارت" : "",
    pref.warranty === "FULL" ? "با ضمانت کامل" : pref.warranty ? "با ضمانت" : "",
    pref.minWarrantyDays ? "حداقل " + num(pref.minWarrantyDays) + " روز پوشش" : "",
    pref.automatic ? "تحویل خودکار" : "",
  ].filter(Boolean);
}

function matches(x: Offer, pref: Preferences) {
  const v = x.plan.variant;
  if (pref.noCard && x.card) return false;
  if (pref.fulfillment && v?.fulfillment !== pref.fulfillment) return false;
  if (pref.access && v?.access !== pref.access) return false;
  if (pref.automatic && (x.inquiry || v?.delivery !== "AUTOMATIC")) return false;
  if (pref.warranty && x.plan.sellerTerms) {
    const t = x.plan.sellerTerms;
    return (
      !!t.hours &&
      t.hours >= (pref.minWarrantyDays ?? 0) * 24 &&
      (pref.warranty !== "FULL" || t.full)
    );
  }
  if (pref.warranty) {
    const w = v?.warranty;
    if (
      w?.kind !== "WARRANTED" ||
      !(w.days >= (pref.minWarrantyDays || 1)) ||
      (w.coverage !== "LOGIN" && w.coverage !== "FULL") ||
      noWarranty.test(x.plan.label) ||
      /بدون (?:ضمانت|گارانتی)|فاقد (?:ضمانت|گارانتی)/.test(x.plan.label)
    )
      return false;
    if (pref.warranty === "FULL" && w.coverage !== "FULL") return false;
  }
  return true;
}

const pending = new Map<
  number,
  { key?: string; budget?: number; until: number; preferences?: Preferences }
>();
function remember(id: number, key?: string, budget?: number, preferences?: Preferences) {
  if (pending.size >= 2000) pending.delete(pending.keys().next().value!);
  pending.set(id, { key, budget, preferences, until: Date.now() + 600000 });
}
export function clearGuide(id: number) {
  pending.delete(id);
}

function choices(budget?: number) {
  const keys = Object.keys(tasks) as Task[];
  const items = keys.map((k) =>
    button(tasks[k][0], k + (budget === Infinity ? ":all" : budget ? ":" + budget : "")),
  );
  return Markup.inlineKeyboard(items, { columns: 2 });
}

function prices(key: string) {
  return Markup.inlineKeyboard([
    [button("۵۰۰ هزار", key + ":500000"), button("۱ میلیون", key + ":1000000")],
    [button("۲ میلیون", key + ":2000000"), button("۵ میلیون", key + ":5000000")],
    [button("بدون سقف", key + ":all")],
    [Markup.button.callback("« بازگشت", "guide:menu"), home],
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

export function offer(p: Product, plan: Plan, now: number) {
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
  const terms = [plan.label, plan.activationTerms]
    .filter(Boolean)
    .join(" ")
    .replace(/\u200c/g, " ");
  const card =
    /(?<!\bno\s)(?<!\bnot\s)\b(?:needs?|requires?)\s+(?:a\s+)?(?:(?:credit|debit|bank)\s+)?card\b|(?<!\bno\s)(?<!\bnot\s)\bcard\s+(?:needed|required)\b|(?<!بدون )نیاز(?:مند| به) کارت(?![^.،\n]{0,20}(?:نیست|ندار))|کارت(?: بانکی| اعتباری)? (?:الزامی|لازم است)/i.test(
      terms,
    );
  return [{ p, plan, total, inquiry, card }];
}

export type Offer = ReturnType<typeof offer>[number];
export function duration(plan: Plan) {
  if (plan.sellerTerms) return plan.sellerTerms.duration?.days ?? null;
  return /\d+\s+th\s*ng\s+warranty|\d+\s*-\s*\d+\s*days/i.test(plan.label)
    ? null
    : plan.durationDays;
}

const purposes: Record<Task, string> = {
  code: "برای پیدا کردن خطا و بازبینی کد",
  write: "برای نوشتن، بازنویسی و ترجمه",
  research: "برای جست‌وجو و جمع‌بندی منابع",
  photo: "برای ساخت و ویرایش تصویر",
  video: "برای ساخت ویدئو",
  auto: "برای خودکارسازی کارهای چندمرحله‌ای",
};
const noWarranty = /\b(?:non?|without)\s+warr(?:an|na)ty\b|\(NW\)/i;
const warrantyTime =
  /\b(?:warranty\s+(\d+)\s*(days?|d|hours?|h)|(\d+)\s*(days?|d|hours?|h)\s+(?:hold\s+)?warranty)\b/i;
const fullWarranty = /\bfull warranty\b|\bFW\b/i;
const html = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export function planName({ p, plan }: Offer) {
  // Drop only attributes repeated in the details. Preserve quotas, editions and restrictions.
  const label = plan.label
    .replace(/[\r\n]+/g, " ")
    .replace(/\bchat\s*gpt\b/gi, "ChatGPT")
    .replace(/\b(?:CDK\s+)?google ai pro\b/gi, "Gemini AI Pro")
    .replace(/\bxiaomi gemini pro\b/gi, "Gemini Pro (نسخهٔ شیائومی)")
    .replace(
      /\b(gemini|claude|grok|manus|perplexity|cursor|genspark|kimi|krea|plus|pro|ultra|max|business|team|basic)\b/gi,
      (word) => word[0]!.toUpperCase() + word.slice(1).toLowerCase(),
    )
    .replace(/\bminimax\b/gi, "MiniMax")
    .replace(noWarranty, "")
    .replace(/\bwarr(?:anty|naty)\s*\d+\s*(?:days?|d|hours?|h|months?|years?)\b/gi, "")
    .replace(/\b(?:(?:w|bh)\d+[hd]|\d+[hd]w)\b/gi, "")
    .replace(warrantyTime, "")
    .replace(fullWarranty, "")
    .replace(/\blink\b/gi, "لینک فعال‌سازی")
    .replace(/\bslot\b/gi, "")
    .replace(/\b(\d+)\s+th\s*ng\b/gi, "")
    .replace(/\s+-\s+\(/g, " (")
    .replace(/\)x(\d+)/gi, ") ×$1")
    .replace(/\bveo3\b/gi, "Veo 3")
    .replace(/\bflow\b/gi, "Flow")
    .replace(/(?<!\bno\s)(?<!\bnot\s)\b(?:needs?\s+card|card\s+(?:needed|required))\b/gi, "")
    .replace(/\bCDK\b/gi, plan.variant?.fulfillment === "CODE" ? "" : "کد فعال‌سازی")
    .replace(/\brenewable\b/gi, "قابل تمدید")
    .replace(/\bredeem\b/gi, plan.variant?.fulfillment === "CODE" ? "" : "فعال‌سازی")
    .replace(/\bcredit(s)?\b/gi, "اعتبار")
    .replace(
      /\b(\d+)\s*(?:months?|m|years?|y|days?|d)\b(?!\s*(?:credit|اعتبار|warranty))/gi,
      (match: string, n: string, offset: number, full: string) => {
        if (!duration(plan) || /warranty\s*$/i.test(full.slice(0, offset))) return match;
        const days = duration(plan)!;
        const count = Number(n);
        return (
          /(year|y)$/i.test(match)
            ? days === count * 365
            : /(months?|m)$/i.test(match)
              ? days === count * 30 || (count === 12 && days === 365)
              : days === count
        )
          ? ""
          : match;
      },
    )
    .replace(/\(\s*\)/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s·,–-]+|[\s·,–-]+$/g, "")
    .slice(0, 85);
  if (!label || /th\s*ng\s+warranty/i.test(label)) return p.name;
  return label.toLowerCase().includes(p.name.toLowerCase()) ||
    p.name.toLowerCase().startsWith(label.split(" ")[0]!.toLowerCase() + " ")
    ? label
    : p.name + " · " + label;
}

export function detail(x: Offer, index: number) {
  const { plan, total, card, inquiry } = x;
  const v = plan.variant;
  const days = duration(plan);
  const seller = plan.sellerTerms;
  const facts = [seller?.duration?.fa ?? (days ? num(days) + " روز" : "مدت اشتراک نامشخص")];
  if (v) {
    facts.push({ PERSONAL: "اختصاصی", TEAM: "تیمی", SHARED: "اشتراکی" }[v.access]);
    facts.push(
      { ACCOUNT: "حساب آماده", INVITE: "دعوت‌نامه", UPGRADE: "ارتقای حساب", CODE: "کد فعال‌سازی" }[
        v.fulfillment
      ],
    );
    if (!seller && v.warranty.kind === "WARRANTED" && !noWarranty.test(plan.label))
      facts.push(
        "ضمانت " +
          (v.warranty.coverage === "LOGIN" ? "ورود " : "") +
          num(v.warranty.days) +
          " روزه",
      );
  }
  const cover = plan.label.match(warrantyTime);
  if (/\bslot\b/i.test(plan.label)) facts.push("عضویت در فضای تیمی");
  if (seller) {
    facts.push(seller.warranty.fa);
    if (seller.note) facts.push(seller.note.fa);
  } else if (noWarranty.test(plan.label)) facts.push(loginGuarantee.fa);
  else if (v?.warranty.kind !== "WARRANTED") {
    if (cover)
      facts.push(
        "ضمانت " +
          num(Number(cover[1] ?? cover[3])) +
          (/^h/i.test(cover[2] ?? cover[4]!) ? " ساعته" : " روزه"),
      );
    else if (fullWarranty.test(plan.label)) facts.push("ضمانت طبق شرایط پلن");
    else facts.push(loginGuarantee.fa);
  }
  if (card) facts.push("نیازمند کارت");
  if (inquiry) facts.push("فقط استعلام");
  else if (v?.delivery === "MANUAL") facts.push("تحویل دستی");
  return (
    "<b>" +
    num(index + 1) +
    ") " +
    html(planName(x)) +
    "</b>\n" +
    facts.join(" · ") +
    "\n" +
    num(total) +
    " تومان" +
    (plan.quoteRequired ? " (تخمینی)" : "")
  );
}

function recommendation(task: Task | null, picks: Offer[]) {
  const a = picks[0]!,
    b = picks[1];
  const name = html(planName(a));
  const lead = task ? purposes[task] : "بین این پلن‌ها";
  const opening = a.inquiry
    ? lead + "، اول قیمت و موجودی <b>" + name + "</b> را از پشتیبانی بپرس."
    : lead +
      "، " +
      (a.card ? "اگر کارت لازم را داری، " : "") +
      "پیشنهاد من <b>" +
      name +
      "</b> است.";
  const reasons: string[] = [];
  const days = duration(a.plan),
    other = b && duration(b.plan);
  if (b && days && other && days > other && a.total === b.total) {
    reasons.push(
      "با همان هزینهٔ " +
        html(planName(b)) +
        "، " +
        num(days - other) +
        " روز بیشتر فرصت داری" +
        (task
          ? {
              code: " روی پروژه‌هایت کار کنی.",
              write: " متن‌هایت را مرحله‌به‌مرحله بازنویسی کنی.",
              research: " منابع پروژه‌ات را بررسی کنی.",
              photo: " طرح‌های مختلف را امتحان کنی.",
              video: " روی کلیپ‌هایت کار کنی.",
              auto: " کارهای تکراری‌ات را خودکار کنی.",
            }[task]
          : " از اشتراکت استفاده کنی."),
    );
  } else if (b && a.total < b.total) {
    reasons.push("برای کل دوره " + num(b.total - a.total) + " تومان کمتر از گزینهٔ دوم می‌پردازی.");
    if (days && other && days !== other)
      reasons.push(
        "گزینهٔ " +
          (days > other ? "اول" : "دوم") +
          " " +
          num(Math.abs(days - other)) +
          " روز بیشتر اعتبار دارد.",
      );
  } else if (b && b.inquiry && !a.inquiry) {
    reasons.push("می‌توانی مستقیم سفارش بدهی، ولی گزینهٔ دوم به استعلام نیاز دارد.");
  } else if (b && b.card && !a.card) {
    reasons.push("برای گزینهٔ دوم باید کارت داشته باشی.");
  } else if (!b && days) {
    reasons.push("این پلن " + num(days) + " روز اعتبار دارد و در محدودهٔ انتخابت است.");
  }
  if (task === "code" && a.p.slug === "cursor")
    reasons.push("اگر دوست داری در همان ویرایشگر روی کدت کار کنی، این انتخاب برایت مناسب است.");
  if (task === "research" && a.p.slug === "perplexity")
    reasons.push("برای دنبال کردن منبع هر پاسخ و بررسی مقاله‌ها انتخاب مناسبی است.");
  const mode = a.plan.variant?.fulfillment;
  if (mode === "CODE") {
    reasons.push("قبل از خرید، سازگاری کد فعال‌سازی با حسابت را بررسی کن.");
    if (b?.plan.variant?.fulfillment === "ACCOUNT")
      reasons.push(
        "\n\nاگر ترجیح می‌دهی حساب آماده بگیری، <b>" +
          html(planName(b)) +
          "</b> برایت راحت‌تر است.",
      );
  } else if (mode === "ACCOUNT") {
    reasons.push("حساب آماده می‌گیری و لازم نیست اشتراک را روی حساب خودت فعال کنی.");
  } else if (mode === "UPGRADE")
    reasons.push("اگر می‌خواهی روی حساب فعلی‌ات بمانی، این پلن همان حساب را ارتقا می‌دهد.");
  else if (mode === "INVITE") reasons.push("دسترسی این پلن با دعوت‌نامه فعال می‌شود.");
  if (!reasons.length)
    reasons.push("از بین گزینه‌های موجود، هزینهٔ کل و شرایط فعال‌سازی را در اولویت گذاشتم.");
  return [opening, ...reasons].join(" ").replace(/ +\n/g, "\n");
}

async function show(
  ctx: Context,
  key: string,
  limit: number,
  lookup: CatalogLookup,
  preferences: Preferences,
) {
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
    .filter((x) => matches(x, preferences))
    .sort(
      (a, b) =>
        Number(a.inquiry) - Number(b.inquiry) ||
        Number(a.card) - Number(b.card) ||
        a.total - b.total ||
        (duration(b.plan) ?? 0) - (duration(a.plan) ?? 0),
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
    if (task && picks.length >= 2 && picks[0]!.p.slug !== picks[1]!.p.slug) break;
    if (picks.includes(x)) continue;
    if (
      task &&
      x.plan.variant &&
      picks.some(
        (y) =>
          y.p.slug === x.p.slug &&
          y.total <= x.total &&
          y.plan.variant?.fulfillment === x.plan.variant?.fulfillment &&
          y.plan.variant?.access === x.plan.variant?.access &&
          duration(y.plan) === duration(x.plan),
      )
    )
      continue;
    picks.push(x);
  }
  const cap = Number.isFinite(limit) ? " تا " + num(limit) + " تومان" : "";
  if (!picks.length) {
    await say(
      ctx,
      [
        "برای " +
          (task ? task[0] : (products[0]?.name ?? "این محصول")) +
          cap +
          "، فعلاً پلنی پیدا نکردم که همهٔ شرایطت را داشته باشد.",
        requestedFeatures(preferences).join(" · "),
        preferences.warranty ? "فقط ضمانت‌هایی با مدت مشخص را در نظر گرفتم." : "",
        preferences.warranty
          ? "اگر ضمانت برایت ضروری است، می‌توانی بودجه را تغییر بدهی یا از پشتیبانی بپرسی. اگر نه، بنویس «ضمانت لازم نیست»."
          : "می‌توانی بودجه را تغییر بدهی یا برای بررسی موجودی از پشتیبانی بپرسی.",
      ]
        .filter(Boolean)
        .join("\n\n"),
      Markup.inlineKeyboard([
        [
          button("تغییر بودجه", key),
          Markup.button.url("💬 پشتیبانی", siteUrl("/fa/support", "bot-guide")),
        ],
        [Markup.button.callback("« بازگشت", "guide:menu"), home],
      ]),
    );
    return;
  }
  // The best match is highlighted; links say where in the bot they came from.
  const rows = picks.map((x, i) => [
    styled(
      Markup.button.url(
        num(i + 1) + (x.inquiry ? " · استعلام " : " · 🛒 خرید ") + planName(x).slice(0, 42),
        siteUrl("/fa/products/" + x.p.slug + "?plan=" + encodeURIComponent(x.plan.id), "bot-guide"),
      ),
      i === 0 ? "primary" : undefined,
    ),
  ]);
  const compare = task
    ? [...new Set(picks.map((x) => x.p.slug))].map((slug) => [
        button(
          "مقایسهٔ پلن‌های " + picks.find((x) => x.p.slug === slug)!.p.name.slice(0, 32),
          "p-" + slug + ":" + (Number.isFinite(limit) ? limit : "all"),
        ),
      ])
    : [];
  await say(
    ctx,
    [
      recommendation(task ? (key as Task) : null, picks),
      "<b>" +
        (task ? "انتخاب‌های من" + cap : "مقایسهٔ پلن‌های " + html(picks[0]!.p.name) + cap) +
        "</b>",
      picks.map(detail).join("\n\n"),
      ...(preferences.noCard
        ? [
            "در مشخصات این گزینه‌ها نیازی به کارت ذکر نشده. پیش از پرداخت، شرایط فعال‌سازی را تأیید کن.",
          ]
        : []),
      picks.some((x) => x.plan.quoteRequired)
        ? "قیمت‌ها برای کل دوره‌اند. مبلغ نهایی را در سایت بررسی کن."
        : "مبلغ‌ها برای کل دوره‌اند. پیش از پرداخت، شرایط پلن را بررسی کن.",
    ].join("\n\n"),
    {
      ...Markup.inlineKeyboard([
        ...rows,
        ...compare,
        [button("تغییر بودجه", key)],
        [Markup.button.callback("« بازگشت", "guide:menu"), home],
      ]),
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    },
  );
}

// A tapped guide button replaces its own message, so browsing budgets and
// plans keeps one message instead of stacking a new one per tap.
type ReplyExtra = Parameters<Context["reply"]>[1];
async function say(ctx: Context, text: string, extra?: ReplyExtra) {
  const message = ctx.callbackQuery?.message;
  if (message && "text" in message) {
    try {
      await ctx.editMessageText(text, extra as Parameters<Context["editMessageText"]>[1]);
      return;
    } catch (error) {
      if (/not modified/i.test(String((error as { description?: string }).description ?? error)))
        return;
    }
  }
  await ctx.reply(text, extra);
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
  const changes = callback || reset ? {} : preferenceChanges(text);
  if (state?.preferences?.warranty === "FULL" && changes.warranty === "ANY")
    changes.warranty = "FULL";
  const requested = Object.keys(changes).length > 0;
  const pref: Preferences =
    reset || (callback && text === "guide:menu") ? {} : { ...state?.preferences, ...changes };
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
    const hint = /بودجه|پیشنهاد|راهنما|مقایسه|تفاوت|بدون سقف|میلیون|هزار|تومن|تومان|^\/guide/.test(
      text,
    );
    if (
      !state &&
      !requested &&
      !hint &&
      !topic &&
      !/^\d{5,}$|^[۰-۹]{5,}$/.test(text) &&
      !(named && /\d{4}|[۰-۹]{4}/.test(text))
    )
      return false;
    key = named ? "p-" + named : (topic ?? state?.key);
    amount = /بدون (سقف|محدودیت)/.test(query)
      ? Infinity
      : readBudget(query.replace(warrantyTerm, " "));
    if (amount === undefined && key && state?.budget && (topic || named || requested))
      amount = state.budget;
    if (amount === undefined && named && /مقایسه|تفاوت/.test(text)) amount = Infinity;
  }
  pending.delete(id);
  if (key && !key.startsWith("p-") && !Object.hasOwn(tasks, key)) return true;
  if (key && amount) {
    remember(id, key, amount, pref);
    await show(ctx, key, amount, lookup, pref);
  } else if (key) {
    remember(id, key, undefined, pref);
    await say(
      ctx,
      (amount === null ? "مبلغ را متوجه نشدم. " : "") +
        "بودجهٔ کل خریدت چند تومان است؟ مثلاً ۸۵۰۰۰۰ یا ۱٫۵ میلیون. فقط مبلغ را بفرست.",
      prices(key),
    );
  } else {
    remember(id, undefined, amount && Number.isFinite(amount) ? amount : undefined, pref);
    await say(
      ctx,
      (amount === null ? "مبلغ نامعتبر بود. " : "") +
        "برای چه کاری اشتراک می‌خواهی؟" +
        (amount && Number.isFinite(amount) ? " سقف خرید: " + num(amount) + " تومان" : "") +
        "\nمی‌توانی بنویسی «برای برنامه‌نویسی تا ۲ میلیون تومان» یا نام یک محصول را بفرستی. رمز یا اطلاعات کارت نفرست.",
      Markup.inlineKeyboard([
        ...choices(amount ?? undefined).reply_markup.inline_keyboard,
        [
          Markup.button.url("🗂 همهٔ محصولات", siteUrl("/fa/products", "bot-guide")),
          Markup.button.url("💱 پرداخت ارزی", siteUrl("/fa/currency-payment", "bot-guide")),
        ],
        [home],
      ]),
    );
  }
  return true;
}
