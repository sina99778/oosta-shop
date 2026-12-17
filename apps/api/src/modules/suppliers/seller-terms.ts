// Expose controlled facts only. Never copy free-form supplier descriptions into public DTOs.
import { createHash } from "node:crypto";
import reviewed from "./reviewed-terms.json";

type Input = { name: string; description: string; warranty: { days: number } };
const time = String.raw`\b(\d{1,4})(?:\s*(?:-|to)\s*(\d{1,4}))?\s*-?\s*(months?|mos?|years?|yrs?|days?|hours?|hrs?|[dmyh])\b(?!\s*(?:credits?|tokens?|old|hold|points?))`;
const after = new RegExp(
  String.raw`\b(?:warranty|guarantee|bh)\s*(?:for|of)?\s*[:=]?\s*` + time,
  "i",
);
const before = new RegExp(time + String.raw`\s+(?:warranty|guarantee|bh)\b`, "i");
const short = /\b(?:w|bh)(\d{1,4})([dh])\b|\b(\d{1,4})\s*([dh])w\b/i;
const none = /\b(?:no|non|not|without)(?: a)? (?:warranty|guaranteed?)\b|\bnw\b|khong bh/i;
const full = /\b(?:fw|full(?: time)? (?:warranty|bh))\b/i;
function normalize(s: string) {
  return s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/đ/g, "d")
    .replace(/[–—~]/g, "-")
    .replace(/warrnaty/g, "warranty")
    .replace(/bao hanh/g, "bh")
    .replace(/thang|th ng/g, "month")
    .replace(/ngay/g, "day")
    .replace(/\bgio\b/g, "hour")
    .replace(/\bnam\b/g, "year")
    .replace(/\s+/g, " ");
}
function period(n: string, end: string | undefined, unit: string) {
  const first = Number(n),
    last = Number(end || n),
    u = unit[0]!;
  if (!first || last < first) return null;
  const range = first === last ? String(first) : first + "–" + last;
  const hours = first !== last ? null : first * ({ h: 1, d: 24, m: 720, y: 8760 }[u] ?? 0);
  const fa =
    range.replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[Number(d)]) +
    " " +
    { h: "ساعت", d: "روز", m: "ماه", y: "سال" }[u];
  const en =
    range + " " + { h: "hour", d: "day", m: "month", y: "year" }[u] + (last === 1 ? "" : "s");
  return {
    fa,
    en,
    hours,
    days: hours && hours % 24 === 0 ? (u === "m" && first === 12 ? 365 : hours / 24) : null,
  };
}
function fromMatch(m: RegExpMatchArray | null) {
  return m ? period(m[1]!, m[2], m[3]!) : null;
}
function split(s: string) {
  const name = normalize(s)
    .replace(/\b(?:live|aged?)\s+\d+\s*(?:h|days?)\b/g, " ")
    .replace(/\b365\s*-\s*(?=\d+\s*year)/g, "365 ");
  // In "30 days warranty 24H" the period after warranty is the coverage.
  const a = name.match(after);
  const b = a ? null : name.match(before);
  const c = name.match(short);
  const coverage =
    fromMatch(a || b) ?? (c ? period(c[1] || c[3]!, undefined, c[2] || c[4]!) : null);
  let rest = name.replace(after, " ").replace(short, " ");
  if (!a) rest = rest.replace(before, " ");
  const terms = Array.from(rest.matchAll(new RegExp(time, "gi")), fromMatch);
  const duration = terms.length === 1 ? terms[0] : null;
  return { duration, coverage, name, rest, ambiguous: terms.length > 1 };
}
export function subscription(name: string) {
  const { duration, rest } = split(name);
  if (duration) return duration;
  if (/\b(?:lifetime|permanent|oem key)\b/.test(rest))
    return { fa: "دائمی", en: "Lifetime", days: null, hours: null };
  return null;
}
// Store coverage is limited to delivery and initial sign-in/activation.
export const loginGuarantee = {
  fa: "ضمانت لاگین اوستا ای آی",
  en: "Oosta AI initial sign-in guarantee",
} as const;

