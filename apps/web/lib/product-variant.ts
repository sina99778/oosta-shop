type LocalTerm = {fa:string; en:string};
export type SellerTerms = { activationCode?: boolean; duration:LocalTerm|null; warranty:LocalTerm; note:LocalTerm|null };
export type ProductVariant = {
  plan: string;
  access: "PERSONAL" | "SHARED" | "TEAM";
  fulfillment: "ACCOUNT" | "INVITE" | "CODE" | "UPGRADE";
  delivery: "AUTOMATIC" | "MANUAL";
  warranty: { kind: "NONE" | "WARRANTED"; days: number; coverage: "NONE" | "LOGIN" | "FULL" };
  region: string;
  quota: string;
};
export type SupplierMapping = {
  supplier: string;
  externalId: string;
  fingerprint: string;
  automaticVerified?: boolean;
  variantKey?: string;
};

// Supplier spellings for "no warranty"; such plans carry the Oosta login guarantee instead.
const noWarrantyPattern =
  /\b(?:(?:no|non|not(?:\s+under)?|without(?:\s+a)?)\s+(?:warr(?:anty|naty)|guaranteed?)|nw)\b/gi;

const warrantyTerms: [RegExp, string][] = [
  [/\bwarr(?:anty|naty)\s+\d+\s*(?:days?|months?|years?|hours?|d|m|y|h)\b/gi, ""],
  [
    /\b(?:with\s+)?\d+(?:\s*(?:to|[-–])\s*\d+)?\s*[- ]?\s*(?:days?|months?|years?|hours?|d|m|y|h)\s+(?:full\s+)?warr(?:anty|naty)\b/gi,
    "",
  ],
  [/\b(?:with\s+)?(?:full\s+warrant(?:y|naty)|fw)\b/gi, ""],
  [noWarrantyPattern, ""],
  [/\b(?:w\d+d|bh\d+h)\b/gi, ""],
  [/\bwarr(?:anty|naty)\s*(?:\d+\s*(?:days?|months?|years?|hours?|d|m|y|h))?/gi, ""],
];

