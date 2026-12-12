import Link from "next/link";
import type { CSSProperties } from "react";
import { productImageUrl } from "@/lib/api";
import { localizeCategoryName } from "@/lib/category-names";
import type { Locale } from "@/lib/i18n";
import type { Category, ProductSummary, ProductType } from "@/lib/types";
import { ProductCard, monogram } from "./product-card";
import { Landing3dMotion } from "./landing-3d-loader";
import shop from "./shop.module.css";
import styles from "./landing.module.css";

type Tile = {
  key: string;
  label: string;
  image: string | null;
  kind: ProductType | "CATEGORY";
};

const MAX_TILES = 8;
const MIN_TILES = 6;

// The orbit shows real catalog names and images only; prices stay in the HTML cards below.
function orbitTiles(products: ProductSummary[], categories: Category[], locale: Locale): Tile[] {
  const tiles: Tile[] = products.slice(0, MAX_TILES).map((product) => ({
    key: `p-${product.id}`,
    label: product.name,
    image: productImageUrl(product),
    kind: product.type,
  }));
  for (const category of categories) {
    if (tiles.length >= MIN_TILES) break;
    tiles.push({
      key: `c-${category.id}`,
      label: localizeCategoryName(category.slug, category.name, locale),
      image: null,
      kind: "CATEGORY",
    });
  }
  return tiles;
}

function digits(value: number, fa: boolean) {
  return value.toLocaleString(fa ? "fa-IR" : "en-US");
}

