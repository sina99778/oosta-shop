import type { ProductSummary } from "./types";
export type HistoryDay = { day: string; prices: { plan: string; toman: number }[] };
export function getOffer(p: ProductSummary, now: number) {
  const d = p.priceDurationDays;
  const quote = p.indicativePriceFrom;
  const fixed = !p.quoteRequired && p.priceFrom != null && p.priceFrom > 0;
  const total =
    !p.inStock || !p.pricePlanId
      ? null
      : fixed
        ? p.currency === "IRR"
          ? p.priceFrom! / 10
          : p.currency === "IRT"
            ? p.priceFrom
            : null
        : quote && quote.amount > 0 && Date.parse(quote.expiresAt) > now
          ? quote.amount / 10
          : null;
  return {
    total,
    estimate: !fixed,
    monthly: total && d && d > 0 ? Math.round((total * 30) / d) : null,
  };
}
export const uses = [
  ["متن و ترجمه", "Writing", ["chatgpt", "claude", "gemini", "kimi", "grok"]],
  ["برنامه‌نویسی", "Coding", ["claude", "chatgpt", "gemini", "cursor"]],
  ["پژوهش و جست‌وجو", "Research", ["perplexity", "gemini", "chatgpt", "genspark"]],
  ["تصویر و ویدئو", "Visuals", ["krea", "minimax", "runway", "gemini", "chatgpt"]],
  ["انجام خودکار کارها", "Automation", ["manus", "genspark"]],
] as const;
export function csvCell(value: string) {
  const safe = /^[\s\uFEFF]*[=+@-]/.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}