const planTerms: [RegExp, string][] = [
  [/\b(\d+(?:\s*[-–]\s*\d+)?)\s*[- ]?\s*(?:years?|yrs?|y)\b/gi, "$1 ساله"],
  [
    /\b(\d+(?:\s*[-–]\s*\d+)?)\s*[- ]?\s*(?:months?|mos?|m)\b(?!\s*(?:tokens?|credits?))/gi,
    "$1 ماهه",
  ],
  [/\b(\d+(?:\s*[-–]\s*\d+)?)\s*[- ]?\s*(?:days?|d)\b/gi, "$1 روزه"],
  [/\bwithout (?:a )?card\b|\bno card(?: needed)?\b/gi, "بدون نیاز به کارت"],
  [
    /\bcdk\s*[-–]\s*redeem code\b|\b(?:redeem code|activation code|cdk|licen[cs]e key|key)\b/gi,
    "کد فعال‌سازی",
  ],
  [/\b(?:activation link|redeem link)\b/gi, "لینک فعال‌سازی"],
  [/\b(?:private|personal|individual|ready) account\b/gi, "اکانت اختصاصی"],
  [/\b(?:admin dashboard|admin panel|admin pannel|panel)\b/gi, "پنل مدیریت"],
  [/\b(?:slot invite for )?(\d+)\s+(permanent\s+)?slots?\b/gi, "$1 جای دعوت $2"],
  [/^slot\s*[-–]\s*(?=.*\binvite\b)/i, ""],
  [
    /\b(?:invite slot|slot invite|family slot|team slot|invites?|invitations?|slot[st]?)\b/gi,
    "دعوت",
  ],
  [/\b(?:auto delivery|automatic delivery)\b/gi, "تحویل خودکار"],
  [/\bmanual delivery\b/gi, "تحویل دستی"],
  [/\b(?:accounts?|acc)\b/gi, "اکانت"],
  [/\bsubscription\b/gi, "اشتراک"],
  [/\b(?:education|edu|student)\b/gi, "آموزشی"],
  [/\b(?:personal|individual|private)\b/gi, "اختصاصی"],
  [/\bshared\b/gi, "اشتراکی"],
  [/\bteam\b/gi, "تیمی"],
  [/\b(?:admin|administrator)\b/gi, "مدیر"],
  [/\bworkspace\b/gi, "فضای کاری"],
  [/\b(?:upgrade|upgrading)\b/gi, "ارتقای حساب"],
  [/\b(?:renewal|extended)\b/gi, "تمدید"],
  [/\bactivation\b/gi, "فعال‌سازی"],
  [/\bdevices?\b/gi, "دستگاه"],
  [/\bseats?\b/gi, "کاربر"],
  [/\b(?:gb|gigabytes?)\b/gi, "گیگابایت"],
  [/\b(?:tb|terabytes?)\b/gi, "ترابایت"],
  [/\bcredits?\b/gi, "اعتبار"],
  [/\btokens?\b/gi, "توکن"],
  [/\bunlimited\b/gi, "نامحدود"],
  [/\blifetime\b|\bpermanent\b/gi, "دائمی"],
  [/\b(?:officially owned|official|real money|super good)\b/gi, ""],
  [/\b(?:link)\b/gi, "لینک"],
  [/\b(?:people|users)\b/gi, "نفر"],
  [/\bdrive\b/gi, "فضای ذخیره‌سازی"],
  [/\bfor(?:\s+(?=\d|[۰-۹])|\s*$)/gi, ""],
  [/\b(?:gg\s*pay|gpay)\b/gi, ""],
  [/\bbest\s+seller\b/gi, ""],
  [/\bslott\b/gi, "دعوت"],
  [/\bchatgpt\s+pro\b/gi, "ChatGPT Pro"],
  [/\bchatgpt\s+business\b/gi, "ChatGPT Business"],
  [/\bgemini\s+pro\b/gi, "Gemini Pro"],
  [/\(awesome\)/gi, ""],
  [/\baccess\b/gi, "دسترسی"],
  [/\bgift\b/gi, "هدیه"],
  [/\b(?:random)\b/gi, "متغیر"],
  [/\b(?:all apps|full app)\b/gi, "همهٔ برنامه‌ها"],
  [/\b(?:login)\b/gi, "ورود"],
];

// Some legacy imports have a corrupted term followed by a warranty length.
const unclearTerm = /\b\d+\s+th\s*ng\b(?=\s+warranty\s+\d+\s*d(?:ays?)?\b)/i;

export function requiresDurationCheck(plan: {label?:string; durationDays?:number|null}) {
  const label = plan.label ?? "";
  const warranty = label.match(/\bwarranty\s+(\d+)\s*d(?:ays?)?\b/i);
  return unclearTerm.test(label) && !!warranty && Number(warranty[1]) === plan.durationDays;
}

