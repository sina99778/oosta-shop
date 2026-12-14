// Pure rules that decide whether a supplier offer can be listed on the storefront without a human.
// They read only the offer's own data; prices still come from cost + markup at quote time.
import { z } from "zod";
import type { Offer } from "./catalog";
import type { Variant } from "./variant";

export const autoListingSettingsSchema = z
  .object({
    enabled: z.boolean(),
    maxPerRun: z.number().int().min(1).max(200),
    exclusions: z.array(z.string().trim().min(1).max(200)).max(200),
    brands: z
      .array(
        z
          .object({
            slug: z
              .string()
              .trim()
              .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
              .max(100),
            pattern: z.string().trim().min(1).max(200),
          })
          .strict(),
      )
      .max(500),
  })
  .strict()
  .superRefine((value, ctx) => {
    const patterns = [...value.exclusions, ...value.brands.map((b) => b.pattern)];
    for (const pattern of patterns) {
      try {
        new RegExp(pattern, "i");
      } catch {
        ctx.addIssue({ code: "custom", message: `Invalid pattern: ${pattern}` });
      }
    }
  });
export type AutoListingSettings = z.infer<typeof autoListingSettingsSchema>;

// Offers the store never sells: personal/email accounts, phone numbers, fake engagement, coupons, tests.
export const defaultExclusions = [
  "gmail|hotmail|outlook|apple id|edu mail|edu live",
  "\\botp\\b|sms receiving|phone number",
  "facebook|tiktok|onlyfan|discord|account x\\b|youtube channel",
  "telegram (?:channel|group)|members|followers?|\\bbuff\\b|boost \\d+|spam",
  "\\bunlock\\b|turnitin|coupon|\\d+% (?:off|discount)|\\bgpm\\b|byphone",
  "telegram 500|\\btrial\\b|api test|\\btest\\b",
];

export const defaultBrands: { slug: string; pattern: string }[] = [
  ["perplexity", "perplexity"],
  ["chatgpt", "chat\\s*gpt"],
  ["claude-api", "api.*claude|claude.*api"],
  ["claude", "claude"],
  ["gemini", "gemini|google ai"],
  ["wispr-flow", "wispr"],
  ["veo", "\\bveo|(?<!wispr )\\bflow\\b"],
  ["grok", "grok"],
  ["cursor", "cursor"],
  ["capcut", "capcut"],
  ["canva", "canva"],
  ["adobe-express", "adobe express"],
  ["adobe-creative-cloud", "adobe creative"],
  ["autodesk", "autodesk"],
  ["elevenreader", "eleven ?reader"],
  ["elevenlabs", "eleven\\s*la|elevan"],
  ["spotify", "spotify"],
  ["youtube-premium", "youtube premium"],
  ["netflix", "netflix"],
  ["prime-video", "prime video"],
  ["crunchyroll", "crunchyroll"],
  ["duolingo", "duolingo"],
  ["udemy", "udemy"],
  ["coursera", "coursera"],
  ["linkedin", "linkedin"],
  ["notion", "notion"],
  ["figma", "figma"],
  ["framer", "framer"],
  ["gamma", "gamma"],
  ["granola", "granola"],
  ["grammarly", "gramm?arly|grammrly"],
  ["heygen", "heygen"],
  ["higgsfield", "higgs|\\bhigg\\b"],
  ["kling", "kling"],
  ["runway", "runway"],
  ["suno", "suno"],
  ["openart", "open ?art"],
  ["muse-ai", "muse ai"],
  ["lovable", "lovable"],
  ["replit", "replit"],
  ["n8n", "n8n"],
  ["railway", "railway"],
  ["resend", "resend"],
  ["supercut", "supercut"],
  ["posthog", "posthog"],
  ["pangram", "pangram"],
  ["mobbin", "mobbin"],
  ["magic-patterns", "magic patterns"],
  ["jam", "\\bjam\\b"],
  ["jetbrains", "jetbrain"],
  ["warp-terminal", "\\bwarp\\b"],
  ["zoom", "zoom"],
  ["nord", "nord"],
  ["surfshark", "surfshark"],
  ["proton-unlimited", "proton unlimited"],
  ["proton", "proton"],
  ["express", "express ?vpn"],
  ["kaspersky", "kaspersky"],
  ["windows", "windows"],
  ["microsoft-365", "office 365|ms ?365|microsoft office"],
  ["copilot", "co-?pilot"],
  ["ilovepdf", "ilovepdf"],
  ["picsart", "picsart"],
  ["meitu", "meitu"],
  ["freepik", "freepik"],
  ["chatprd", "chatprd"],
  ["scribd", "scribd"],
  ["dreamina", "dreamina"],
  ["manus", "manus"],
  ["midjourney", "midjourney"],
  ["bolt", "\\bbolt"],
  ["genspark", "genspark"],
  ["kimi", "\\bkimi\\b"],
  ["envato", "envato"],
  ["motion-array", "motion array"],
  ["meshy", "meshy"],
  ["vidiq", "vidiq"],
  ["telegram-premium", "telegram premium"],
  ["supabase", "supabase"],
  ["krea", "\\bkrea\\b"],
  ["wink", "\\bwink\\b"],
  ["brain-fm", "brain\\.fm"],
  ["sentry", "sentry"],
  ["openrouter", "openrouter"],
  ["customer-io", "customer\\.io"],
  ["textexpander", "textexpander"],
  ["pdf2go", "pdf2go"],
].map(([slug, pattern]) => ({ slug, pattern }));

