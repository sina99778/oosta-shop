import type { Locale } from "./i18n";

const NAMES: Record<string, { fa: string; en: string }> = {
  "ai-accounts": { fa: "هوش مصنوعی", en: "AI tools" },
  "software-licenses": { fa: "نرم‌افزار و لایسنس", en: "Software & licenses" },
  "gift-cards": { fa: "گیفت‌کارت", en: "Gift cards" },
};

// One category label for cards, filters and breadcrumbs. English pages never show a raw
// Persian category name: unknown categories fall back to their humanized slug.
export function localizeCategoryName(slug: string, fallback: string, locale: Locale): string {
  const known = NAMES[slug];
  if (known) return known[locale];
  if (locale === "en" && /[؀-ۿ]/.test(fallback))
    return slug
      .split("-")
      .filter(Boolean)
      .map((word) => word[0].toUpperCase() + word.slice(1))
      .join(" ");
  return fallback;
}