export function purchasePlanLabel(label: string, fa: boolean): string {
  label = label.replace(unclearTerm, "");
  if (fa) label = label.replace(/\bchat\s*gpt\b/gi,"ChatGPT")
    .replace(/\(\s*auto add\s*\)|\b(?:pix|sale)\b/gi, "")
    .replace(/\bbusiness\b/gi,"Business")
    .replace(/\bcapcut pro\b/gi,"CapCut Pro")
    .replace(/\bx(\d+)\s*quota\b/gi,"با سهمیهٔ $1 برابر")
    .replace(/\bquota\b/gi,"سهمیه")
    .replace(/\bx2\b/gi,"با سهمیهٔ ۲ برابر")
    .replace(/\(old x5\)\s*in-app/gi,"(خرید درون‌برنامه‌ای)")
    .replace(/\bch nh ch\b/gi,"")
    .replace(/\b1 N m\b/g,"۱ ساله")
    .replace(/\b30TB\b/gi,"۳۰ ترابایت")
    .replace(/\b(\d+)\s+th\s*ng\b/gi, "$1 month");
  if (fa) label = label.replace(/(?<!\bno\s)(?<!\bnot\s)\b(?:needs?\s+card|card\s+(?:needed|required))\b/gi,"نیاز به کارت")
    .replace(/\b(\d+)\s*h\s*hold\b/gi,"انتظار $1 ساعته")
    .replace(/\brenewable\b/gi,"قابل تمدید").replace(/\s*\(\s*/g," (");
  return planDisplayLabel(label, fa);
}

export function planDisplayLabel(label: string, fa: boolean): string {
  label = label.replace(/([)\]])(?=[\p{L}\p{N}])/gu, "$1 ");
  const clean = (title: string) =>
    title
      .replace(/\(\s*\)|\[\s*\]/g, "")
      .replace(/\s*·(?:\s*·)+\s*/g, " · ")
      .replace(/\s+/g, " ")
      .replace(/^[\s·,–-]+|[\s·,–-]+$/g, "");
  label = label.replace(/\b(?:w|bh)\d+h\b|\b\d+\s*[dh]w\b/gi,"");
  const neutral = warrantyTerms.reduce(
    (text, [pattern, value]) => text.replace(pattern, value),
    label,
  );
  if (!fa) return clean(neutral) || "Subscription";
  const title = /\bcanva\b/i.test(label)
    ? neutral
        .replace(/\b(?:education|edu|student) accounts?\b/gi, "اکانت دانشجویی")
        .replace(/\b(?:education|edu|student)\b/gi, "دانشجویی")
    : neutral;
  const translated = planTerms.reduce(
    (value, [pattern, replacement]) => value.replace(pattern, replacement),
    title,
  );
  return clean(translated).replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)]) || "اشتراک";
}

export function planOptionValue(value: string, fa: boolean): string {
  if (value === "UNSPECIFIED") return fa ? "مشخص نشده" : "Unspecified";
  if (fa && value === "US") return "آمریکا";
  if (fa && value === "GLOBAL") return "جهانی";
  return planDisplayLabel(value, fa);
}
export type PlanTrustSummary = {
  warranty: string;
  delivery: string;
  access: string;
};

const accessLabels = {
  PERSONAL: { fa: "اختصاصی", en: "Individual" },
  SHARED: { fa: "اشتراکی", en: "Shared" },
  TEAM: { fa: "تیمی", en: "Team" },
} as const;

const fulfillmentLabels = {
  ACCOUNT: { fa: "اکانت آماده", en: "Ready account" },
  INVITE: { fa: "اینوایتی", en: "Invitation" },
  CODE: { fa: "کد فعال‌سازی", en: "Redeem code" },
  UPGRADE: { fa: "فعال‌سازی روی حساب", en: "Account upgrade" },
} as const;

function deliveryLabel(delivery: ProductVariant["delivery"], fa: boolean): string {
  return delivery === "AUTOMATIC"
    ? fa
      ? "تحویل خودکار"
      : "Automatic delivery"
    : fa
      ? "تحویل دستی"
      : "Manual delivery";
}

function warrantyLabel(
  warranty: ProductVariant["warranty"],
  fa: boolean,
  loginText: { fa: string; en: string },
): string {
  if (warranty.kind === "NONE") return oostaLoginWarrantyLabel(fa);
  const days = `${warranty.days.toLocaleString(fa ? "fa-IR" : "en-US")} ${fa ? "روز ضمانت" : "days warranty"}`;
  if (warranty.coverage === "FULL") return `${days} · ${fa ? "پوشش کامل" : "Full coverage"}`;
  if (warranty.coverage === "LOGIN") return `${days} · ${fa ? loginText.fa : loginText.en}`;
  return days;
}