export const defaultAutoListingSettings: AutoListingSettings = {
  enabled: true,
  maxPerRun: 40,
  exclusions: defaultExclusions,
  brands: defaultBrands,
};

const REVIEW_FLAGS = ["SENSITIVE_MANUAL_FLOW", "DIFFERENT_PRODUCT_REVIEW"];

/** Removes emoji and other non-ASCII decoration from a supplier name. */
export function cleanOfferName(name: string): string {
  return name
    .replace(/[^\x20-\x7e]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–|:.]+|[\s\-–|:.]+$/g, "")
    .slice(0, 100);
}

function parseDays(text: string): { days: number | null; certain: boolean } | null {
  if (/lifetime|permanent|oem key/i.test(text)) return { days: null, certain: true };
  if (/\b\d+\s*[-–]\s*\d+\s*(?:m|months?)\b/i.test(text)) return { days: null, certain: false };
  const month =
    text.match(/\b(\d+)\s*[- ]?\s*(?:m|months?|mo)\b(?!\s*tokens?)/i) ??
    text.match(/users(\d+)m\b/i);
  if (month) {
    const n = Number(month[1]);
    return { days: n === 12 ? 365 : n * 30, certain: true };
  }
  const year = text.match(/\b(\d+)\s*[- ]?(?:y|yrs?|years?)\b/i);
  if (year) return { days: Number(year[1]) * 365, certain: true };
  const day = text.match(/\b(\d+)\s*[- ]?(?:d|days?)\b/i);
  if (day) return { days: Number(day[1]), certain: true };
  if (/\[1m\]/i.test(text)) return { days: 30, certain: true };
  return null;
}

/**
 * Subscription length stated in a supplier name, ignoring warranty lengths such as
 * "7-day warranty", "(25DW)" or "W10D". `certain` is false when nothing or a range is stated.
 */
export function parseOfferDuration(name: string): { days: number | null; certain: boolean } {
  const noShortWarranty = name.replace(/\(?\b(?:w\d+d|\d+\s*d\s*w|\d+\s*h\s*w)\b\)?/gi, "");
  const noWarranty = noShortWarranty
    .replace(
      /(?:warranty|warrnaty)\s*\d+\s*(?:days?|d|h|hours?)\b|\d+\s*[- ]?\s*(?:days?|d|h|hours?)\s*(?:full\s+)?warr\w*/gi,
      "",
    )
    .replace(/\d+\s*years? warranty/gi, "");
  return parseDays(noWarranty) ?? parseDays(name) ?? { days: null, certain: false };
}

