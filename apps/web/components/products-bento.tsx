import type { CSSProperties } from "react";
import Link from "next/link";
import type { Dictionary } from "@/app/[locale]/dictionaries";
import { productImageUrl } from "@/lib/api";
import { localizeCategoryName } from "@/lib/category-names";
import { formatPrice } from "@/lib/format";
import type { Locale } from "@/lib/i18n";
import { availabilityLabel, availabilityOf } from "@/lib/product-availability";
import { fetchJson } from "@/lib/seo";
import type { Category, Paginated, ProductSummary } from "@/lib/types";
import { TiltCard } from "./landing-3d-tilt";
import { monogram } from "./product-card";
import { Products3DOrb } from "./products-3d-orb";
import {
  readCatalogFilters,
  readExtraFilters,
  readPriceDurationFilters,
  type CatalogParams,
} from "./products-browser";
import styles from "./products-bento.module.css";

export type ProductsStyleVariant = "bento" | "studio";

type BrandTheme = {
  from: string;
  mid: string;
  to: string;
  glow: string;
};

const BRAND_THEMES: ReadonlyArray<[string, BrandTheme]> = [
  ["chatgpt", { from: "#0a3b32", mid: "#10a37f", to: "#6ee7c8", glow: "#10a37f" }],
  ["codex", { from: "#0a3b32", mid: "#10a37f", to: "#6ee7c8", glow: "#10a37f" }],
  ["gemini", { from: "#142a6b", mid: "#3b82f6", to: "#a855f7", glow: "#60a5fa" }],
  ["antigravity", { from: "#142a6b", mid: "#3b82f6", to: "#a855f7", glow: "#60a5fa" }],
  ["claude", { from: "#5b2614", mid: "#d97757", to: "#f3b89b", glow: "#d97757" }],
  ["grok", { from: "#0c1320", mid: "#334155", to: "#94a3b8", glow: "#94a3b8" }],
  ["copilot", { from: "#0f335c", mid: "#0ea5e9", to: "#67e8f9", glow: "#38bdf8" }],
  ["cursor", { from: "#0f172a", mid: "#3730a3", to: "#38bdf8", glow: "#6366f1" }],
  ["canva", { from: "#0e4d64", mid: "#06b6d4", to: "#8b5cf6", glow: "#22d3ee" }],
  ["capcut", { from: "#0b2f30", mid: "#0f766e", to: "#5eead4", glow: "#2dd4bf" }],
  ["figma", { from: "#3b1544", mid: "#a259ff", to: "#f24e1e", glow: "#a259ff" }],
  ["framer", { from: "#0d2554", mid: "#0066ff", to: "#60a5fa", glow: "#3b82f6" }],
  ["youtube", { from: "#450a0a", mid: "#b91c1c", to: "#f87171", glow: "#ef4444" }],
  ["vidiq", { from: "#450a0a", mid: "#b91c1c", to: "#f87171", glow: "#ef4444" }],
  ["spotify", { from: "#052e16", mid: "#15803d", to: "#4ade80", glow: "#22c55e" }],
  ["apple-music", { from: "#4c0d20", mid: "#e11d48", to: "#fb7185", glow: "#f43f5e" }],
  ["discord", { from: "#1e215d", mid: "#5865f2", to: "#a5b4fc", glow: "#5865f2" }],
  ["microsoft-365", { from: "#142c5c", mid: "#2563eb", to: "#fb923c", glow: "#3b82f6" }],
  ["microsoft-office", { from: "#142c5c", mid: "#2563eb", to: "#fb923c", glow: "#3b82f6" }],
  ["windows", { from: "#0c2d5c", mid: "#0284c7", to: "#7dd3fc", glow: "#38bdf8" }],
  ["notion", { from: "#141923", mid: "#334155", to: "#cbd5e1", glow: "#94a3b8" }],
  ["linkedin", { from: "#0a2a4d", mid: "#0a66c2", to: "#60a5fa", glow: "#3b82f6" }],
  ["zoom", { from: "#0c2f63", mid: "#2d8cff", to: "#93c5fd", glow: "#3b82f6" }],
  ["grammarly", { from: "#093b2e", mid: "#15c39a", to: "#86efac", glow: "#15c39a" }],
  ["duolingo", { from: "#143d0e", mid: "#58cc02", to: "#bef264", glow: "#84cc16" }],
  ["udemy", { from: "#2e1054", mid: "#a435f0", to: "#d8b4fe", glow: "#a855f7" }],
  ["jetbrains", { from: "#4a0e36", mid: "#e11d48", to: "#fb923c", glow: "#f43f5e" }],
  ["nord", { from: "#0f2454", mid: "#4687ff", to: "#93c5fd", glow: "#60a5fa" }],
  ["express", { from: "#4c0f19", mid: "#da3940", to: "#fda4af", glow: "#ef4444" }],
  ["icloud", { from: "#0f3159", mid: "#0ea5e9", to: "#bae6fd", glow: "#38bdf8" }],
  ["runway", { from: "#111827", mid: "#0d9488", to: "#99f6e4", glow: "#2dd4bf" }],
  ["elevenlabs", { from: "#181c28", mid: "#475569", to: "#e2e8f0", glow: "#cbd5e1" }],
  ["suno", { from: "#451408", mid: "#ea580c", to: "#fbbf24", glow: "#f59e0b" }],
  ["freepik", { from: "#0c2c5e", mid: "#2563eb", to: "#60a5fa", glow: "#3b82f6" }],
  ["picsart", { from: "#4c0c49", mid: "#c026d3", to: "#f472b6", glow: "#e879f9" }],
  ["replit", { from: "#4a1d0a", mid: "#ea580c", to: "#fdba74", glow: "#f97316" }],
  ["lovable", { from: "#4c1036", mid: "#ec4899", to: "#8b5cf6", glow: "#ec4899" }],
  ["n8n", { from: "#4c1122", mid: "#ea4b71", to: "#fda4af", glow: "#ea4b71" }],
  ["railway", { from: "#1e1038", mid: "#7c3aed", to: "#c4b5fd", glow: "#8b5cf6" }],
  ["resend", { from: "#0d1522", mid: "#334155", to: "#cbd5e1", glow: "#94a3b8" }],
  ["linear", { from: "#171a3a", mid: "#5e6ad2", to: "#a5b4fc", glow: "#6366f1" }],
  ["genspark", { from: "#1e1b4b", mid: "#6366f1", to: "#38bdf8", glow: "#818cf8" }],
  ["krea", { from: "#1c1444", mid: "#7c3aed", to: "#38bdf8", glow: "#a78bfa" }],
  ["wink", { from: "#501233", mid: "#ec4899", to: "#fda4af", glow: "#f472b6" }],
  ["pdf2go", { from: "#4a1414", mid: "#dc2626", to: "#fca5a5", glow: "#ef4444" }],
  ["textexpander", { from: "#0e3447", mid: "#0284c7", to: "#7dd3fc", glow: "#38bdf8" }],
  ["sentry", { from: "#2e1042", mid: "#6c5fc7", to: "#c4b5fd", glow: "#8b5cf6" }],
  ["openrouter", { from: "#112233", mid: "#1d7a8c", to: "#7de5c6", glow: "#36b9c6" }],
  ["manus", { from: "#0d2f3b", mid: "#14b8a6", to: "#99f6e4", glow: "#2dd4bf" }],
  ["customer-io", { from: "#0a352c", mid: "#10b981", to: "#86efac", glow: "#34d399" }],
  ["muse", { from: "#152548", mid: "#3b82f6", to: "#5eead4", glow: "#38bdf8" }],
  ["adobe", { from: "#4d0b14", mid: "#dc2626", to: "#fb7185", glow: "#ef4444" }],
  ["perplexity", { from: "#0b333c", mid: "#20808d", to: "#7de5d8", glow: "#20b2aa" }],
  ["heygen", { from: "#23154b", mid: "#6366f1", to: "#a78bfa", glow: "#818cf8" }],
  ["kling", { from: "#23154b", mid: "#6366f1", to: "#a78bfa", glow: "#818cf8" }],
  ["gamma", { from: "#23154b", mid: "#6366f1", to: "#a78bfa", glow: "#818cf8" }],
];