export function oostaLoginWarrantyLabel(fa: boolean): string {
  return fa ? "ضمانت لاگین اوستا ای آی" : "Oosta AI initial sign-in guarantee";
}

/** Build scannable warranty, delivery, and access rows for the buy box. */
export function purchaseTrustSummary(...args: Parameters<typeof planTrustSummary>) {
  const [plan, locale, options] = args;
  const summary = planTrustSummary(plan, locale, { ...options, confirmDuration: requiresDurationCheck(plan) });
  return { ...summary, delivery: summary.delivery.replace("اینوایتی", "دعوت‌نامه") };
}

export function planTrustSummary(
  plan: {
    label?: string;
    sellerTerms?: SellerTerms;
    durationDays?: number | null;
    quoteRequired?: boolean;
    variant?: ProductVariant | null;
  },
  locale: "fa" | "en",
  options?: { cardToCard?: boolean; confirmDuration?: boolean },
): PlanTrustSummary {
  const fa = locale === "fa";
  const lang = fa ? "fa" : "en";
  const variant = plan.variant ?? null;

  const seller = plan.sellerTerms;
  const warranty = seller ? [seller.warranty[lang],seller.note?.[lang]].filter(Boolean).join(" · ") : variant
    ? (variant.warranty.kind === "NONE" ? statedWarrantyLabel(plan.label, fa) : null) ??
      warrantyLabel(variant.warranty, fa, { fa: "فقط مشکل ورود", en: "Login issues only" })
    : oostaLoginWarrantyLabel(fa);

  const deliveryKind = seller?.activationCode && variant?.fulfillment === "ACCOUNT"
    ? (fa ? "کد یا لینک فعال‌سازی" : "Activation code or link")
    : variant && fulfillmentLabels[variant.fulfillment][lang];
  const baseDelivery = variant
    ? `${deliveryKind} · ${deliveryLabel(variant.delivery, fa)}`
    : fa
      ? "تحویل طبق مشخصات پلن"
      : "Delivery per plan details";
  const delivery = options?.cardToCard
    ? `${baseDelivery}${fa ? " (کارت‌به‌کارت پس از تأیید رسید)" : " (card transfer after receipt approval)"}`
    : baseDelivery;

  const duration = seller ? (seller.duration?.[lang] ?? (fa ? "مدت اشتراک نامشخص" : "Duration unspecified")) : options?.confirmDuration
    ? (fa ? "تأیید مدت با پشتیبانی پیش از خرید" : "Confirm duration with support before purchase")
    : plan.durationDays == null
      ? plan.quoteRequired
        ? fa
          ? "طبق مشخصات پلن"
          : "Per plan details"
        : fa
          ? "بدون انقضا"
          : "Perpetual"
      : `${plan.durationDays.toLocaleString(fa ? "fa-IR" : "en-US")} ${fa ? "روز" : "days"}`;

  const access = variant
    ? [
        accessLabels[variant.access][lang],
        duration,
        variant.region === "UNSPECIFIED" ? null : planOptionValue(variant.region, fa),
        variant.quota === "UNSPECIFIED" ? null : planOptionValue(variant.quota, fa),
      ]
        .filter(Boolean)
        .join(" · ")
    : `${duration} · ${fa ? "نوع دسترسی مشخص نشده" : "Access type unspecified"}`;

  return { warranty, delivery, access };
}

export function variantDescription(v: ProductVariant, fa: boolean, label?: string): string {
  const lang = fa ? "fa" : "en";
  const warranty =
    (v.warranty.kind === "NONE" ? statedWarrantyLabel(label, fa) : null) ??
    warrantyLabel(v.warranty, fa, { fa: "مشکل ورود", en: "Login only" });
  return [
    accessLabels[v.access][lang],
    fulfillmentLabels[v.fulfillment][lang],
    warranty,
    deliveryLabel(v.delivery, fa),
    v.region === "UNSPECIFIED" ? null : planOptionValue(v.region, fa),
    v.quota === "UNSPECIFIED" ? null : planOptionValue(v.quota, fa),
  ]
    .filter(Boolean)
    .join(" · ");
}

