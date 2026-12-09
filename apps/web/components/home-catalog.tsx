import Link from "next/link";
import { ProductCard } from "@/components/product-card";
import type { Category, ProductSummary } from "@/lib/types";
import type { Locale } from "@/lib/i18n";
import styles from "./home.module.css";

type Tint = "ai" | "license" | "gift";

type CategoryIconKind =
  | "learning"
  | "ai"
  | "api"
  | "security"
  | "dev"
  | "office"
  | "license"
  | "media"
  | "design"
  | "gaming"
  | "gift"
  | "default";

// An icon kind and product-type tint for each storefront category.
const categoryIcons: Record<string, [CategoryIconKind, Tint]> = {
  learning: ["learning", "ai"],
  "ai-and-creative-tools": ["ai", "ai"],
  "ai-tools": ["ai", "ai"],
  "ai-accounts": ["ai", "ai"],
  "api-subscriptions": ["api", "license"],
  "digital-security": ["security", "license"],
  "developer-tools": ["dev", "license"],
  "office-and-productivity": ["office", "license"],
  "software-licenses": ["license", "license"],
  entertainment: ["media", "gift"],
  "design-and-media": ["design", "gift"],
  "gaming-and-connectivity": ["gaming", "gift"],
  "gift-cards": ["gift", "gift"],
};

const englishLabels: Record<string, string> = {
  learning: "Learning & languages",
  "ai-and-creative-tools": "AI & creative tools",
  "api-subscriptions": "API subscriptions & credits",
  "digital-security": "Security & privacy",
  "developer-tools": "Development & automation",
  entertainment: "Entertainment & streaming",
  "design-and-media": "Design & media",
  "ai-tools": "AI tools",
  "office-and-productivity": "Office & productivity",
  "gaming-and-connectivity": "Gaming & connectivity",
};

function iconFor(category: Category): [CategoryIconKind, Tint] {
  return categoryIcons[category.slug] ?? ["default", "ai"];
}

