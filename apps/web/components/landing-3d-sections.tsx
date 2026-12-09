import type { CSSProperties } from "react";
import Link from "next/link";
import type { Dictionary } from "@/app/[locale]/dictionaries";
import { assetUrl, productImageUrl } from "@/lib/api";
import { brandThemeFor } from "@/lib/brand-themes";
import { localizeCategoryName } from "@/lib/category-names";
import { formatPrice } from "@/lib/format";
import type { Locale } from "@/lib/i18n";
import { availabilityLabel, dedupePlans, plansByAvailability } from "@/lib/product-availability";
import { fetchJson } from "@/lib/seo";
import type {
  BlogPostSummary,
  Category,
  Paginated,
  ProductDetail,
  ProductSummary,
  ProductType,
} from "@/lib/types";
import { Button } from "@/components/ui/button";
import { HomeCatalog } from "./home-catalog";
import { HomeCompare, type CompareProduct } from "./home-compare";
import { HomeTrust, type TrustPayment } from "./home-trust";
import { Landing3DCanvas } from "./landing-3d-canvas";
import { Landing3DLogo } from "./landing-3d-logo";
import { TiltCard } from "./landing-3d-tilt";
import { monogram } from "./product-card";
import { PromptLab } from "./prompt-lab";
import homeStyles from "./home.module.css";
import styles from "./landing-3d.module.css";

const COMPARE_SLUGS = ["chatgpt", "gemini", "claude"];

type ShowcaseItem = {
  id: string;
  slug: string;
  name: string;
  href: string;
  badge: string;
  category: string;
  priceText: string;
  image: string | null;
  kind: ProductType;
};

function StepIcon({ index }: { index: number }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      focusable="false"
    >
      {index === 0 ? (
        <>
          <line x1="4" y1="6" x2="20" y2="6" />
          <line x1="4" y1="12" x2="20" y2="12" />
          <line x1="4" y1="18" x2="20" y2="18" />
          <circle cx="9" cy="6" r="2.2" fill="currentColor" />
          <circle cx="15" cy="12" r="2.2" fill="currentColor" />
          <circle cx="11" cy="18" r="2.2" fill="currentColor" />
        </>
      ) : index === 1 ? (
        <>
          <path
            d="M12 2.75 4.5 5.75v5.5c0 4.8 3.2 8.95 7.5 10.25 4.3-1.3 7.5-5.45 7.5-10.25v-5.5L12 2.75Z"
            fill="currentColor"
            fillOpacity="0.16"
          />
          <path d="m9 12.2 2.1 2.1 4.2-4.3" />
        </>
      ) : (
        <path
          d="M13 2 4.5 13.5H11l-1 8.5L19.5 10.5H13L13 2Z"
          fill="currentColor"
          fillOpacity="0.2"
        />
      )}
    </svg>
  );
}

function BenefitIcon({ index }: { index: number }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      focusable="false"
    >
      {index === 0 ? (
        <path
          d="M13 2 4.5 13.5H11l-1 8.5L19.5 10.5H13L13 2Z"
          fill="currentColor"
          fillOpacity="0.2"
        />
      ) : index === 1 ? (
        <>
          <path d="m12 3 9 4.5-9 4.5-9-4.5L12 3Z" fill="currentColor" fillOpacity="0.18" />
          <path d="m3 12 9 4.5 9-4.5M3 16.5 12 21l9-4.5" />
        </>
      ) : index === 2 ? (
        <path
          d="m12 3 1.9 4.7L18.5 9.5l-4.6 1.8L12 16l-1.9-4.7L5.5 9.5l4.6-1.8L12 3Zm6.5 12 .9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9.9-2.1Z"
          fill="currentColor"
          fillOpacity="0.18"
        />
      ) : (
        <path
          d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.4 0-2.7-.35-3.9-.95L3 20.5l1.45-5.1A8.5 8.5 0 1 1 21 11.5Z"
          fill="currentColor"
          fillOpacity="0.16"
        />
      )}
    </svg>
  );
}