const FALLBACK_THEMES: Record<"LICENSE" | "GIFTCARD" | "ACCOUNT", BrandTheme> = {
  LICENSE: { from: "#122b4d", mid: "#2563eb", to: "#38bdf8", glow: "#38bdf8" },
  GIFTCARD: { from: "#4a2810", mid: "#b45309", to: "#fbbf24", glow: "#f59e0b" },
  ACCOUNT: { from: "#10243a", mid: "#176c80", to: "#36b9c6", glow: "#36b9c6" },
};

function brandThemeFor(product: Pick<ProductSummary, "slug" | "type">): BrandTheme {
  const slug = product.slug.toLowerCase();
  const matched = BRAND_THEMES.find(([key]) => slug.includes(key));
  if (matched) return matched[1];
  return FALLBACK_THEMES[product.type] ?? FALLBACK_THEMES.ACCOUNT;
}

function durationTag(days: number | null | undefined, fa: boolean): string | null {
  if (!days || days <= 0) return null;
  if (days >= 360) return fa ? "۱ ساله" : "1 year";
  if (days >= 85 && days <= 95) return fa ? "۳ ماهه" : "3 months";
  if (days >= 28 && days <= 32) return fa ? "۱ ماهه" : "1 month";
  return fa ? `${days.toLocaleString("fa-IR")} روزه` : `${days}d`;
}

function categoryTint(slug: string): "ai" | "license" | "gift" {
  if (
    slug.includes("design") ||
    slug.includes("media") ||
    slug.includes("entertainment") ||
    slug.includes("gaming") ||
    slug.includes("gift")
  ) {
    return "gift";
  }
  if (
    slug.includes("api") ||
    slug.includes("security") ||
    slug.includes("developer") ||
    slug.includes("office") ||
    slug.includes("license")
  ) {
    return "license";
  }
  return "ai";
}