function CategoryIcon({ kind }: { kind: CategoryIconKind }) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {kind === "learning" && (
        <>
          <path d="M12 4 2.5 9 12 14l9.5-5L12 4Z" fill="currentColor" fillOpacity="0.18" />
          <path d="M6.5 11.2V16c0 1.4 2.5 2.75 5.5 2.75s5.5-1.35 5.5-2.75v-4.8" />
          <path d="M21 9.5v5.5" />
        </>
      )}
      {kind === "api" && (
        <>
          <line x1="10.05" y1="10.05" x2="6.95" y2="6.95" />
          <line x1="13.95" y1="10.05" x2="17.05" y2="6.95" />
          <line x1="10.05" y1="13.95" x2="6.95" y2="17.05" />
          <line x1="13.95" y1="13.95" x2="17.05" y2="17.05" />
          <circle cx="12" cy="12" r="2.75" fill="currentColor" fillOpacity="0.2" />
          <circle cx="5.5" cy="5.5" r="2" />
          <circle cx="18.5" cy="5.5" r="2" />
          <circle cx="5.5" cy="18.5" r="2" />
          <circle cx="18.5" cy="18.5" r="2" />
        </>
      )}
      {kind === "security" && (
        <>
          <path
            d="M12 2.75 4.5 5.75v5.5c0 4.8 3.2 8.95 7.5 10.25 4.3-1.3 7.5-5.45 7.5-10.25v-5.5L12 2.75Z"
            fill="currentColor"
            fillOpacity="0.18"
          />
          <path d="m9 12.2 2.1 2.1 4.2-4.3" />
        </>
      )}
      {kind === "dev" && (
        <>
          <rect
            x="3"
            y="4.5"
            width="18"
            height="15"
            rx="3"
            fill="currentColor"
            fillOpacity="0.16"
          />
          <path d="m7.5 9.5 3 2.5-3 2.5" />
          <line x1="12.5" y1="14.5" x2="16.5" y2="14.5" />
        </>
      )}
      {kind === "media" && (
        <>
          <rect
            x="3"
            y="4.5"
            width="18"
            height="15"
            rx="3.5"
            fill="currentColor"
            fillOpacity="0.16"
          />
          <path d="m10 9.1 5.5 2.9-5.5 2.9V9.1Z" fill="currentColor" fillOpacity="0.28" />
        </>
      )}
      {kind === "design" && (
        <>
          <path
            d="M12 3 5.75 11.25 8 17.5h8l2.25-6.25L12 3Z"
            fill="currentColor"
            fillOpacity="0.18"
          />
          <line x1="12" y1="3" x2="12" y2="10.25" />
          <circle cx="12" cy="11.75" r="1.5" />
          <rect x="7" y="17.5" width="10" height="3" rx="1" />
        </>
      )}
      {kind === "ai" && (
        <>
          <path
            d="M10.5 4.25c.75 4.45 2.8 6.5 7.25 7.25-4.45.75-6.5 2.8-7.25 7.25-.75-4.45-2.8-6.5-7.25-7.25 4.45-.75 6.5-2.8 7.25-7.25Z"
            fill="currentColor"
            fillOpacity="0.2"
          />
          <path d="M18 3.25c.35 1.85 1.15 2.65 3 3-1.85.35-2.65 1.15-3 3-.35-1.85-1.15-2.65-3-3 1.85-.35 2.65-1.15 3-3Z" />
        </>
      )}
      {kind === "office" && (
        <>
          <rect
            x="3.75"
            y="3.75"
            width="7"
            height="7"
            rx="1.75"
            fill="currentColor"
            fillOpacity="0.2"
          />
          <rect x="13.25" y="3.75" width="7" height="7" rx="1.75" />
          <rect x="3.75" y="13.25" width="7" height="7" rx="1.75" />
          <rect
            x="13.25"
            y="13.25"
            width="7"
            height="7"
            rx="1.75"
            fill="currentColor"
            fillOpacity="0.2"
          />
        </>
      )}
      {kind === "license" && (
        <>
          <circle cx="8" cy="14" r="4" fill="currentColor" fillOpacity="0.18" />
          <path d="m11 11 7.5-7.5M16.5 5.5l2 2M14 8l1.75 1.75" />
        </>
      )}
      {kind === "gaming" && (
        <>
          <path
            d="M6.5 7.5h11a4.5 4.5 0 0 1 4.4 5.45l-.85 3.8A2.5 2.5 0 0 1 16.5 18l-1.9-2.25H9.4L7.5 18a2.5 2.5 0 0 1-4.55-1.25l-.85-3.8A4.5 4.5 0 0 1 6.5 7.5Z"
            fill="currentColor"
            fillOpacity="0.18"
          />
          <path d="M8 10.25v3M6.5 11.75h3" />
          <circle cx="15.5" cy="11" r="0.75" fill="currentColor" />
          <circle cx="17.5" cy="12.75" r="0.75" fill="currentColor" />
        </>
      )}
      {kind === "gift" && (
        <>
          <rect
            x="3.5"
            y="8"
            width="17"
            height="3.5"
            rx="1"
            fill="currentColor"
            fillOpacity="0.2"
          />
          <path d="M5.5 11.5h13V19a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 19v-7.5Z" />
          <line x1="12" y1="8" x2="12" y2="20.5" />
          <path d="M12 8H9.25a2 2 0 1 1 0-4C11.2 4 12 8 12 8Zm0 0h2.75a2 2 0 1 0 0-4C12.8 4 12 8 12 8Z" />
        </>
      )}
      {kind === "default" && (
        <>
          <rect
            x="4"
            y="4"
            width="6.75"
            height="6.75"
            rx="2"
            fill="currentColor"
            fillOpacity="0.18"
          />
          <rect x="13.25" y="4" width="6.75" height="6.75" rx="2" />
          <rect x="4" y="13.25" width="6.75" height="6.75" rx="2" />
          <rect x="13.25" y="13.25" width="6.75" height="6.75" rx="2" />
        </>
      )}
    </svg>
  );
}