const persianWarrantyDurationPattern =
  /ضمانت\s*(?:کامل\s*)?([۰-۹\d]+)\s*(روزه|روز|ساعته|ساعت|ماهه|ماه)/;
const englishWarrantyPatterns: RegExp[] = [
  /\bwarr(?:anty|naty)\s+(\d+)\s*(days?|d|hours?|hrs?|h|months?|mos?|m)\b/i,
  /\b(?:w|bh)(\d+)([hd])\b/i,
  /\b(\d+)\s*([hd])w\b/i,
  /\b(?:with\s+)?(\d+)\s*[- ]?\s*(days?|d|hours?|hrs?|h|months?|mos?|m)\s+(?:full\s+)?warr(?:anty|naty)\b/i,
  /\bw(\d+)(d)\b/i,
  /\bbh(\d+)(h)\b/i,
];

function toPersianDigits(digits: string): string {
  return digits.replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)]);
}

function toLatinDigits(digits: string): string {
  return digits.replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)));
}

export function statedWarrantyLabel(label: string | undefined, fa: boolean): string | null {
  if (!label) return null;
  if (new RegExp(noWarrantyPattern.source, "i").test(label) || /بدون\s*ضمانت/.test(label)) {
    return null;
  }
  for (const pattern of englishWarrantyPatterns) {
    const match = label.match(pattern);
    if (match) {
      const count = String(Number(match[1]));
      const unit = match[2].toLowerCase();
      const faDigits = toPersianDigits(count);
      if (unit.startsWith("h")) {
        return fa ? `ضمانت ${faDigits} ساعته` : `${count}-hour warranty`;
      }
      if (unit.startsWith("m")) {
        return fa ? `ضمانت ${faDigits} ماهه` : `${count}-month warranty`;
      }
      return fa ? `ضمانت ${faDigits} روزه` : `${count}-day warranty`;
    }
  }
  const persianMatch = label.match(persianWarrantyDurationPattern);
  if (persianMatch) {
    const count = String(Number(toLatinDigits(persianMatch[1])));
    const unit = persianMatch[2];
    const faDigits = toPersianDigits(count);
    if (unit.startsWith("ساعت")) {
      return fa ? `ضمانت ${faDigits} ساعته` : `${count}-hour warranty`;
    }
    if (unit.startsWith("ماه")) {
      return fa ? `ضمانت ${faDigits} ماهه` : `${count}-month warranty`;
    }
    return fa ? `ضمانت ${faDigits} روزه` : `${count}-day warranty`;
  }
  if (/\b(?:full\s+warr(?:anty|naty)|fw)\b/i.test(label) || /ضمانت\s*کامل/.test(label)) {
    return fa ? "ضمانت کامل" : "Full warranty";
  }
  return null;
}

export function planDedupeKey(plan: {
  sellerTerms?: SellerTerms;
  id: string;
  label: string;
  durationDays?: number | null;
  variant?: ProductVariant | null;
}): string {
  if (!plan.variant) return plan.id;
  const normalizedLabel = planDisplayLabel(plan.label, true)
    .replace(/\s*·?\s*ضمانت\s*(?:کامل\s*)?[۰-۹\d]+\s*روزه/g, "")
    .replace(/\s*·?\s*ضمانت\s*کامل/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return JSON.stringify([
    normalizedLabel,
    plan.sellerTerms ?? null,
    statedWarrantyLabel(plan.label, false) ?? "",
    plan.durationDays ?? null,
    plan.variant.plan.toLowerCase(),
    plan.variant.access,
    plan.variant.fulfillment,
    plan.variant.delivery,
    plan.variant.warranty.kind,
    plan.variant.warranty.days,
    plan.variant.warranty.coverage,
    plan.variant.region,
    plan.variant.quota,
  ]);
}