function toLocalizedDigits(value: number, fa: boolean): string {
  return value.toLocaleString(fa ? "fa-IR" : "en-US");
}

function buildFallbackShowcase(base: string, fa: boolean): ShowcaseItem[] {
  return [
    {
      id: "fallback-chatgpt",
      slug: "chatgpt",
      name: "ChatGPT Plus",
      href: `${base}/products`,
      badge: fa ? "پرفروش‌ترین" : "Most popular",
      category: fa ? "هوش مصنوعی" : "AI Assistant",
      priceText: fa ? "مشاهدهٔ پلن‌ها" : "View plans",
      image: null,
      kind: "ACCOUNT",
    },
    {
      id: "fallback-gemini",
      slug: "gemini",
      name: "Gemini Advanced",
      href: `${base}/products`,
      badge: fa ? "تحویل خودکار" : "Instant delivery",
      category: fa ? "هوش مصنوعی" : "AI Workspace",
      priceText: fa ? "مشاهدهٔ پلن‌ها" : "View plans",
      image: null,
      kind: "ACCOUNT",
    },
    {
      id: "fallback-claude",
      slug: "claude",
      name: "Claude Pro",
      href: `${base}/products`,
      badge: fa ? "کدنویسی و تحلیل" : "Coding & writing",
      category: fa ? "هوش مصنوعی" : "AI Reasoning",
      priceText: fa ? "مشاهدهٔ پلن‌ها" : "View plans",
      image: null,
      kind: "ACCOUNT",
    },
    {
      id: "fallback-cursor",
      slug: "cursor",
      name: "Cursor Pro",
      href: `${base}/products`,
      badge: fa ? "محبوب برنامه‌نویسان" : "For developers",
      category: fa ? "ابزار توسعه" : "Developer IDE",
      priceText: fa ? "مشاهدهٔ پلن‌ها" : "View plans",
      image: null,
      kind: "LICENSE",
    },
  ];
}

function productPriceLabel(product: ProductSummary, locale: Locale): string {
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
  const formatted = formatPrice(product.priceFrom, product.currency, locale);
  return fa ? `از ${formatted}` : `From ${formatted}`;
}