// Exact versions only. A change to the title, description or declared coverage invalidates a review.
function facts(o: Input) {
  const result = inferredFacts(o);
  const digest = createHash("sha256")
    .update(JSON.stringify([o.name, o.description, o.warranty.days]))
    .digest("hex");
  const entry = (reviewed as Record<string, {
    activationCode?: boolean;
    duration?: string[];
    coverage?: (string | number | null)[];
    note?: string[];
  }>)[digest];
  if (!entry) return { ...result, activationCode: false };
  const { duration, coverage, note } = entry;
  return {
    ...result,
    activationCode: entry.activationCode === true,
    ...(duration && { duration: period(duration[0]!, duration[1], duration[2]!) }),
    ...(coverage && {
      text: { fa: String(coverage[0]), en: String(coverage[1]) },
      hours: typeof coverage[2] === "number" ? coverage[2] : null,
      full: false,
    }),
    ...(note && { note: { fa: note[0]!, en: note[1]! } }),
  };
}

function inferredFacts(o: Input) {
  const { coverage, name, ambiguous } = split(o.name);
  const desc = normalize(o.description);
  if (/pro package warranty is provided.*issues related to login or functionality are not covered/.test(desc)) {
    return {duration: subscription(o.name), hours:null, full:false,
      text:{fa:"ضمانت اشتراک",en:"Subscription coverage"},
      note:{fa:"خطای ورود و عملکرد برنامه تحت پوشش نیست",en:"Login and app issues excluded"}};
  }
  const explicit = desc.match(
    /\b(?:duration|subscription period|thoi han|thoi gian su dung)\s*[:=-]?\s*(\d{1,4})\s*(months?|years?|days?|hours?|[dmyh])\b/,
  );
  const described = explicit ? period(explicit[1]!, undefined, explicit[2]!) : null;
  const title = /monthly credits do not expire/.test(desc) && /credit/.test(name)
    ? { fa: "اعتبار مصرفی بدون انقضا", en: "Non-expiring credits", days: null, hours: null }
    : subscription(o.name);
  const duration =
    ambiguous || (title && described && title.days !== described.days)
      ? null
      : (title ?? described);
  const declared = o.warranty.days > 0 ? period(String(o.warranty.days), undefined, "d") : null;
  // Prefer explicitly labelled warranty periods. Flag differing numbers instead of picking one.
  const forward = Array.from(desc.matchAll(new RegExp(after.source, "gi")), fromMatch);
  const reverse = Array.from(
    desc.replace(new RegExp(after.source, "gi"), " ").matchAll(new RegExp(before.source, "gi")),
    fromMatch,
  );
  const extra = forward[0] ?? reverse[0];
  const excluded =
    /non warranty cac van de|no warranty (?:for|if|when|on|after)|khong bh (?:khi|doi voi|cho|neu)|tu choi bh|does not warranty|warranty only covers|no warranty in case/.test(
      desc,
    );
  const denied =
    none.test(name) ||
    none.test(
      desc.replace(
        /non warranty cac van de|no warranty (?:for|if|when|on|after|in case)|khong bh (?:khi|doi voi|cho|neu)|does not warranty/g,
        " ",
      ),
    );
  const values = [declared, coverage, ...forward, ...reverse].filter(Boolean);
  const term = declared ?? coverage ?? extra;
  const conflict = values.some((x) => x?.hours !== term?.hours) || (denied && !!term);
  const fw = full.test(name) || full.test(desc);
  const text = conflict
    ? null
    : denied
      ? loginGuarantee
      : term
        ? { fa: "ضمانت " + term.fa, en: "Warranty " + term.en }
        : fw && !excluded
          ? { fa: "ضمانت کامل، مدت جداگانه اعلام نشده است", en: "Full warranty, period unspecified" }
          : null;
  const codex =
    /codex/.test(desc) &&
    /tu choi bh/.test(desc) &&
    /2fa/.test(desc) &&
    /non warranty cac van de/.test(desc);
  const note = codex
    ? {
        fa: "استفاده سنگین از Codex و مشکلات رمز یا 2FA مستثنا هستند",
        en: "Heavy Codex use and password or 2FA issues excluded",
      }
    : excluded
      ? {
          fa: "پوشش محدود، پیش از خرید شرایط را بررسی کنید",
          en: "Limited coverage, check exclusions before purchase",
        }
      : null;
  return {
    duration,
    text,
    hours: conflict || denied ? null : (term?.hours ?? null),
    full:
      fw &&
      !excluded &&
      !denied &&
      !conflict &&
      !!term &&
      !!duration?.hours &&
      term.hours === duration.hours,
    note: term && !conflict ? note : null,
  };
}
export function activationCopy(copy: string | null, t?: ReturnType<typeof sellerTerms>) {
  if (!copy) return copy;
  if (!t || !copy.startsWith("### فعال‌سازی"))
    return copy.replace(/ضمانت لاگین اوستا(?! ای آی)/g, loginGuarantee.fa);
  return copy
    .replace(
      /مدت این گزینه: [^·\n]+ ·/,
      "مدت این گزینه: " + (t.duration?.fa ?? "نامشخص") + " ·",
    )
    .replace(
      /(### ضمانت و پیگیری\s+)(?:برای دورهٔ استفاده ضمانت ثبت نشده است|[۰-۹0-9]+ روز ضمانت (?:برای مشکل ورود|با پوشش کامل))\./,
      "$1" + t.warranty.fa +
        (t.warranty.fa === loginGuarantee.fa ? " فقط تحویل سالم و اولین ورود یا فعال‌سازی را پوشش می‌دهد" : "") +
        "." + (t.note ? " " + t.note.fa + "." : ""),
    );
}

export function sellerTerms(offers: Input[]) {
  const rows = offers.map(facts);
  const first = rows[0];
  const duration =
    first && rows.every((r) => r.duration?.en === first.duration?.en) ? first.duration : null;
  const agreed =
    first &&
    rows.every(
      (r) =>
        r.text?.en === first.text?.en && r.note?.en === first.note?.en && r.full === first.full,
    )
      ? first
      : null;
  const requirements = offers.map(o=>{
    const desc=normalize(o.description);
    if (/login support:\s*20 minutes/.test(desc)) return {fa:"مهلت ورود ۲۰ دقیقه، ضبط مراحل قبل از اولین ورود لازم است. بدون دسترسی به صندوق ایمیل",en:"20-minute login support. Record from before first sign-in. No inbox access."};
    if (/login check warranty for 1 hour/.test(desc)) return {fa:"بررسی ورود و تغییر کلید دومرحله‌ای ظرف یک ساعت از خرید",en:"Check login and change 2FA within one hour of purchase"};
    if (/no (?:credit |bank )?card (?:is )?required|no payment method required/.test(desc)) return {fa:"فعال‌سازی بدون کارت",en:"No card required"};
    if (/card (?:is )?required (?:for|to) activat|payment method (?:is )?required|requires? (?:a )?(?:credit |bank )?card/.test(desc)) return {fa:"نیاز به روش پرداخت معتبر برای فعال‌سازی",en:"Payment method needed for activation"};
    if (/login limit: 1 mobile \+ 1 laptop/.test(desc)) return {fa:"فقط یک گوشی و یک لپ‌تاپ",en:"One phone and one laptop only"};
    return null;
  });
  const prerequisite=requirements.every(r=>r?.en===requirements[0]?.en)?requirements[0]:null;
  const note=agreed?.note;
  return {
    ...(rows.length && rows.every(r => r.activationCode) ? { activationCode: true } : {}),
    duration: duration ?? null,
    warranty: agreed?.text ?? loginGuarantee,
    hours: agreed?.hours ?? null,
    full: agreed?.full ?? false,
    note: prerequisite && note ? {fa:note.fa+" · "+prerequisite.fa,en:note.en+" · "+prerequisite.en} : prerequisite ?? note ?? null,
  };
}