/** Normalized supplier warranty claim, used to keep plans with different claims apart. */
export function statedWarrantyKey(label: string): string {
  const l = label.toLowerCase();
  if (/\bno\b|without|\bnw\b|non war|not war|not guaranteed/.test(l)) return "none";
  const m = l.match(
    /(\d+)\s*[- ]?(d|day|days|h|hour|hours)\b[^a-z]*(?:full\s+)?warr|warr\w*\s*(\d+)\s*(d|day|days|h)|\bw(\d+)d|\(?(\d+)\s*([dh])w/,
  );
  if (m) {
    const parts = m.slice(1).filter(Boolean);
    return parts[0] + (parts[1]?.[0] ?? "d");
  }
  if (/\bfw\b|full/.test(l)) return "full";
  return "none";
}

/** Storefront terms read from the supplier's own offer data. */
export function deriveVariant(offer: Offer): Variant {
  const name = cleanOfferName(offer.name);
  const l = name.toLowerCase();
  const access = /team|\d+\s*seat|\d+ users/.test(l)
    ? "TEAM"
    : /slot|seat|fam|invite|workspace|shared/.test(l)
      ? "SHARED"
      : "PERSONAL";
  const desc = offer.description ?? "";
  const fulfillment = /cdk|code|key|redeem|link|\$\d+ in credits/.test(l)
    ? "CODE"
    : /upgrade|lift|owner|on mail|activation|apple pay|gpay|upi/.test(l)
      ? "UPGRADE"
      : /invite|slot|seat/.test(l)
        ? "INVITE"
        : /\b(?:one[- ]time\s+)?redeem\s+code\b|\breceive\s+items?\b[^\n]{0,60}\b(?:code|key)\b/i.test(
              desc,
            )
          ? "CODE"
          : "ACCOUNT";
  const warranty =
    offer.warranty.kind === "WARRANTED" && offer.warranty.days > 0
      ? {
          kind: "WARRANTED" as const,
          days: offer.warranty.days,
          coverage: /\bfw\b|full/.test(l) ? ("FULL" as const) : ("LOGIN" as const),
        }
      : { kind: "NONE" as const, days: 0, coverage: "NONE" as const };
  return {
    plan: name || "Subscription",
    access,
    fulfillment,
    delivery: offer.delivery === "AUTOMATIC" ? "AUTOMATIC" : "MANUAL",
    warranty,
    region: "UNSPECIFIED",
    quota: "UNSPECIFIED",
  };
}

export function brandFor(name: string, settings: AutoListingSettings): string | null {
  return settings.brands.find((b) => new RegExp(b.pattern, "i").test(name))?.slug ?? null;
}

export type OfferDecision =
  | { kind: "EXCLUDE"; reason: "EXCLUDED_PATTERN" | "SUPPLIER_FLAG" | "WARRANTY_CONFLICT" }
  | {
      kind: "QUEUE";
      reason: "UNKNOWN_BRAND" | "UNCLEAR_DURATION" | "UNKNOWN_PRODUCT";
      slug: string | null;
      label: string;
      days: number | null;
      variant: Variant;
    }
  | { kind: "LIST"; slug: string; label: string; days: number | null; variant: Variant };

/** Decide what happens to one in-stock, unmapped offer. */
export function classifyOffer(
  offer: Offer,
  settings: AutoListingSettings,
  productSlugs: ReadonlySet<string>,
): OfferDecision {
  if (offer.flags.some((f) => REVIEW_FLAGS.includes(f)))
    return { kind: "EXCLUDE", reason: "SUPPLIER_FLAG" };
  if (settings.exclusions.some((p) => new RegExp(p, "i").test(offer.name)))
    return { kind: "EXCLUDE", reason: "EXCLUDED_PATTERN" };
  if (offer.warranty.kind === "WARRANTED" && offer.flags.includes("WARRANTY_CONFLICT"))
    return { kind: "EXCLUDE", reason: "WARRANTY_CONFLICT" };
  const label = cleanOfferName(offer.name) || offer.externalId;
  const variant = deriveVariant(offer);
  const { days, certain } = parseOfferDuration(offer.name);
  const slug = brandFor(offer.name, settings);
  if (!slug) return { kind: "QUEUE", reason: "UNKNOWN_BRAND", slug, label, days, variant };
  const metered = /token|credits?|\$\d+/i.test(offer.name);
  if (!certain && !metered)
    return { kind: "QUEUE", reason: "UNCLEAR_DURATION", slug, label, days, variant };
  if (!productSlugs.has(slug))
    return { kind: "QUEUE", reason: "UNKNOWN_PRODUCT", slug, label, days, variant };
  return { kind: "LIST", slug, label, days, variant };
}

const SIGNAL_WORDS = ["renewal", "redeem", "edu", "admin", "team", "slot", "owner", "lift"];
const STOP = new Set(["the", "for", "of", "a", "with", "1", "account", "plan", "subscription"]);
function tokens(label: string): Set<string> {
  const s = label
    .toLowerCase()
    .replace(/[^\w$+ ]/g, " ")
    .replace(
      /\b(?:fw|nw|full|warr\w*|no|without|non|not|w\d+d|\d+\s*(?:d|h)w|\d+[- ]?(?:days?|hours?|h|d)\s*warr\w*)\b/g,
      " ",
    )
    .replace(/\b(\d+)\s*(?:m|months?|mo)\b/g, "$1m")
    .replace(/\b1\s*(?:y|yr|years?)\b/g, "12m");
  return new Set(s.split(/\s+/).filter((t) => t && !STOP.has(t)));
}

/** True when an existing plan clearly sells the same thing as the offer described by `label`. */
export function sameListing(
  plan: { label: string; durationDays: number | null; variant: Variant },
  label: string,
  days: number | null,
  variant: Variant,
): boolean {
  if (Math.abs((plan.durationDays ?? 0) - (days ?? 0)) > 5) return false;
  const a = plan.variant,
    b = variant;
  if (
    a.delivery !== b.delivery ||
    a.access !== b.access ||
    a.fulfillment !== b.fulfillment ||
    a.warranty.kind !== b.warranty.kind ||
    a.warranty.days !== b.warranty.days ||
    a.warranty.coverage !== b.warranty.coverage
  )
    return false;
  if (statedWarrantyKey(plan.label) !== statedWarrantyKey(label)) return false;
  const pl = plan.label.toLowerCase(),
    ol = label.toLowerCase();
  if (SIGNAL_WORDS.some((w) => pl.includes(w) !== ol.includes(w))) return false;
  const x = tokens(plan.label),
    y = tokens(label);
  if (!x.size || !y.size) return false;
  let shared = 0;
  for (const t of x) if (y.has(t)) shared++;
  return shared / (x.size + y.size - shared) >= 0.75;
}

/**
 * A changed offer may go back on sale automatically only when the facts a buyer relies on
 * (product, duration, stated warranty) still match the plan it is mapped to.
 */
export function safeDrift(
  plan: { label: string; durationDays: number | null; productSlug: string },
  previous: Pick<Offer, "name"> | null,
  current: Pick<Offer, "name" | "flags">,
  settings: AutoListingSettings,
): boolean {
  if (current.flags.some((f) => REVIEW_FLAGS.includes(f))) return false;
  const brand = brandFor(current.name, settings);
  if (brand && brand !== plan.productSlug) return false;
  const now = parseOfferDuration(current.name);
  if (now.certain && Math.abs((now.days ?? 0) - (plan.durationDays ?? 0)) > 5) return false;
  if (!now.certain && /\d+\s*[-–]\s*\d+\s*(?:m|months?)\b/i.test(current.name)) return false;
  if (previous) {
    const before = parseOfferDuration(previous.name);
    if (before.certain !== now.certain || before.days !== now.days) return false;
    if (statedWarrantyKey(previous.name) !== statedWarrantyKey(current.name)) return false;
  }
  return true;
}