export async function Landing3DSections({
  locale,
  heroTitle,
  heroSubtitle,
  supportHref,
  preview = false,
}: {
  locale: Locale;
  dict: Dictionary;
  heroTitle: string;
  heroSubtitle: string;
  supportHref: string;
  preview?: boolean;
}) {
  const [categoryData, productData, blogData, compareData, payment] = await Promise.all([
    fetchJson<{ categories: Category[] }>("/categories", 30),
    fetchJson<Paginated<ProductSummary>>("/products?pageSize=8&sort=recommended", 0),
    fetchJson<{ posts: BlogPostSummary[] }>("/blog", 30),
    fetchJson<{
      products: Array<{
        id: string;
        name: string;
        slug: string;
        plans: ProductDetail["plans"];
      }>;
    }>(`/products/compare?slugs=${COMPARE_SLUGS.join(",")}`, 0),
    fetchJson<NonNullable<TrustPayment>>("/payments/config", 30),
  ]);

  // eslint-disable-next-line react-hooks/purity -- This server component validates cached prices at request time.
  const now = Date.now();
  const liveProducts = (productData?.items ?? []).map((product) =>
    product.indicativePriceFrom && Date.parse(product.indicativePriceFrom.expiresAt) <= now
      ? { ...product, indicativePriceFrom: null }
      : product,
  );

  const fa = locale === "fa";
  const base = `/${locale}`;
  const arrow = fa ? "←" : "→";
  const heroLines = heroTitle.split("\n");
  const categories = categoryData?.categories ?? [];
  const articles = blogData?.posts.slice(0, 3) ?? [];

  const shortcuts = ["chatgpt", "gemini", "cursor", "canva", "capcut"].flatMap((slug) =>
    liveProducts.filter((product) => product.slug === slug),
  );

  const showcaseItems: ShowcaseItem[] =
    liveProducts.length > 0
      ? liveProducts.slice(0, 6).map((product) => ({
          id: product.id,
          slug: product.slug,
          name: product.name,
          href: `${base}/products/${product.slug}`,
          badge: availabilityLabel(product, locale),
          category: localizeCategoryName(product.category.slug, product.category.name, locale),
          priceText: productPriceLabel(product, locale),
          image: productImageUrl(product),
          kind: product.type,
        }))
      : buildFallbackShowcase(base, fa);

  const comparison: CompareProduct[] = (compareData?.products ?? []).flatMap((product) => {
    const inStockPlans = (product?.plans ?? []).filter(
      (plan) => plan.availability !== "OUT_OF_STOCK",
    );
    const pricedOnline = inStockPlans.filter(
      (plan) =>
        !plan.supplierInquiryOnly &&
        plan.supplierCheckoutEligible !== false &&
        (plan.quoteRequired
          ? Boolean(plan.indicativePrice && Date.parse(plan.indicativePrice.expiresAt) > now)
          : plan.effectivePrice > 0),
    );
    const unique = dedupePlans(
      plansByAvailability(pricedOnline.length ? pricedOnline : inStockPlans),
    );
    return product && unique.length >= 2
      ? [{ name: product.name, slug: product.slug, plans: unique.slice(0, 4) }]
      : [];
  });

  const deliverySteps = fa
    ? [
        {
          title: "پلنت رو انتخاب کن",
          body: "نوع اکانت، مدت زمان و ضمانت هر پلن رو قبل از خرید شفاف ببین.",
        },
        {
          title: "راحت و امن پرداخت کن",
          body: "با درگاه بانکی یا قسطی پرداخت کن و سفارشت رو توی پنل پیگیری کن.",
        },
        {
          title: "آنی تحویل بگیر",
          body: "اطلاعات اکانت‌های موجود بلافاصله بعد از پرداخت توی حسابت میاد.",
        },
      ]
    : [
        {
          title: "Pick a plan with clarity",
          body: "Review access type, duration, and warranty terms side by side before checking out.",
        },
        {
          title: "Fast, verified checkout",
          body: "Pay through the most secure licensed gateways, with clear order tracking in your account.",
        },
        {
          title: "Automatic instant delivery",
          body: "In-stock credentials and license details appear directly in your account once confirmed.",
        },
      ];

  const benefits = fa
    ? [
        {
          tag: "تحویل آنی",
          title: "بدون معطلی تحویل بگیر",
          body: "سفارش‌های موجود بدون انتظار، بلافاصله بعد از پرداخت توی داشبوردت آماده می‌شن.",
        },
        {
          tag: "شفاف",
          title: "مقایسه واقعی قبل از خرید",
          body: "تفاوت اکانت شخصی، اشتراکی و لایسنس رو روشن ببین تا دقیقاً چیزی که می‌خوای بگیری.",
        },
        {
          tag: "آزمایشگاه پرامپت",
          title: "رایگان تمرین کن",
          body: "قبل از خرید اشتراک، توی آزمایشگاه اوستا پرامپت بنویس و نتیجه بهتری بگیر.",
        },
        {
          tag: "پشتیبانی واقعی",
          title: "مشاوره تو تلگرام و تیکت",
          body: "اگه بین ابزارها شک داری، قبل از خرید ازمون بپرس یا سفارشت رو با تیکت پیگیری کن.",
        },
      ]
    : [
        {
          tag: "Instant fulfillment",
          title: "Automatic delivery on stock",
          body: "In-stock AI accounts and licenses are provisioned directly into your order history after confirmation.",
        },
        {
          tag: "Clear comparison",
          title: "No guesswork on plan terms",
          body: "Compare private, shared, and license options clearly before paying so you choose the right tier.",
        },
        {
          tag: "Prompt Lab",
          title: "Practise before subscribing",
          body: "Shape sharper prompts directly in Oosta’s browser lab at zero cost before choosing a tool.",
        },
        {
          tag: "Direct support",
          title: "Telegram guidance & order tickets",
          body: "Ask for tool recommendations before buying or track every order with built-in support tickets.",
        },
      ];

  return (
    <div className={styles.landing}>
      {preview && (
        <div
          className={styles.previewBar}
          role="region"
          aria-label={fa ? "نوار پیش‌نمایش" : "Preview bar"}
        >
          <div className={`${styles.wrap} ${styles.previewBarInner}`}>
            <span className={styles.previewBadge}>
              <span className={styles.previewDot} aria-hidden="true" />
              {fa ? "پیش‌نمایش لندینگ سه‌بعدی اوستا" : "Oosta 3D landing preview"}
            </span>
            <Link prefetch={false} href={base} className={styles.previewBackLink}>
              <span>{fa ? "بازگشت به صفحه اصلی" : "Back to homepage"}</span>
              <span aria-hidden="true">{arrow}</span>
            </Link>
          </div>
        </div>
      )}

      {/* ---------------- 3D Hero Stage ---------------- */}
      <section className={styles.stage} aria-labelledby="landing-3d-title">
        <div className={styles.canvasLayer}>
          <Landing3DCanvas className={styles.canvas} />
        </div>

        <div className={styles.wrap}>
          <div className={styles.heroGrid}>
            <div className={styles.heroCopy}>
              <span className={styles.heroPill}>
                {fa ? "اوستا ای‌آی · فروشگاه ابزارهای هوش مصنوعی" : "Oosta AI • 3D Storefront"}
              </span>

              <h1 id="landing-3d-title">
                {heroLines.map((line, i) => (
                  <span key={i}>{line}</span>
                ))}
              </h1>

              <p className={styles.heroSubtitle}>{heroSubtitle}</p>

              <form
                role="search"
                action={`${base}/products`}
                method="get"
                className={styles.search}
                aria-label={fa ? "جست‌وجوی محصولات اوستا" : "Search Oosta products"}
              >
                <svg
                  className={styles.searchIcon}
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <circle cx="11" cy="11" r="7" />
                  <path d="m20 20-3.5-3.5" />
                </svg>
                <label className="sr-only" htmlFor="landing-3d-search">
                  {fa ? "نام محصول" : "Product name"}
                </label>
                <input
                  id="landing-3d-search"
                  name="q"
                  type="search"
                  dir="auto"
                  maxLength={100}
                  placeholder={
                    fa ? "جست‌وجوی ChatGPT، Gemini، Claude..." : "Search ChatGPT, Gemini, Claude..."
                  }
                />
                <Button type="submit" size="lg">
                  {fa ? "جست‌وجو" : "Search"}
                </Button>
              </form>

              {shortcuts.length > 0 && (
                <nav
                  className={styles.shortcuts}
                  aria-label={fa ? "دسترسی سریع به محصولات" : "Quick product links"}
                >
                  <span>{fa ? "پرجست‌وجوها:" : "Popular:"}</span>
                  {shortcuts.map((product) => (
                    <Link
                      prefetch={false}
                      key={product.id}
                      href={`${base}/products/${product.slug}`}
                    >
                      <bdi>{product.name}</bdi>
                    </Link>
                  ))}
                </nav>
              )}

              <div className={styles.heroActions}>
                <Link
                  prefetch={false}
                  href={`${base}/products`}
                  className={`oosta-button ${styles.heroCtaPrimary}`}
                >
                  <span>{fa ? "دیدن اکانت‌ها و پلن‌ها" : "Browse AI accounts"}</span>
                  <span aria-hidden="true">{arrow}</span>
                </Link>
                <a href="#landing-prompt-lab" className={styles.heroCtaSecondary}>
                  {fa ? "تمرین رایگان پرامپت" : "Try prompt lab"}
                </a>
              </div>
            </div>

            <div className={styles.heroShowcase}>
              <Landing3DLogo locale={locale} />
            </div>
          </div>
        </div>
      </section>

      <HomeTrust locale={locale} payment={payment} />

      {/* ---------------- 3D Featured AI Showcase ---------------- */}
      <section className={styles.section} aria-labelledby="showcase-title">
        <div className={styles.wrap}>
          <div className={styles.sectionHead}>
            <div>
              <h2 id="showcase-title">
                {fa ? "پرفروش‌ترین ابزارهای هوش مصنوعی" : "Featured AI accounts & tools"}
              </h2>
            </div>
            <Link prefetch={false} href={`${base}/products`} className={styles.textLink}>
              {fa ? "همه محصولات" : "All products"}
              <span aria-hidden="true">{arrow}</span>
            </Link>
          </div>

          <div className={styles.productsGrid}>
            {showcaseItems.map((item) => {
              const theme = brandThemeFor({ slug: item.slug, type: item.kind });
              const brandStyle = {
                "--brand-from": theme.from,
                "--brand-mid": theme.mid,
                "--brand-to": theme.to,
                "--brand-glow": theme.glow,
              } as CSSProperties;

              return (
                <TiltCard key={item.id} className={styles.productCardWrap}>
                  <Link prefetch={false} href={item.href} className={styles.productLink}>
                    <div className={styles.productBanner} style={brandStyle}>
                      <span className={styles.productPill}>{item.badge}</span>
                      <span
                        className={styles.productOrb}
                        data-kind={item.kind}
                        data-image={item.image ? "true" : "false"}
                        style={{ "--brand-glow": theme.glow } as CSSProperties}
                      >
                        {item.image ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={item.image} alt="" width={84} height={84} loading="lazy" />
                        ) : (
                          <span className={styles.productMonogram} aria-hidden="true">
                            {monogram(item.name)}
                          </span>
                        )}
                      </span>
                    </div>

                    <div className={styles.productBody}>
                      <h3 className={styles.productTitle}>
                        <bdi>{item.name}</bdi>
                      </h3>
                      <p className={styles.productMeta}>{item.category}</p>

                      <div className={styles.productBottom}>
                        <span className={styles.productPrice}>{item.priceText}</span>
                        <span className={styles.productArrow}>
                          {fa ? "مشاهده" : "Explore"} <span aria-hidden="true">{arrow}</span>
                        </span>
                      </div>
                    </div>
                  </Link>
                </TiltCard>
              );
            })}
          </div>
        </div>
      </section>

      {/* ---------------- Categories ---------------- */}
      <HomeCatalog
        locale={locale}
        products={liveProducts}
        categories={categories}
        unavailable={productData === null}
        showPicks={false}
      />

      {/* ---------------- 3D Delivery Flow ---------------- */}
      <section className={`${styles.section} ${styles.sectionAlt}`} aria-labelledby="flow-title">
        <div className={styles.wrap}>
          <div className={styles.sectionHead}>
            <div>
              <span className={styles.eyebrow}>
                {fa ? "چطور کار می‌کنه؟" : "How Oosta delivers"}
              </span>
              <h2 id="flow-title">
                {fa
                  ? "خرید و تحویل تو ۳ قدم"
                  : "From selection to instant access in 3 steps"}
              </h2>
            </div>
          </div>

          <div className={styles.stepsGrid}>
            {deliverySteps.map((step, index) => (
              <TiltCard key={step.title} className={styles.stepCard}>
                <div className={styles.stepInner}>
                  <span className={styles.stepWatermark} aria-hidden="true">
                    {toLocalizedDigits(index + 1, fa)}
                  </span>
                  <div className={styles.stepHead}>
                    <span className={styles.stepIconBadge} aria-hidden="true">
                      <StepIcon index={index} />
                    </span>
                    <span className={styles.stepNumber}>
                      {fa ? `قدم ${toLocalizedDigits(index + 1, true)}` : `Step ${index + 1}`}
                    </span>
                  </div>
                  <h3>{step.title}</h3>
                  <p>{step.body}</p>
                </div>
              </TiltCard>
            ))}
          </div>
        </div>
      </section>

      {/* ---------------- Live Comparison & Prompt Lab ---------------- */}
      {comparison.length > 0 && <HomeCompare locale={locale} products={comparison} />}

      <div id="landing-prompt-lab">
        <PromptLab key={locale} locale={locale} />
      </div>

      {/* ---------------- Oosta Journal ---------------- */}
      {articles.length > 0 && (
        <section className={homeStyles.journal} id="learning" aria-labelledby="learning-title">
          <div className={homeStyles.wrap}>
            <div className={homeStyles.sectionHead}>
              <h2 id="learning-title">{fa ? "مجلهٔ اوستا" : "Oosta journal"}</h2>
              <Link prefetch={false} href={`${base}/blog`} className={homeStyles.textLink}>
                {fa ? "همهٔ مقاله‌ها" : "All articles"}
                <span aria-hidden="true">{arrow}</span>
              </Link>
            </div>
            <ul className={homeStyles.articles}>
              {articles.map((item) => (
                <li key={item.id}>
                  <Link
                    prefetch={false}
                    href={`${base}/blog/${item.slug}`}
                    className={homeStyles.article}
                  >
                    <div className={homeStyles.cover}>
                      {item.hasCover && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={assetUrl(`/blog-cover/${item.id}`)}
                          alt=""
                          loading="lazy"
                          decoding="async"
                        />
                      )}
                      {item.tag && <span className={homeStyles.tag}>{item.tag}</span>}
                    </div>
                    <div className={homeStyles.articleBody}>
                      <h3>{item.title}</h3>
                      {item.excerpt && <p>{item.excerpt}</p>}
                      {item.readingMinutes ? (
                        <small>
                          {fa
                            ? `${toLocalizedDigits(item.readingMinutes, true)} دقیقه مطالعه`
                            : `${item.readingMinutes} min read`}
                        </small>
                      ) : null}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {/* ---------------- Why Oosta AI ---------------- */}
      <section className={styles.section} aria-labelledby="benefits-title">
        <div className={styles.wrap}>
          <div className={styles.sectionHead}>
            <div>
              <span className={styles.eyebrow}>{fa ? "چرا اوستا؟" : "Why Oosta AI"}</span>
              <h2 id="benefits-title">
                {fa
                  ? "چرا کاربرا اوستا رو انتخاب می‌کنن؟"
                  : "Built for confident choice and real work"}
              </h2>
            </div>
          </div>

          <div className={styles.benefitsGrid}>
            {benefits.map((item, index) => (
              <TiltCard key={item.title} className={styles.benefitCard}>
                <div className={styles.benefitInner}>
                  <div className={styles.benefitHead}>
                    <span className={styles.benefitIconBadge} aria-hidden="true">
                      <BenefitIcon index={index} />
                    </span>
                    <span className={styles.benefitTag}>{item.tag}</span>
                  </div>
                  <h3>{item.title}</h3>
                  <p>{item.body}</p>
                </div>
              </TiltCard>
            ))}
          </div>
        </div>
      </section>

      {/* ---------------- Closing Navy/Mint Band ---------------- */}
      <section className={styles.bandSection} aria-labelledby="landing-cta-title">
        <div className={styles.wrap}>
          <TiltCard className={styles.bandCard}>
            <div className={styles.bandInner}>
              <div className={styles.bandCopy}>
                <h2 id="landing-cta-title">
                  {fa
                    ? "هنوز مطمئن نیستی کدوم ابزار به کارت میاد؟"
                    : "Ready to start with the right AI tool?"}
                </h2>
                <p>
                  {fa
                    ? "بگو برای چه کاری می‌خوای تا تو تلگرام راهنماییت کنیم، یا مستقیم برو سراغ فروشگاه."
                    : "Not sure whether ChatGPT, Gemini, Claude, or Cursor fits best? Ask on Telegram before buying or explore the store."}
                </p>
              </div>
              <div className={styles.bandActions}>
                <a
                  href={supportHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`oosta-button ${styles.heroCtaPrimary}`}
                >
                  {fa ? "مشاوره در تلگرام" : "Ask on Telegram"} <span aria-hidden="true">↗</span>
                </a>
                <Link
                  prefetch={false}
                  href={`${base}/products`}
                  className={styles.heroCtaSecondary}
                >
                  {fa ? "رفتن به فروشگاه" : "Open store"} <span aria-hidden="true">{arrow}</span>
                </Link>
              </div>
            </div>
          </TiltCard>
        </div>
      </section>
    </div>
  );
}