function CategoryGlyph({ slug }: { slug: string }) {
  const tint = categoryTint(slug);
  return (
    <span className={styles.catIcon} data-tint={tint} aria-hidden="true">
      <svg
        width="15"
        height="15"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {slug.includes("learning") ? (
          <>
            <path d="M12 4 2.5 9 12 14l9.5-5L12 4Z" fill="currentColor" fillOpacity="0.18" />
            <path d="M6.5 11.2V16c0 1.4 2.5 2.75 5.5 2.75s5.5-1.35 5.5-2.75v-4.8" />
          </>
        ) : slug.includes("api") ? (
          <>
            <circle cx="12" cy="12" r="2.75" fill="currentColor" fillOpacity="0.2" />
            <path d="m10 10-3-3M14 10l3-3M10 14l-3 3M14 14l3 3" />
            <circle cx="5.5" cy="5.5" r="1.75" />
            <circle cx="18.5" cy="5.5" r="1.75" />
            <circle cx="5.5" cy="18.5" r="1.75" />
            <circle cx="18.5" cy="18.5" r="1.75" />
          </>
        ) : slug.includes("security") ? (
          <>
            <path
              d="M12 3 5 6v5.5c0 4.6 3 8.5 7 9.75 4-1.25 7-5.15 7-9.75V6l-7-3Z"
              fill="currentColor"
              fillOpacity="0.18"
            />
            <path d="m9.2 12.2 2 2 3.8-4" />
          </>
        ) : slug.includes("developer") ? (
          <>
            <rect x="3" y="4.5" width="18" height="15" rx="3" fill="currentColor" fillOpacity="0.16" />
            <path d="m7.5 9.5 3 2.5-3 2.5M12.5 14.5h4" />
          </>
        ) : slug.includes("office") ? (
          <>
            <rect x="4" y="4" width="7" height="7" rx="1.5" fill="currentColor" fillOpacity="0.2" />
            <rect x="13" y="4" width="7" height="7" rx="1.5" />
            <rect x="4" y="13" width="7" height="7" rx="1.5" />
            <rect x="13" y="13" width="7" height="7" rx="1.5" fill="currentColor" fillOpacity="0.2" />
          </>
        ) : slug.includes("license") ? (
          <path d="M15 14a5 5 0 1 0-4.5-7.2L3 14.3V18h4v-3h3l2-2a5 5 0 0 0 3 1ZM16 8h.01" />
        ) : slug.includes("design") ? (
          <>
            <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z" fill="currentColor" fillOpacity="0.16" />
            <path d="m12 12 8-4.5M12 12v9M12 12 4 7.5" />
          </>
        ) : slug.includes("entertainment") || slug.includes("media") ? (
          <>
            <rect x="3" y="5" width="18" height="14" rx="3" fill="currentColor" fillOpacity="0.16" />
            <path d="m10 9.25 5 2.75-5 2.75V9.25Z" fill="currentColor" />
          </>
        ) : slug.includes("gaming") ? (
          <>
            <rect x="3" y="7" width="18" height="10" rx="5" fill="currentColor" fillOpacity="0.16" />
            <path d="M7 12h4M9 10v4M15.5 11h.01M17.5 13h.01" />
          </>
        ) : slug.includes("gift") ? (
          <path d="M3 9h18v4H3zM5 13v8h14v-8M12 9v12M12 9H8a2.5 2.5 0 1 1 2.3-3.5L12 9Zm0 0h4a2.5 2.5 0 1 0-2.3-3.5L12 9Z" />
        ) : (
          <path
            d="M12 3l1.9 4.7L18.5 9.5l-4.6 1.8L12 16l-1.9-4.7L5.5 9.5l4.6-1.8L12 3z"
            fill="currentColor"
            fillOpacity="0.2"
          />
        )}
      </svg>
    </span>
  );
}

function priceText(product: ProductSummary, locale: Locale): string {
  const fa = locale === "fa";
  if (product.quoteRequired || product.priceFrom === null || product.priceFrom <= 0) {
    return product.indicativePriceFrom
      ? formatPrice(
          product.indicativePriceFrom.amount,
          product.indicativePriceFrom.currency,
          locale,
        )
      : fa
        ? "استعلام قیمت"
        : "Price on request";
  }
  return formatPrice(product.priceFrom, product.currency, locale);
}