export function HomeCatalog({
  locale,
  products,
  categories,
  unavailable,
  showPicks = true,
}: {
  locale: Locale;
  products: ProductSummary[];
  categories: Category[];
  categoryLabels?: Record<string, string>;
  unavailable: boolean;
  showPicks?: boolean;
}) {
  const fa = locale === "fa";
  const browse = fa ? "همهٔ محصولات" : "All products";
  const catalogHref = `/${locale}/products`;
  // Two full rows of four (Figma home); the "all products" link covers the rest.
  const visible = categories.filter((item) => item.productCount > 0).slice(0, 8);
  const labels = fa
    ? {
        from: "از",
        inStock: "موجود",
        outOfStock: "ناموجود",
        featured: "منتخب",
        off: "تخفیف",
        left: "باقی‌مانده",
      }
    : {
        from: "From",
        inStock: "Available",
        outOfStock: "Out of stock",
        featured: "Featured",
        off: "off",
        left: "left",
      };

  const picks = products.slice(0, 8);

  return (
    <>
      {showPicks && (
        <section
          id="home-catalog"
          className={`${styles.wrap} ${styles.picksSection}`}
          aria-labelledby="catalog-title"
        >
          <div className={styles.sectionHead}>
            <div>
              <span className={styles.eyebrow}>{fa ? "پرطرفدارترین‌ها" : "Most popular"}</span>
              <h2 id="catalog-title">{fa ? "منتخب اوستا" : "Oosta picks"}</h2>
            </div>
            <Link href={catalogHref} prefetch={false} className={styles.textLink}>
              {browse}
              <span aria-hidden="true">{fa ? "←" : "→"}</span>
            </Link>
          </div>
          {picks.length > 0 && !unavailable ? (
            <ul className={styles.products}>
              {picks.map((product, index) => (
                <li key={product.id}>
                  <ProductCard
                    product={product}
                    locale={locale}
                    labels={labels}
                    priority={index < 2}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <div className={styles.empty}>
              <p>
                {unavailable
                  ? fa
                    ? "دریافت محصولات ممکن نشد."
                    : "Products couldn't be loaded."
                  : fa
                    ? "محصولی برای نمایش نیست."
                    : "No products to display."}
              </p>
              <Link className={styles.textLink} href={catalogHref} prefetch={false}>
                {browse}
              </Link>
            </div>
          )}
        </section>
      )}
      {visible.length > 0 && (
        <section
          className={`${styles.wrap} ${styles.categories}`}
          aria-labelledby="categories-title"
        >
          <div className={styles.sectionHead}>
            <div>
              <span className={styles.eyebrow}>
                {fa ? "از کاربرد شروع کن" : "Start from your task"}
              </span>
              <h2 id="categories-title">{fa ? "دسته‌بندی‌ها" : "Categories"}</h2>
            </div>
          </div>
          <nav aria-label={fa ? "دسته‌بندی محصولات" : "Product categories"}>
            <ul className={styles.tiles}>
              {visible.map((item) => {
                const [icon, tint] = iconFor(item);
                return (
                  <li key={item.id}>
                    <Link
                      className={styles.tile}
                      href={catalogHref + "?" + new URLSearchParams({ category: item.slug })}
                      prefetch={false}
                    >
                      <span className={styles.tileTop}>
                        <span className={styles.tileGlyph} data-tint={tint} aria-hidden="true">
                          <CategoryIcon kind={icon} />
                        </span>
                        <span aria-hidden="true">{fa ? "←" : "→"}</span>
                      </span>
                      <h3>{fa ? item.name : (englishLabels[item.slug] ?? item.name)}</h3>
                      <small>
                        {fa
                          ? `${item.productCount.toLocaleString("fa-IR")} محصول`
                          : `${item.productCount} ${item.productCount === 1 ? "product" : "products"}`}
                      </small>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
        </section>
      )}
    </>
  );
}