export function Landing3d({
  locale,
  products,
  categories,
  catalogUnavailable,
  supportHref,
}: {
  locale: Locale;
  products: ProductSummary[];
  categories: Category[];
  catalogUnavailable: boolean;
  supportHref: string;
}) {
  const fa = locale === "fa";
  const base = `/${locale}`;
  const arrow = fa ? "←" : "→";
  const tiles = orbitTiles(products, categories, locale);
  const visibleCategories = categories.filter((category) => category.productCount > 0).slice(0, 6);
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
  const steps = fa
    ? [
        ["ابزارت را پیدا کن", "در دسته‌بندی‌ها بگرد یا نام ابزار را جست‌وجو کن."],
        ["پلن‌ها را مقایسه کن", "مدت، نوع دسترسی و شرایط هر پلن را پیش از خرید ببین."],
        [
          "در حسابت تحویل بگیر",
          "پس از تأیید پرداخت، اطلاعات سفارش در حساب کاربری‌ات نمایش داده می‌شود.",
        ],
      ]
    : [
        ["Find your tool", "Browse categories or search for a tool by name."],
        ["Compare plans", "Check duration, access type and terms before you buy."],
        [
          "Receive it in your account",
          "Order details appear in your account after payment is confirmed.",
        ],
      ];

  return (
    <div className={styles.landing}>
      <section className={styles.hero} aria-labelledby="landing-title">
        <div className={`${styles.wrap} ${styles.heroGrid}`}>
          <div className={styles.copy}>
            <span className={styles.kicker}>
              {fa ? "فروشگاه ابزارهای هوش مصنوعی" : "AI tools store"}
            </span>
            <h1 id="landing-title">
              <span>{fa ? "همهٔ ابزارهای هوش مصنوعی" : "Every AI tool you need,"}</span>
              <span className={styles.accent}>{fa ? "در یک مدار" : "in one orbit"}</span>
            </h1>
            <p>
              {fa
                ? "اشتراک ابزارهایی مثل ChatGPT، Gemini و Claude را با پرداخت ریالی بگیر؛ پلن‌ها را کنار هم ببین و اطلاعات سفارش را در حسابت دریافت کن."
                : "Get subscriptions to tools like ChatGPT, Gemini and Claude, compare plans side by side and receive your order details in your account."}
            </p>
            <div className={styles.actions}>
              <Link
                prefetch={false}
                href={`${base}/products`}
                className="oosta-button inline-flex h-12 items-center gap-2 px-6"
              >
                {fa ? "دیدن محصولات" : "Browse products"} <span aria-hidden="true">{arrow}</span>
              </Link>
              <a href="#landing-products" className={styles.ghost}>
                {fa ? "پیشنهادهای امروز" : "Today’s picks"}
              </a>
            </div>
          </div>

          {/* Decorative: every name in the orbit is also a real link further down the page. */}
          <div className={styles.scene} data-landing-scene aria-hidden="true">
            <div className={styles.rig}>
              <div className={styles.ring} style={{ "--ring": 0 } as CSSProperties} />
              <div className={styles.ring} style={{ "--ring": 1 } as CSSProperties} />
              <div className={styles.core}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/brand/oosta-hero-v1-480.webp"
                  srcSet="/brand/oosta-hero-v2-320.webp 320w, /brand/oosta-hero-v1-480.webp 480w"
                  sizes="(max-width: 700px) 150px, 220px"
                  width={480}
                  height={480}
                  alt=""
                  fetchPriority="high"
                  decoding="async"
                />
              </div>
              <div className={styles.orbit} style={{ "--n": tiles.length } as CSSProperties}>
                {tiles.map((tile, index) => (
                  <div
                    key={tile.key}
                    className={styles.slot}
                    style={{ "--i": index } as CSSProperties}
                  >
                    <div className={styles.tile} data-kind={tile.kind}>
                      <span className={styles.tileMark}>
                        {tile.image ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={tile.image}
                            alt=""
                            width={40}
                            height={40}
                            loading="lazy"
                            decoding="async"
                          />
                        ) : tile.kind === "CATEGORY" ? (
                          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                            <path d="M12 3c.9 5.3 3.7 8.1 9 9-5.3.9-8.1 3.7-9 9-.9-5.3-3.7-8.1-9-9 5.3-.9 8.1-3.7 9-9Z" />
                          </svg>
                        ) : (
                          monogram(tile.label)
                        )}
                      </span>
                      <bdi>{tile.label}</bdi>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className={styles.stepsSection} aria-labelledby="landing-steps">
        <div className={styles.wrap}>
          <h2 id="landing-steps" className={styles.title}>
            {fa ? "از انتخاب تا تحویل، در سه قدم" : "From choosing to delivery, in three steps"}
          </h2>
          <ol className={styles.steps}>
            {steps.map(([title, body], index) => (
              <li key={title} className={styles.step}>
                <span className={styles.stepNumber} aria-hidden="true">
                  {digits(index + 1, fa)}
                </span>
                <h3>{title}</h3>
                <p>{body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {visibleCategories.length > 0 && (
        <section className={styles.wrap} aria-labelledby="landing-categories">
          <h2 id="landing-categories" className={styles.title}>
            {fa ? "دسته‌بندی‌ها" : "Categories"}
          </h2>
          <ul className={styles.categories}>
            {visibleCategories.map((category) => (
              <li key={category.id}>
                <Link
                  prefetch={false}
                  className={styles.category}
                  href={`${base}/products?${new URLSearchParams({ category: category.slug })}`}
                >
                  <strong>{localizeCategoryName(category.slug, category.name, locale)}</strong>
                  <small>
                    {fa
                      ? `${digits(category.productCount, true)} محصول`
                      : `${category.productCount} products`}
                  </small>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section
        id="landing-products"
        className={`${styles.wrap} ${styles.products}`}
        aria-labelledby="landing-products-title"
      >
        <div className={styles.head}>
          <h2 id="landing-products-title" className={styles.title}>
            {fa ? "پیشنهادهای امروز" : "Today’s picks"}
          </h2>
          <Link prefetch={false} href={`${base}/products`} className={styles.textLink}>
            {fa ? "همهٔ محصولات" : "All products"} <span aria-hidden="true">{arrow}</span>
          </Link>
        </div>
        {products.length > 0 ? (
          <div className={shop.productGrid}>
            {products.map((product) => (
              <ProductCard key={product.id} product={product} locale={locale} labels={labels} />
            ))}
          </div>
        ) : (
          <p className={styles.empty} role="status">
            {catalogUnavailable
              ? fa
                ? "فهرست محصولات الان در دسترس نیست. کمی بعد دوباره سر بزن."
                : "The product list is unavailable right now. Please check back shortly."
              : fa
                ? "هنوز محصولی برای نمایش نیست."
                : "No products to show yet."}
          </p>
        )}
      </section>

      <section className={styles.wrap} aria-labelledby="landing-help">
        <div className={styles.band}>
          <div>
            <h2 id="landing-help">
              {fa ? "نمی‌دانی کدام پلن مناسب توست؟" : "Not sure which plan fits?"}
            </h2>
            <p>
              {fa
                ? "کاربردت را در تلگرام بنویس؛ پیش از خرید کمکت می‌کنیم ابزار و پلن درست را انتخاب کنی."
                : "Tell us what you need on Telegram and we’ll help you choose before you buy."}
            </p>
          </div>
          <a
            href={supportHref}
            target="_blank"
            rel="noopener noreferrer"
            className="oosta-button inline-flex h-12 items-center gap-2 px-6"
          >
            {fa ? "مشاوره در تلگرام" : "Ask on Telegram"} <span aria-hidden="true">↗</span>
          </a>
        </div>
      </section>
      <Landing3dMotion tiles={tiles.map(({ label, kind }) => ({ label, kind }))} />
    </div>
  );
}