export async function ProductsBento({
  locale,
  dict,
  params,
  basePath = "/products",
  preview = false,
  styleVariant = "bento",
}: {
  locale: Locale;
  dict: Dictionary;
  params: CatalogParams;
  basePath?: string;
  preview?: boolean;
  styleVariant?: ProductsStyleVariant;
}) {
  const { category, term, sort, page } = readCatalogFilters(params);
  const { access, delivery, inStock } = readExtraFilters(params);
  const { duration, maxPrice } = readPriceDurationFilters(params);
  const fa = locale === "fa";
  const arrow = fa ? "←" : "→";

  const apiQuery = new URLSearchParams({ page: String(page), pageSize: "12", sort });
  if (category) apiQuery.set("category", category);
  if (term) apiQuery.set("q", term);
  if (access) apiQuery.set("access", access);
  if (delivery) apiQuery.set("delivery", delivery);
  if (inStock) apiQuery.set("inStock", "true");
  if (duration) apiQuery.set("duration", duration);
  if (maxPrice) apiQuery.set("maxPrice", maxPrice);

  const [productsData, categoriesData] = await Promise.all([
    fetchJson<Paginated<ProductSummary>>(`/products?${apiQuery}`, 0),
    fetchJson<{ categories: Category[] }>("/categories"),
  ]);

  // eslint-disable-next-line react-hooks/purity -- Validates indicative prices at request time.
  const now = Date.now();
  const items = (productsData?.items ?? []).map((item) =>
    item.indicativePriceFrom && Date.parse(item.indicativePriceFrom.expiresAt) <= now
      ? { ...item, indicativePriceFrom: null }
      : item,
  );
  const visibleCategories = (categoriesData?.categories ?? []).filter((c) => c.productCount > 0);
  const pagination = productsData?.pagination;

  const spotlight =
    items.find((p) => p.slug.includes("chatgpt") && p.inStock) ??
    items.find((p) => p.isFeatured && p.inStock) ??
    items[0] ??
    null;

  function hrefWith(overrides: {
    category?: string;
    sort?: string;
    access?: string;
    delivery?: string;
    inStock?: boolean;
    duration?: string;
    maxPrice?: string;
    page?: number;
    style?: ProductsStyleVariant;
  }) {
    const next = new URLSearchParams();
    const nextCat = overrides.category !== undefined ? overrides.category : category;
    const nextSort = overrides.sort !== undefined ? overrides.sort : sort;
    const nextAccess = overrides.access !== undefined ? overrides.access : access;
    const nextDelivery = overrides.delivery !== undefined ? overrides.delivery : delivery;
    const nextInStock = overrides.inStock !== undefined ? overrides.inStock : inStock;
    const nextDuration = overrides.duration !== undefined ? overrides.duration : duration;
    const nextMaxPrice = overrides.maxPrice !== undefined ? overrides.maxPrice : maxPrice;
    const nextPage = overrides.page !== undefined ? overrides.page : 1;
    const nextStyle = overrides.style !== undefined ? overrides.style : styleVariant;

    if (nextCat) next.set("category", nextCat);
    if (term) next.set("q", term);
    if (nextSort && nextSort !== "recommended") next.set("sort", nextSort);
    if (nextAccess) next.set("access", nextAccess);
    if (nextDelivery) next.set("delivery", nextDelivery);
    if (nextInStock) next.set("inStock", "true");
    if (nextDuration) next.set("duration", nextDuration);
    if (nextMaxPrice) next.set("maxPrice", nextMaxPrice);
    if (nextPage > 1) next.set("page", String(nextPage));
    if (preview && nextStyle !== "bento") next.set("style", nextStyle);

    return `/${locale}${basePath}${next.size ? `?${next}` : ""}`;
  }

  const sortOptions: [string, string][] = [
    ["recommended", fa ? "پیشنهادی" : "Recommended"],
    ["bestselling", fa ? "پرفروش" : "Bestselling"],
    ["price_asc", fa ? "ارزان‌ترین" : "Lowest price"],
    ["price_desc", fa ? "گران‌ترین" : "Highest price"],
  ];

  const durationOptions: [string, string][] = [
    ["", fa ? "همه مدت‌ها" : "Any duration"],
    ["30", fa ? "۱ ماهه" : "1 month"],
    ["90", fa ? "۳ ماهه" : "3 months"],
    ["365", fa ? "۱ ساله" : "1 year"],
  ];

  const accessOptions: [string, string][] = [
    ["", fa ? "همه دسترسی‌ها" : "All access"],
    ["PERSONAL", fa ? "اکانت شخصی" : "Personal"],
    ["SHARED", fa ? "اشتراکی" : "Shared"],
    ["TEAM", fa ? "تیمی" : "Team"],
  ];

  const maxPriceOptions: [string, string][] = [
    ["", fa ? "همه قیمت‌ها" : "Any price"],
    ["10000000", fa ? "تا ۱ میلیون" : "≤ 1M IRT"],
    ["25000000", fa ? "تا ۲٫۵ میلیون" : "≤ 2.5M IRT"],
    ["50000000", fa ? "تا ۵ میلیون" : "≤ 5M IRT"],
  ];

  const spotlightShortcuts = items.slice(0, 4);

  const hasFilters = Boolean(
    category || term || access || delivery || inStock || duration || maxPrice,
  );

  const searchForm = (
    <form action={`/${locale}${basePath}`} method="get" className={styles.searchForm}>
      {category && <input type="hidden" name="category" value={category} />}
      {access && <input type="hidden" name="access" value={access} />}
      {delivery && <input type="hidden" name="delivery" value={delivery} />}
      {inStock && <input type="hidden" name="inStock" value="true" />}
      {duration && <input type="hidden" name="duration" value={duration} />}
      {maxPrice && <input type="hidden" name="maxPrice" value={maxPrice} />}
      {preview && styleVariant !== "bento" && (
        <input type="hidden" name="style" value={styleVariant} />
      )}
      <label className="sr-only" htmlFor="bento-product-search">
        {fa ? "جست‌وجوی محصول" : "Search products"}
      </label>
      <input
        id="bento-product-search"
        name="q"
        type="search"
        dir="auto"
        defaultValue={term}
        maxLength={100}
        className={styles.searchInput}
        placeholder={fa ? "جست‌وجوی ابزار یا اشتراک..." : "Search AI tools or plans..."}
      />
      <button type="submit" className={styles.searchBtn}>
        {fa ? "جست‌وجو" : "Search"}
      </button>
    </form>
  );

  const cardsGrid =
    items.length > 0 ? (
      <div className={styles.grid}>
        {items.map((product) => {
          const image = productImageUrl(product);
          const theme = brandThemeFor(product);
          const brandStyle = {
            "--brand-from": theme.from,
            "--brand-mid": theme.mid,
            "--brand-to": theme.to,
            "--brand-glow": theme.glow,
          } as CSSProperties;
          const tileStyle = { "--brand-glow": theme.glow } as CSSProperties;
          const availability = availabilityOf(product);
          const catLabel = localizeCategoryName(
            product.category.slug,
            product.category.name,
            locale,
          );
          const isAuto = product.type === "ACCOUNT" && product.inStock;
          const durLabel = durationTag(product.priceDurationDays, fa);
          const hasStrike =
            product.discountPercent > 0 &&
            product.originalPriceFrom !== null &&
            product.priceFrom !== null &&
            product.originalPriceFrom > product.priceFrom;

          return (
            <TiltCard key={product.id} className={styles.cardWrap}>
              <Link
                prefetch={false}
                href={{
                  pathname: `/${locale}/products/${product.slug}`,
                  query: product.pricePlanId ? { plan: product.pricePlanId } : undefined,
                }}
                className={styles.cardLink}
              >
                {styleVariant === "bento" ? (
                  <>
                    <div className={styles.cardBanner} style={brandStyle}>
                      <span className={styles.bannerStock} data-stock={availability}>
                        {availabilityLabel(product, locale)}
                      </span>
                      {product.discountPercent > 0 && (
                        <span className={styles.bannerDiscount}>
                          {fa
                            ? `${product.discountPercent.toLocaleString("fa-IR")}٪ تخفیف`
                            : `${product.discountPercent}% off`}
                        </span>
                      )}
                      <span
                        className={styles.logoTile}
                        data-image={image ? "true" : "false"}
                        style={tileStyle}
                      >
                        {image ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={image} alt="" width={86} height={86} loading="lazy" />
                        ) : (
                          <span className={styles.logoMonogram} aria-hidden="true">
                            {monogram(product.name)}
                          </span>
                        )}
                      </span>
                    </div>
                    <div className={styles.cardBody}>
                      <div className={styles.cardHead}>
                        <h3 className={styles.cardTitle}>
                          <bdi>{product.name}</bdi>
                        </h3>
                        {product.ratingCount > 0 && (
                          <span className={styles.cardRating} aria-label={`${product.ratingAverage} out of 5`}>
                            <span aria-hidden="true">★</span>
                            <span>
                              {product.ratingAverage.toLocaleString(fa ? "fa-IR" : "en-US", {
                                maximumFractionDigits: 1,
                              })}
                            </span>
                          </span>
                        )}
                      </div>
                      <span className={styles.cardCategory}>{catLabel}</span>
                      <div className={styles.cardBadges}>
                        <span className={styles.cardTag}>
                          {isAuto
                            ? fa
                              ? "تحویل آنی"
                              : "Instant"
                            : fa
                              ? "پیگیری شفاف"
                              : "Verified"}
                        </span>
                        {durLabel && <span className={styles.cardTag}>{durLabel}</span>}
                      </div>
                      <div className={styles.cardFooter}>
                        <div className={styles.cardPriceGroup}>
                          {hasStrike && product.originalPriceFrom !== null && (
                            <span className={styles.cardOriginalPrice}>
                              {formatPrice(product.originalPriceFrom, product.currency, locale)}
                            </span>
                          )}
                          <span className={styles.cardPrice}>{priceText(product, locale)}</span>
                        </div>
                        <span className={styles.cardCta}>
                          {fa ? "خرید اشتراک" : "View plan"} <span aria-hidden="true">{arrow}</span>
                        </span>
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className={styles.studioCardAccent} style={{ background: theme.glow }} />
                    <div className={styles.studioCardHeader}>
                      <span
                        className={styles.logoTile}
                        data-image={image ? "true" : "false"}
                        style={tileStyle}
                      >
                        {image ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={image} alt="" width={82} height={82} loading="lazy" />
                        ) : (
                          <span className={styles.logoMonogram} aria-hidden="true">
                            {monogram(product.name)}
                          </span>
                        )}
                      </span>
                      <span className={styles.bannerStock} data-stock={availability}>
                        {availabilityLabel(product, locale)}
                      </span>
                    </div>
                    <div className={styles.studioCardBody}>
                      <h3 className={styles.cardTitle}>
                        <bdi>{product.name}</bdi>
                      </h3>
                      <span className={styles.cardCategory}>{catLabel}</span>
                      <div className={styles.cardBadges}>
                        <span className={styles.cardTag}>
                          {isAuto
                            ? fa
                              ? "تحویل آنی خودکار"
                              : "Instant auto-delivery"
                            : fa
                              ? "تحویل با بررسی"
                              : "Guided setup"}
                        </span>
                        {product.soldCount && product.soldCount > 0 ? (
                          <span className={styles.cardTag}>
                            {fa ? "پرفروش" : "Popular"}
                          </span>
                        ) : null}
                      </div>
                      <div className={styles.cardFooter}>
                        <span className={styles.cardPrice}>{priceText(product, locale)}</span>
                        <span className={styles.cardCta}>
                          {fa ? "انتخاب پلن" : "Choose"} <span aria-hidden="true">{arrow}</span>
                        </span>
                      </div>
                    </div>
                  </>
                )}
              </Link>
            </TiltCard>
          );
        })}
      </div>
    ) : (
      <div className={styles.empty}>
        <p>
          {productsData === null
            ? fa
              ? "دریافت محصولات ممکن نشد."
              : "Could not load products right now."
            : fa
              ? "محصولی با این فیلترها پیدا نشد."
              : "No products match these filters."}
        </p>
        {hasFilters && (
          <Link prefetch={false} href={`/${locale}${basePath}`} className={styles.pageLink}>
            {fa ? "پاک کردن فیلترها" : "Clear filters"}
          </Link>
        )}
      </div>
    );

  return (
    <div className={styles.page}>
      {preview && (
        <div
          className={styles.previewBar}
          role="region"
          aria-label={fa ? "تغییر طرح پیش‌نمایش" : "Preview style switcher"}
        >
          <div className={`${styles.wrap} ${styles.previewBarInner}`}>
            <span className={styles.previewInfo}>
              <span className={styles.previewDot} aria-hidden="true" />
              {fa
                ? "پیش‌نمایش صفحه محصولات (بدون تغییر روی سرور)"
                : "Products page preview (not live on server)"}
            </span>

            <div className={styles.styleTabs} role="tablist" aria-label={fa ? "انتخاب طرح" : "Choose concept"}>
              <Link
                prefetch={false}
                href={hrefWith({ style: "bento", page: 1 })}
                className={styles.styleTab}
                data-active={styleVariant === "bento" ? "true" : undefined}
              >
                {fa ? "طرح ۲: بنتو استودیویی" : "Concept 2: Editorial Bento"}
              </Link>
              <Link
                prefetch={false}
                href={hrefWith({ style: "studio", page: 1 })}
                className={styles.styleTab}
                data-active={styleVariant === "studio" ? "true" : undefined}
              >
                {fa ? "طرح ۳: استودیوی فیلتر حرفه‌ای" : "Concept 3: Cyber Navy Studio"}
              </Link>
            </div>

            <Link prefetch={false} href={`/${locale}/products`} className={styles.previewBackLink}>
              <span>{fa ? "صفحه محصولات فعلی" : "Current products page"}</span>
              <span aria-hidden="true">{arrow}</span>
            </Link>
          </div>
        </div>
      )}

      {/* ---------------- Concept 3 Top Girih Header ---------------- */}
      {styleVariant === "studio" && (
        <header className={styles.studioHeader}>
          <div className={`${styles.wrap} ${styles.studioHeaderGrid}`}>
            <div className={styles.studioTitleBlock}>
              <span className={styles.studioEyebrow}>
                {fa ? "فروشگاه تخصصی ابزارهای هوش مصنوعی" : "Curated AI Accounts & Licenses"}
              </span>
              <h1>{fa ? "کاتالوگ اشتراک‌ها و ابزارهای اوستا" : "Oosta AI Store Catalog"}</h1>
              <p>
                {fa
                  ? "فیلتر دقیق بر اساس موجودی، سرعت تحویل، مدت اشتراک و نوع دسترسی — همراه با مقایسه شفاف پلن‌ها."
                  : "Filter by stock, instant delivery, duration, and access type with transparent plan comparisons."}
              </p>
            </div>
            {searchForm}
          </div>
        </header>
      )}

      {/* ---------------- Spotlight Banner ---------------- */}
      <section className={`${styles.wrap} ${styles.spotlightWrap}`} aria-labelledby="spotlight-title">
        <div className={styles.spotlight}>
          <div className={styles.spotlightCopy}>
            <div className={styles.spotlightBadges}>
              <span className={styles.spotlightTag}>
                {fa ? "پیشنهاد ویژه اوستا" : "Oosta Spotlight"}
              </span>
              <span className={styles.spotlightChip}>
                <span className={styles.orbChipDot} aria-hidden="true" />
                {fa ? "تحویل آنی خودکار" : "Instant delivery"}
              </span>
              <span className={styles.spotlightChip}>
                <span className={styles.orbChipDot} aria-hidden="true" />
                {fa ? "ضمانت شفاف اوستا" : "Verified warranty"}
              </span>
            </div>
            {styleVariant === "bento" ? (
              <h1 id="spotlight-title">
                {spotlight ? (
                  <bdi>{spotlight.name}</bdi>
                ) : fa ? (
                  "اشتراک‌ها و ابزارهای هوش مصنوعی"
                ) : (
                  "AI Subscriptions & Tools"
                )}
              </h1>
            ) : (
              <h2 id="spotlight-title">
                {spotlight ? (
                  <bdi>{spotlight.name}</bdi>
                ) : fa ? (
                  "پرطرفدارترین اکانت‌های هوش مصنوعی"
                ) : (
                  "Featured AI Flagship Plans"
                )}
              </h2>
            )}
            <p>
              {fa
                ? "دسترسی کامل به جدیدترین مدل‌های هوش مصنوعی با تحویل خودکار، ضمانت شفاف و پشتیبانی مستقیم در تلگرام."
                : "Instant automatic access to leading AI models with clear plan terms and dedicated Telegram support."}
            </p>
            <div className={styles.spotlightActions}>
              <Link
                prefetch={false}
                href={spotlight ? `/${locale}/products/${spotlight.slug}` : `/${locale}${basePath}`}
                className={`oosta-button ${styles.spotlightBtn}`}
              >
                <span>{fa ? "مشاهده و خرید پلن‌ها" : "Explore flagship plans"}</span>
                <span aria-hidden="true">{arrow}</span>
              </Link>
              {spotlight && (
                <span className={styles.spotlightPrice}>
                  {fa ? `شروع از ${priceText(spotlight, locale)}` : `From ${priceText(spotlight, locale)}`}
                </span>
              )}
            </div>
            {spotlightShortcuts.length > 0 && (
              <div className={styles.spotlightShortcuts}>
                <span>{fa ? "دسترسی سریع:" : "Quick picks:"}</span>
                {spotlightShortcuts.map((p) => (
                  <Link key={p.id} prefetch={false} href={`/${locale}/products/${p.slug}`}>
                    <span
                      className={styles.shortcutDot}
                      style={{ background: brandThemeFor(p).glow, color: brandThemeFor(p).glow }}
                      aria-hidden="true"
                    />
                    <bdi>{p.name}</bdi>
                  </Link>
                ))}
              </div>
            )}
          </div>

          <div className={styles.orbStage}>
            <div className={styles.orbAura} aria-hidden="true" />
            <Products3DOrb locale={locale} />
          </div>
        </div>
      </section>

      {/* ---------------- Main Catalog Section ---------------- */}
      <main className={styles.wrap}>
        {styleVariant === "bento" ? (
          <>
            <div className={styles.controls}>
              <div className={styles.controlsTop}>
                <nav
                  className={styles.categoryTabs}
                  aria-label={fa ? "دسته‌بندی محصولات" : "Product categories"}
                >
                  <Link
                    prefetch={false}
                    href={hrefWith({ category: "", page: 1 })}
                    className={styles.catTab}
                    data-active={!category ? "true" : undefined}
                  >
                    {fa ? "همه محصولات" : "All"}
                  </Link>
                  {visibleCategories.map((cat) => (
                    <Link
                      key={cat.id}
                      prefetch={false}
                      href={hrefWith({ category: cat.slug, page: 1 })}
                      className={styles.catTab}
                      data-active={category === cat.slug ? "true" : undefined}
                    >
                      <CategoryGlyph slug={cat.slug} />
                      <span>{localizeCategoryName(cat.slug, cat.name, locale)}</span>
                      <span className={styles.catCount}>
                        {cat.productCount.toLocaleString(fa ? "fa-IR" : "en-US")}
                      </span>
                    </Link>
                  ))}
                </nav>
                {searchForm}
              </div>

              <div className={styles.filterBar}>
                <div className={styles.filterGroup}>
                  <span className={styles.filterLabel}>{fa ? "فیلتر سریع:" : "Quick filters:"}</span>
                  <Link
                    prefetch={false}
                    href={hrefWith({ inStock: !inStock, page: 1 })}
                    className={styles.pill}
                    data-active={inStock ? "true" : undefined}
                  >
                    {fa ? "فقط موجودها" : "In stock"}
                  </Link>
                  <Link
                    prefetch={false}
                    href={hrefWith({
                      delivery: delivery === "AUTOMATIC" ? "" : "AUTOMATIC",
                      page: 1,
                    })}
                    className={styles.pill}
                    data-active={delivery === "AUTOMATIC" ? "true" : undefined}
                  >
                    {fa ? "تحویل آنی" : "Instant"}
                  </Link>
                  <Link
                    prefetch={false}
                    href={hrefWith({
                      access: access === "PERSONAL" ? "" : "PERSONAL",
                      page: 1,
                    })}
                    className={styles.pill}
                    data-active={access === "PERSONAL" ? "true" : undefined}
                  >
                    {fa ? "اکانت شخصی" : "Personal"}
                  </Link>
                  {durationOptions.slice(1).map(([val, label]) => (
                    <Link
                      key={val}
                      prefetch={false}
                      href={hrefWith({ duration: duration === val ? "" : val, page: 1 })}
                      className={styles.pill}
                      data-active={duration === val ? "true" : undefined}
                    >
                      {label}
                    </Link>
                  ))}
                  {maxPriceOptions.slice(1).map(([val, label]) => (
                    <Link
                      key={val}
                      prefetch={false}
                      href={hrefWith({ maxPrice: maxPrice === val ? "" : val, page: 1 })}
                      className={styles.pill}
                      data-active={maxPrice === val ? "true" : undefined}
                    >
                      {label}
                    </Link>
                  ))}
                </div>

                <div className={styles.filterGroup}>
                  <span className={styles.filterLabel}>{fa ? "مرتب‌سازی:" : "Sort:"}</span>
                  {sortOptions.map(([val, label]) => (
                    <Link
                      key={val}
                      prefetch={false}
                      href={hrefWith({ sort: val, page: 1 })}
                      className={styles.pill}
                      data-active={sort === val ? "true" : undefined}
                    >
                      {label}
                    </Link>
                  ))}
                </div>
              </div>

              <div className={styles.filterMetaRow}>
                {pagination && (
                  <span className={styles.resultCount}>
                    {fa
                      ? `${pagination.total.toLocaleString("fa-IR")} محصول پیدا شد`
                      : `${pagination.total} products found`}
                  </span>
                )}
                {hasFilters && (
                  <Link prefetch={false} href={`/${locale}${basePath}`} className={styles.filterReset}>
                    {fa ? "پاک کردن فیلترها ×" : "Clear filters ×"}
                  </Link>
                )}
              </div>
            </div>

            {cardsGrid}
          </>
        ) : (
          <div className={styles.studioLayout}>
            <aside className={styles.studioSidebar} aria-label={fa ? "فیلترهای پیشرفته" : "Filters"}>
              <div className={styles.sidebarHead}>
                <h2>{fa ? "فیلتر محصولات" : "Filter catalog"}</h2>
                {hasFilters && (
                  <Link
                    prefetch={false}
                    href={`/${locale}${basePath}${preview ? "?style=studio" : ""}`}
                    className={styles.resetLink}
                  >
                    {fa ? "پاک کردن" : "Reset"}
                  </Link>
                )}
              </div>

              <div className={styles.sidebarGroup}>
                <Link
                  prefetch={false}
                  href={hrefWith({ inStock: !inStock, page: 1 })}
                  className={styles.toggleLink}
                  data-active={inStock ? "true" : undefined}
                >
                  <span>{fa ? "فقط کالاهای موجود" : "In stock only"}</span>
                  <span className={styles.toggleTrack} aria-hidden="true">
                    <span className={styles.toggleThumb} />
                  </span>
                </Link>
                <Link
                  prefetch={false}
                  href={hrefWith({
                    delivery: delivery === "AUTOMATIC" ? "" : "AUTOMATIC",
                    page: 1,
                  })}
                  className={styles.toggleLink}
                  data-active={delivery === "AUTOMATIC" ? "true" : undefined}
                >
                  <span>{fa ? "تحویل آنی خودکار" : "Instant delivery"}</span>
                  <span className={styles.toggleTrack} aria-hidden="true">
                    <span className={styles.toggleThumb} />
                  </span>
                </Link>
              </div>

              <div className={styles.sidebarGroup}>
                <span className={styles.sidebarGroupTitle}>{fa ? "دسته‌بندی" : "Category"}</span>
                <div className={styles.sideLinks}>
                  <Link
                    prefetch={false}
                    href={hrefWith({ category: "", page: 1 })}
                    className={styles.sideLink}
                    data-active={!category ? "true" : undefined}
                  >
                    <span>{fa ? "همه دسته‌ها" : "All categories"}</span>
                  </Link>
                  {visibleCategories.map((cat) => (
                    <Link
                      key={cat.id}
                      prefetch={false}
                      href={hrefWith({ category: cat.slug, page: 1 })}
                      className={styles.sideLink}
                      data-active={category === cat.slug ? "true" : undefined}
                    >
                      <span>{localizeCategoryName(cat.slug, cat.name, locale)}</span>
                      <span>{cat.productCount.toLocaleString(fa ? "fa-IR" : "en-US")}</span>
                    </Link>
                  ))}
                </div>
              </div>

              <div className={styles.sidebarGroup}>
                <span className={styles.sidebarGroupTitle}>{fa ? "نوع دسترسی" : "Access type"}</span>
                <div className={styles.filterGroup}>
                  {accessOptions.map(([val, label]) => (
                    <Link
                      key={val || "any"}
                      prefetch={false}
                      href={hrefWith({ access: val, page: 1 })}
                      className={styles.pill}
                      data-active={access === val ? "true" : undefined}
                    >
                      {label}
                    </Link>
                  ))}
                </div>
              </div>

              <div className={styles.sidebarGroup}>
                <span className={styles.sidebarGroupTitle}>{fa ? "مدت اشتراک" : "Duration"}</span>
                <div className={styles.filterGroup}>
                  {durationOptions.map(([val, label]) => (
                    <Link
                      key={val || "any"}
                      prefetch={false}
                      href={hrefWith({ duration: val, page: 1 })}
                      className={styles.pill}
                      data-active={duration === val ? "true" : undefined}
                    >
                      {label}
                    </Link>
                  ))}
                </div>
              </div>

              <div className={styles.sidebarGroup}>
                <span className={styles.sidebarGroupTitle}>{fa ? "مرتب‌سازی" : "Sort by"}</span>
                <div className={styles.filterGroup}>
                  {sortOptions.map(([val, label]) => (
                    <Link
                      key={val}
                      prefetch={false}
                      href={hrefWith({ sort: val, page: 1 })}
                      className={styles.pill}
                      data-active={sort === val ? "true" : undefined}
                    >
                      {label}
                    </Link>
                  ))}
                </div>
              </div>
            </aside>

            <div>{cardsGrid}</div>
          </div>
        )}

        {pagination && pagination.totalPages > 1 && (
          <nav className={styles.pagination} aria-label={dict.common.page}>
            {pagination.page > 1 && (
              <Link
                prefetch={false}
                href={hrefWith({ page: pagination.page - 1 })}
                className={styles.pageLink}
              >
                {dict.common.previous}
              </Link>
            )}
            <span className={styles.pageInfo}>
              {dict.common.page} {pagination.page.toLocaleString(fa ? "fa-IR" : "en-US")} /{" "}
              {pagination.totalPages.toLocaleString(fa ? "fa-IR" : "en-US")}
            </span>
            {pagination.page < pagination.totalPages && (
              <Link
                prefetch={false}
                href={hrefWith({ page: pagination.page + 1 })}
                className={styles.pageLink}
              >
                {dict.common.next}
              </Link>
            )}
          </nav>
        )}
      </main>
    </div>
  );
}
