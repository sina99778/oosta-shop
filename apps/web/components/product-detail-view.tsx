"use client";

import type { CSSProperties } from "react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { localizeCategoryName } from "@/lib/category-names";
import { brandThemeFor } from "@/lib/brand-themes";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { ApiError, api, assetUrl, productImageUrl } from "@/lib/api";
import { apiErrorMessage } from "@/lib/api-error-message";
import { notifyCartChanged } from "@/lib/cart-events";
import { addGuestCartItem } from "@/lib/guest-cart";
import { Container } from "@/components/ui/container";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { Markdown } from "@/components/markdown";
import { monogram } from "@/components/product-card";
import { TiltCard } from "./landing-3d-tilt";
import { IndicativePriceLabel } from "./indicative-price";
import { ProductPurchaseAction } from "./product-purchase-action";
import { VariantSelector } from "./variant-selector";
import { SupplierQuotePanel } from "./supplier-quote-panel";
import { StockAlertButton } from "./stock-alert-button";
import { CartAddedNotice } from "./checkout-ui";
import { TrustIcon, trustItems } from "./home-trust";
import layout from "./product-detail.module.css";
import { consumePlanReturn, trackGaAddToCart, trackStorefrontStep } from "@/lib/storefront-metrics";
import styles from "./shop.module.css";
import { cn } from "@/lib/cn";
import { formatPrice, formatDate } from "@/lib/format";
import { purchasePlanLabel as planDisplayLabel, purchaseTrustSummary as planTrustSummary } from "@/lib/product-variant";
import { isApiProduct } from "@/lib/site-policies";
import {
  availabilityLabel,
  availabilityOf,
  canBuyPlan,
  purchaseChoices as dedupePlans,
  purchaseKey,
  isStockedPlan,
  plansByAvailability,
} from "@/lib/product-availability";
import type { Locale } from "@/lib/i18n";
import type { CheckoutMethods } from "@/lib/product-availability";
import type { ProductDetail } from "@/lib/types";
import type { Dictionary } from "@/app/[locale]/dictionaries";

type ProductPricesPatch = {
  slug: string;
  availability: ProductDetail["availability"];
  availableStock: number;
  inStock: boolean;
  onlineCheckoutAvailable: boolean;
  priceFrom: number | null;
  indicativePriceFrom: ProductDetail["indicativePriceFrom"];
  supplierStockUnconfirmed: boolean;
  plans: Array<{
    id: string;
    price: number;
    salePrice: number | null;
    effectivePrice: number;
    onSale: boolean;
    discountPercent: number;
    currency: string;
    availableStock: number;
    availability: ProductDetail["availability"];
    inStock: boolean;
    indicativePrice: ProductDetail["indicativePriceFrom"];
    supplierStockUnconfirmed: boolean;
    supplierCheckoutEligible: boolean;
    supplierEmailRequired: boolean;
    sellerTerms?: ProductDetail["plans"][number]["sellerTerms"];
    equivalentOffer?: string;
  }>;
};

function mergeLivePrices(base: ProductDetail, patch: ProductPricesPatch): ProductDetail {
  const byId = new Map(patch.plans.map((plan) => [plan.id, plan]));
  return {
    ...base,
    availability: patch.availability,
    availableStock: patch.availableStock,
    inStock: patch.inStock,
    onlineCheckoutAvailable: patch.onlineCheckoutAvailable,
    priceFrom: patch.priceFrom,
    indicativePriceFrom: patch.indicativePriceFrom,
    supplierStockUnconfirmed: patch.supplierStockUnconfirmed,
    plans: base.plans.map((plan) => {
      const next = byId.get(plan.id);
      return next
        ? { ...plan, ...next }
        : {
            ...plan,
            inStock: false,
            availableStock: 0,
            availability: "OUT_OF_STOCK",
            supplierCheckoutEligible: false,
          };
    }),
  };
}

function stars(n: number): string {
  const r = Math.round(n);
  return "★★★★★☆☆☆☆☆".slice(5 - r, 10 - r);
}

function minPriceExpiry(product: ProductDetail) {
  return Math.min(
    ...[
      ...product.plans.map((p) => Date.parse(p.indicativePrice?.expiresAt ?? "")),
      ...product.related.map((r) => Date.parse(r.indicativePriceFrom?.expiresAt ?? "")),
    ].filter((value) => Number.isFinite(value)),
  );
}

const subscribeHash = (onChange: () => void) => {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
};

export function ProductDetailView({
  locale,
  product: initialProduct,
  requestedPlanId,
  payment,
  supportHref,
  dict,
}: {
  locale: Locale;
  product: ProductDetail;
  requestedPlanId?: string;
  payment: CheckoutMethods | null;
  supportHref: string;
  dict: Dictionary;
}) {
  const [liveProduct, setLiveProduct] = useState<{
    base: ProductDetail;
    value: ProductDetail;
  } | null>(null);
  const product = liveProduct?.base === initialProduct ? liveProduct.value : initialProduct;
  const { slug } = product;
  const { user, token, loading: authLoading, sessionError } = useAuth();
  const router = useRouter();
  const t = dict.product;

  const [selectedPlan, setSelectedPlan] = useState<string | null | undefined>(undefined);
  const [activeImage, setActiveImage] = useState(0);
  const [selectedTab, setTab] = useState<"description" | "specs" | "reviews" | null>(null);
  const hashReviews = useSyncExternalStore(
    subscribeHash,
    () => typeof window !== "undefined" && window.location.hash === "#reviews",
    () => false,
  );
  const tab = selectedTab ?? (hashReviews ? "reviews" : "description");
  const [buying, setBuying] = useState(false);
  const [qty, setQty] = useState(1);
  const [addedToCart, setAddedToCart] = useState(false);
  const [buyError, setBuyError] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState<string | null>(null);

  // Review form
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewMsg, setReviewMsg] = useState<string | null>(null);

  const [reviewsList, setReviewsList] = useState<
    Array<ProductDetail["reviews"][number] & { isPendingLocal?: boolean }>
  >(product.reviews);

  const primaryImage = productImageUrl(product);
  const images = [
    ...(primaryImage ? [primaryImage] : []),
    ...product.galleryImageIds.map((id) => assetUrl(`/product-images/${id}`)),
  ];
  const showingCover = Boolean(primaryImage) && activeImage === 0;
  const requested = product.plans.find((p) => p.id === requestedPlanId);
  const requestedPlan = requested && dedupePlans(plansByAvailability(product.plans), requestedPlanId)
    .find((p) => purchaseKey(p) === purchaseKey(requested));
  const stocked = dedupePlans(plansByAvailability(product.plans), requestedPlanId).filter(
    isStockedPlan,
  );
  const defaultPlan =
    requestedPlanId === undefined
      ? (stocked[0] ?? product.plans.find((p) => p.inStock) ?? product.plans[0])
      : requestedPlan;
  const activePlanId = selectedPlan === undefined ? (defaultPlan?.id ?? null) : selectedPlan;
  const plan = product.plans.find((p) => p.id === activePlanId) ?? null;
  const canBuy = !!plan && canBuyPlan(plan, payment);
  const supplierStock = plan?.source === "SUPPLIER" && availabilityOf(plan) === "SUPPLIER_STOCK";
  const supplierCart =
    supplierStock && !plan.supplierInquiryOnly && plan.supplierCheckoutEligible !== false;
  const supplierInquiry =
    plan?.source === "SUPPLIER" &&
    (plan.supplierInquiryOnly || (supplierStock && plan.supplierCheckoutEligible === false));
  const inviteEmailRequired = supplierCart && Boolean(plan?.supplierEmailRequired);
  const inviteEmailValue = inviteEmail ?? user?.email ?? "";
  const plusPlans =
    slug === "chatgpt"
      ? product.plans.filter(
          (option) =>
            option.variant?.plan?.toLowerCase().includes("plus") || /\bplus\b/i.test(option.label),
        )
      : [];
  const waitingChatgptPlus =
    plusPlans.length > 0 && plusPlans.every((option) => availabilityOf(option) === "OUT_OF_STOCK")
      ? plusPlans[0]
      : undefined;
  const waitingGeminiPlus =
    slug === "gemini"
      ? product.plans.find(
          (option) =>
            option.variant?.plan === "Gemini Plus" &&
            !option.supplierInquiryOnly &&
            availabilityOf(option) === "OUT_OF_STOCK",
        )
      : undefined;
  const localeFa = locale === "fa";
  const maxQty =
    plan && !plan.quoteRequired && plan.source !== "SUPPLIER"
      ? Math.min(10, Math.max(1, plan.availableStock))
      : 1;
  const selectedQty = Math.min(Math.max(1, qty), maxQty);
  const trustSummary = plan
    ? planTrustSummary(plan, locale, { cardToCard: Boolean(payment?.cardToCard) })
    : null;
  const purchaseSummary = plan
    ? {
        label: planDisplayLabel(plan.label, localeFa),
        price: plan.quoteRequired ? (
          <IndicativePriceLabel
            price={supplierStock ? plan.indicativePrice : null}
            locale={locale}
          />
        ) : (
          <strong>
            <bdi>{formatPrice(plan.effectivePrice, plan.currency, locale)}</bdi>
          </strong>
        ),
      }
    : undefined;
  const unavailable = plan
    ? availabilityOf(plan) === "OUT_OF_STOCK"
    : product.availability === "OUT_OF_STOCK" || product.plans.length === 0;
  const inStockAlternative = unavailable
    ? (product.related.find(
        (item) => item.onlineCheckoutAvailable && item.slug.startsWith(`${slug}-`),
      ) ??
      product.related.find((item) => item.onlineCheckoutAvailable) ??
      null)
    : null;
  const numbers = new Intl.NumberFormat(localeFa ? "fa-IR" : "en-US", { maximumFractionDigits: 1 });
  const staleSelection = requestedPlanId !== undefined && !requestedPlan && !plan;
  const returnPath = `/${locale}/products/${encodeURIComponent(slug)}${plan ? `?plan=${encodeURIComponent(plan.id)}` : ""}`;
  const loginPath = `/${locale}/login?next=${encodeURIComponent(returnPath)}`;
  const viewedSlug = useRef<string | null>(null);

  const earliestExpiry = minPriceExpiry(product);
  const refreshSupplierStock = initialProduct.plans.some((option) => option.source === "SUPPLIER");

  useEffect(() => {
    if (!refreshSupplierStock && !Number.isFinite(earliestExpiry)) return;
    let active = true;
    let running = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scheduleRefresh = (immediately = false) => {
      if (timer) clearTimeout(timer);
      if (!active || running || document.visibilityState !== "visible") return;
      const untilExpiry = Math.max(3000, earliestExpiry - Date.now() - 5000);
      const delay = refreshSupplierStock ? Math.min(30000, untilExpiry) : untilExpiry;
      timer = setTimeout(
        async () => {
          if (!active || document.visibilityState !== "visible") return;
          running = true;
          try {
            const fresh = await api.get<ProductPricesPatch>(
              `/products/${encodeURIComponent(slug)}/prices`,
            );
            if (!active || !fresh?.plans) return;
            const merged = mergeLivePrices(initialProduct, fresh);
            setLiveProduct({ base: initialProduct, value: merged });
          } catch {
            // Retry while the page is visible.
          } finally {
            running = false;
            scheduleRefresh();
          }
        },
        immediately ? 0 : delay,
      );
    };
    const onVisibilityChange = () => scheduleRefresh(true);
    scheduleRefresh();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [slug, earliestExpiry, initialProduct, refreshSupplierStock]);

  useEffect(() => {
    if (viewedSlug.current === slug) return;
    viewedSlug.current = slug;
    trackStorefrontStep("product_viewed");
  }, [slug]);

  useEffect(() => {
    if (user && token) consumePlanReturn(locale, slug, requestedPlan?.id ?? null);
  }, [user, token, locale, slug, requestedPlan?.id]);

  function selectPlan(id: string | null) {
    setSelectedPlan(id);
    setQty(1);
    setBuyError(null);
    setAddedToCart(false);
    if (id) trackStorefrontStep("plan_selected");
  }

  async function addToCart() {
    if (!plan || (!canBuy && !supplierCart) || buying || authLoading) return;
    let customerEmail: string | undefined;
    if (inviteEmailRequired) {
      const trimmed = inviteEmailValue.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
        setBuyError(
          localeFa
            ? "ایمیل معتبر برای دریافت دعوت‌نامه وارد کن."
            : "Enter a valid email address for your invite.",
        );
        // The mobile buy bar can be far from the field; bring it into view.
        const field = document.getElementById("invite-email");
        field?.scrollIntoView({ block: "center", behavior: "smooth" });
        field?.focus({ preventScroll: true });
        return;
      }
      customerEmail = trimmed;
    }
    setBuying(true);
    setAddedToCart(false);
    setBuyError(null);
    try {
      if (sessionError) {
        setBuyError(
          localeFa
            ? "وضعیت ورود مشخص نیست. صفحه را تازه کن."
            : "Reload to check your sign-in status.",
        );
        return;
      }
      if (!user) {
        if (addGuestCartItem(plan.id, customerEmail) === "full") {
          setBuyError(
            localeFa
              ? "سبد مهمان پر است و تا ۱۰ قلم جا دارد."
              : "Your guest cart already has ten items.",
          );
          return;
        }
      } else {
        if (!token) return;
        await api.post(
          "/cart/items",
          {
            planId: plan.id,
            ...(plan.source !== "SUPPLIER" ? { quantity: selectedQty } : {}),
            ...(customerEmail ? { customerEmail } : {}),
          },
          token,
        );
        notifyCartChanged();
      }
      setAddedToCart(true);
      trackStorefrontStep("add_to_cart");
      const valueIrr = plan.quoteRequired
        ? plan.indicativePrice?.amount
        : plan.effectivePrice * selectedQty * (plan.currency === "IRT" ? 10 : 1);
      trackGaAddToCart(product.slug, valueIrr);
    } catch (error) {
      if (error instanceof ApiError && error.code === "INSUFFICIENT_STOCK") {
        setBuyError(
          localeFa
            ? "موجودی این پلن برای تعداد انتخاب‌شده کافی نیست."
            : "Not enough stock available for the selected quantity.",
        );
      } else if (error instanceof ApiError && error.code === "SUPPLIER_SINGLE_UNIT") {
        setBuyError(
          localeFa
            ? "در هر ردیف فقط یک عدد از این پلن قابل خرید است."
            : "This plan is limited to one unit per line.",
        );
      } else {
        setBuyError(apiErrorMessage(error, locale, dict.common.somethingWrong));
      }
    } finally {
      setBuying(false);
    }
  }

  async function submitReview() {
    if (!user || !token) {
      router.push(loginPath);
      return;
    }
    setReviewBusy(true);
    setReviewMsg(null);
    try {
      await api.post(`/products/${product.id}/reviews`, { rating, comment }, token);

      const newReview = {
        id: `pending-${Date.now()}`,
        rating,
        comment: comment.trim() || null,
        userName: user.name,
        createdAt: new Date().toISOString(),
        isPendingLocal: true,
      };
      setReviewsList((prev) => [newReview, ...prev.filter((r) => !r.isPendingLocal)]);

      setComment("");
      setReviewMsg(t.reviewThanks);
    } catch (e) {
      setReviewMsg(apiErrorMessage(e, locale, dict.common.somethingWrong));
    } finally {
      setReviewBusy(false);
    }
  }

  const planPicker = (
    <VariantSelector
      key={slug + JSON.stringify(product.plans.map((p) => [p.id, p.variant, p.durationDays]))}
      plans={product.plans}
      value={activePlanId}
      onChange={selectPlan}
      locale={locale}
    />
  );

  const specsTable =
    product.specs.length === 0 ? (
      <p className="text-muted">{t.noSpecs}</p>
    ) : (
      <dl className={layout.specs}>
        {product.specs.map((s, i) => (
          <div key={i}>
            <dt>{s.label}</dt>
            <dd>
              <bdi>{s.value}</bdi>
            </dd>
          </div>
        ))}
      </dl>
    );

  const brandTheme = brandThemeFor({ slug: product.slug, type: product.type });
  const stageBrandStyle = {
    "--brand-from": brandTheme.from,
    "--brand-mid": brandTheme.mid,
    "--brand-to": brandTheme.to,
    "--brand-glow": brandTheme.glow,
  } as CSSProperties;

  return (
    <Container className={styles.detail} style={stageBrandStyle}>
      {/* Dark product stage: glowing logo, plan picker and buy box, then the payment promises. */}
      <div className={cn("dark", layout.stage)}>
        {/* Breadcrumb */}
        <nav
          aria-label={locale === "fa" ? "مسیر صفحه" : "Breadcrumb"}
          className={cn("flex flex-wrap items-center text-muted", styles.detailBreadcrumb)}
        >
          <Link href={`/${locale}`} className="hover:text-foreground">
            {dict.nav.home}
          </Link>
          <span aria-hidden="true">/</span>
          <Link
            href={`/${locale}/products?category=${product.category.slug}`}
            className="hover:text-foreground"
          >
            {localizeCategoryName(product.category.slug, product.category.name, locale)}
          </Link>
          <span aria-hidden="true">/</span>
          <span className="text-foreground" aria-current="page">
            <bdi>{product.name}</bdi>
          </span>
        </nav>

        <div className={layout.overview}>
          {/* Info */}
          <div className={cn(layout.intro, styles.detailInfo)}>
            <div className={layout.head}>
              <div className={layout.halo}>
                <div
                  className={layout.tile}
                  data-kind={images.length ? "image" : "mark"}
                  data-cover={showingCover ? "true" : undefined}
                >
                  {images.length ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={images[activeImage] ?? images[0]}
                      fetchPriority="high"
                      alt={product.name}
                    />
                  ) : (
                    <span aria-hidden="true">{monogram(product.name)}</span>
                  )}
                  <span className={layout.foil} aria-hidden="true" />
                </div>
                {plan?.variant && (
                  <span className={layout.haloBadge} data-pos="top">
                    {supplierInquiry ? (localeFa ? "استعلام از پشتیبانی" : "Contact support") : plan.variant.delivery === "AUTOMATIC"
                      ? localeFa
                        ? "تحویل خودکار"
                        : "Automatic delivery"
                      : localeFa
                        ? "تحویل دستی"
                        : "Manual delivery"}
                  </span>
                )}
                {plan && availabilityOf(plan) === "LOCAL_STOCK" && plan.availableStock <= 5 && (
                  <span className={layout.haloBadge} data-pos="bottom">
                    {numbers.format(plan.availableStock)} {t.left}
                  </span>
                )}
              </div>
              <div className={layout.headText}>
                <div className={layout.chips}>
                  <Badge tone="muted">{product.category.name}</Badge>
                  {product.isFeatured && <Badge tone="primary">{t.featured}</Badge>}
                  {plan?.onSale && (
                    <Badge tone="sale">
                      {new Intl.NumberFormat(localeFa ? "fa-IR" : "en-US", {
                        style: "percent",
                      }).format(plan.discountPercent / 100)}{" "}
                      {t.off}
                    </Badge>
                  )}
                </div>
                <h1 className={layout.title}>
                  <bdi>{product.name}</bdi>
                </h1>
                {product.rating.count > 0 && (
                  <p className={layout.rating}>
                    <span aria-hidden="true">{stars(product.rating.average)}</span>{" "}
                    <span>
                      {numbers.format(product.rating.average)} ·{" "}
                      {numbers.format(product.rating.count)} {t.reviewsCount}
                    </span>
                  </p>
                )}
              </div>
            </div>

            {product.shortDescription && <p className={layout.lead}>{product.shortDescription}</p>}

            {images.length > 1 && (
              <div className={layout.thumbs}>
                {images.map((src, i) => (
                  <button
                    key={i}
                    type="button"
                    aria-label={`${product.name} — ${numbers.format(i + 1)}`}
                    aria-pressed={activeImage === i}
                    data-cover={primaryImage && i === 0 ? "true" : undefined}
                    onClick={() => setActiveImage(i)}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={src} alt="" width={88} height={88} loading="lazy" decoding="async" />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Purchase summary */}
          <aside className={layout.purchase} aria-labelledby="purchase-title">
            <Card className={cn(layout.purchaseCard, styles.planCard)}>
              <div className={layout.purchaseHead}>
                <span>{localeFa ? "پلن انتخاب‌شده" : "Selected plan"}</span>
                {product.plans.length > 1 && <a className="underline underline-offset-4" href="#plan-choose-title">{localeFa ? "تغییر پلن" : "Change plan"}</a>}
                {plan && canBuy && (
                  <span className={layout.ready}>
                    {localeFa ? "آمادهٔ خرید" : "Ready to purchase"}
                  </span>
                )}
              </div>
              <h2 id="purchase-title" className={layout.purchaseTitle}>
                {plan ? (
                  <bdi>{planDisplayLabel(plan.label, localeFa)}</bdi>
                ) : localeFa ? (
                  "هنوز پلنی انتخاب نشده"
                ) : (
                  "No plan selected yet"
                )}
              </h2>
              {plan && (
                <div className={layout.purchaseBadges} aria-live="polite">
                  <Badge tone={availabilityOf(plan) === "LOCAL_STOCK" ? "success" : "muted"}>
                    {supplierInquiry
                      ? localeFa
                        ? "هماهنگی با پشتیبانی"
                        : "Order through support"
                      : availabilityLabel(plan, locale)}
                  </Badge>
                  {plan.sellerTerms && (
                    <span className="text-sm leading-6 wrap-anywhere">
                      {plan.sellerTerms.duration?.[locale] ?? (localeFa ? "مدت اشتراک نامشخص" : "Duration unspecified")}
                      {" · "}{plan.sellerTerms.warranty[locale]}
                    </span>
                  )}
                  {plan.onSale && !plan.quoteRequired && (
                    <span className={layout.oldPrice}>
                      {formatPrice(plan.price, plan.currency, locale)}
                    </span>
                  )}
                </div>
              )}
              {/* Price */}
              {(supplierStock || plan?.supplierStockUnconfirmed) && (
                <div className="mt-2" aria-live="polite">
                  <IndicativePriceLabel
                    price={supplierStock ? plan.indicativePrice : null}
                    locale={locale}
                  />
                </div>
              )}
              {plan && !plan.quoteRequired && (
                <p className={cn(layout.price, styles.detailPrice)}>
                  <bdi>{formatPrice(plan.effectivePrice, plan.currency, locale)}</bdi>
                </p>
              )}

              {trustSummary && (
                <dl
                  className={layout.trustSummary}
                  aria-label={
                    localeFa ? "خلاصهٔ ضمانت و تحویل پلن" : "Plan warranty and delivery summary"
                  }
                >
                  <div className={layout.trustSummaryRow}>
                    <ClockIcon />
                    <dt>{localeFa ? "دسترسی و مدت" : "Access & term"}</dt>
                    <dd>{trustSummary.access}</dd>
                  </div>
                  <div className={layout.trustSummaryRow}>
                    <BoltIcon />
                    <dt>{localeFa ? "روش تحویل" : "Delivery"}</dt>
                    <dd>
                      {supplierInquiry
                        ? localeFa
                          ? "هماهنگی از طریق پشتیبانی تلگرام"
                          : "Arranged via Telegram support"
                        : trustSummary.delivery}
                    </dd>
                  </div>
                  <div className={layout.trustSummaryRow}>
                    <ShieldIcon />
                    <dt>{localeFa ? "ضمانت" : "Warranty"}</dt>
                    <dd>
                      <span>{trustSummary.warranty}</span>
                      {" · "}
                      <Link href={`/${locale}/p/return-policy`}>
                        {localeFa ? "شرایط ضمانت" : "Warranty terms"}
                      </Link>
                    </dd>
                  </div>
                  <div className={layout.trustSummaryRow}>
                    <ChatIcon />
                    <dt>{localeFa ? "پشتیبانی" : "Support"}</dt>
                    <dd>
                      <Link href={`/${locale}/p/contact`}>
                        {localeFa ? "راه‌های تماس و پیگیری سفارش" : "Contact & order support"}
                      </Link>
                      {supportHref && (
                        <>
                          {" · "}
                          <a href={supportHref} target="_blank" rel="noopener noreferrer">
                            {localeFa ? "تلگرام پیش از خرید" : "Pre-sale Telegram"}
                          </a>
                        </>
                      )}
                    </dd>
                  </div>
                </dl>
              )}
              {isApiProduct(product.slug, product.name) && (
                <div className="mt-3 rounded-xl border border-border bg-surface/60 p-3 text-sm">
                  <Link
                    href={`/${locale}/p/api-guide`}
                    className="font-medium text-primary hover:underline"
                  >
                    {localeFa
                      ? "راهنمای عملی فعال‌سازی و اتصال API (کد ردیم، Base URL و نمونه کد) ←"
                      : "Practical API activation & setup guide (redeem code, Base URL, examples) →"}
                  </Link>
                </div>
              )}

              {plan &&
                !supplierInquiry &&
                availabilityOf(plan) === "OUT_OF_STOCK" &&
                user?.role !== "ADMIN" && (
                  <StockAlertButton
                    key={`alert:${plan.id}:${token ?? ""}`}
                    planId={plan.id}
                    locale={locale}
                    loginPath={loginPath}
                    token={user?.role === "USER" ? token : null}
                    purchaseSummary={purchaseSummary}
                  />
                )}
              {inStockAlternative && (
                <div className="mt-3 rounded-xl border border-border bg-surface/60 p-3 text-sm">
                  <Link
                    href={`/${locale}/products/${encodeURIComponent(inStockAlternative.slug)}`}
                    className="font-medium text-primary hover:underline"
                  >
                    {localeFa
                      ? `در حال حاضر قابل خرید آنلاین: ${inStockAlternative.name} ←`
                      : `Available for online purchase now: ${inStockAlternative.name} →`}
                  </Link>
                </div>
              )}
              {plan?.quoteRequired &&
                !plan.supplierInquiryOnly &&
                availabilityOf(plan) === "ON_REQUEST" && (
                  <SupplierQuotePanel
                    key={`quote:${plan.id}:${JSON.stringify(plan.variant)}:${token ?? "anonymous"}`}
                    plan={plan}
                    token={token}
                    locale={locale}
                    loginPath={loginPath}
                  />
                )}
              {plan && availabilityOf(plan) === "LOCAL_STOCK" && plan.availableStock <= 5 && (
                <p className={layout.stockNote}>
                  {plan.availableStock.toLocaleString(locale)} {t.left}
                </p>
              )}
              {(canBuy || supplierCart) && (
                <div className={layout.buy}>
                  {inviteEmailRequired && (
                    <div className="mt-4 grid gap-1.5">
                      <label htmlFor="invite-email" className="text-sm font-medium text-foreground">
                        {localeFa ? "ایمیل دریافت دعوت‌نامه" : "Invite email"}
                      </label>
                      <Input
                        id="invite-email"
                        type="email"
                        dir="ltr"
                        autoComplete="email"
                        placeholder="name@example.com"
                        value={inviteEmailValue}
                        onChange={(e) => {
                          setInviteEmail(e.target.value);
                          if (buyError) setBuyError(null);
                        }}
                        disabled={buying}
                        maxLength={254}
                      />
                      <p className="text-xs leading-6 text-muted">
                        {localeFa
                          ? "بعد از تأیید پرداخت، دعوت‌نامه فعال‌سازی مستقیم به همین ایمیل فرستاده می‌شه."
                          : "After payment approval, the activation invite is sent automatically to this email."}
                      </p>
                    </div>
                  )}
                  {user && maxQty > 1 && (
                    <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-border bg-surface/60 px-3 py-2">
                      <span className="text-sm font-medium text-foreground">
                        {localeFa ? "تعداد" : "Quantity"}
                      </span>
                      <div
                        className="inline-flex items-center gap-1 rounded-lg border border-border bg-card p-1"
                        role="group"
                        aria-label={localeFa ? "تعداد سفارش" : "Order quantity"}
                      >
                        <button
                          type="button"
                          className="grid size-9 place-items-center rounded-md text-base font-bold text-foreground hover:bg-surface disabled:opacity-40"
                          disabled={buying || selectedQty <= 1}
                          aria-label={localeFa ? "کاهش تعداد" : "Decrease quantity"}
                          onClick={() => setQty((prev) => Math.max(1, Math.min(prev, maxQty) - 1))}
                        >
                          −
                        </button>
                        <span className="min-w-8 text-center text-sm font-bold text-foreground">
                          {selectedQty.toLocaleString(localeFa ? "fa-IR" : "en-US")}
                        </span>
                        <button
                          type="button"
                          className="grid size-9 place-items-center rounded-md text-base font-bold text-foreground hover:bg-surface disabled:opacity-40"
                          disabled={buying || selectedQty >= maxQty}
                          aria-label={localeFa ? "افزایش تعداد" : "Increase quantity"}
                          onClick={() =>
                            setQty((prev) => Math.min(maxQty, Math.max(1, prev) + 1))
                          }
                        >
                          +
                        </button>
                      </div>
                    </div>
                  )}
                  <ProductPurchaseAction
                    key={`buy:${plan?.id ?? ""}`}
                    locale={locale}
                    summary={purchaseSummary}
                    feedback={
                      buyError && (
                        <p role="alert" className="text-sm text-danger">
                          {buyError}
                        </p>
                      )
                    }
                  >
                    <Button
                      type="button"
                      size="lg"
                      disabled={buying || authLoading}
                      onClick={addToCart}
                    >
                      {buying ? <Spinner /> : null}
                      {localeFa ? "افزودن به سبد خرید" : "Add to cart"}
                    </Button>
                  </ProductPurchaseAction>
                  {addedToCart && (
                    <CartAddedNotice locale={locale} onContinue={() => setAddedToCart(false)} />
                  )}
                  {!authLoading && !user && (
                    <p className="text-xs leading-6 text-primary">
                      {localeFa
                        ? "۱۵٪ تخفیف اولین خرید پس از ثبت‌نام (اعمال خودکار در فاکتور)"
                        : "15% off your first purchase after sign-up (auto-applied on invoice)"}
                    </p>
                  )}
                  <p className={layout.purchaseNote}>
                    {plan.variant?.delivery === "MANUAL"
                      ? localeFa
                        ? "تحویل دستی حداکثر ۲ ساعت (۹ تا ۲۱) · بازگشت وجه در صورت عدم تحویل تا ۷۲ ساعت کاری پس از تأیید تیکت"
                        : "Manual delivery: up to 2h (09:00–21:00) · Refund if undelivered: within 72 business hours after ticket approval"
                      : payment && !payment.online
                        ? offlineDeliveryNote(payment, localeFa)
                        : localeFa
                          ? "بازگشت وجه در صورت عدم تحویل تا ۷۲ ساعت کاری پس از تأیید تیکت"
                          : "Refund if undelivered: within 72 business hours after ticket approval"}
                  </p>
                </div>
              )}
              {supplierCart && (
                <p className={layout.purchaseNote}>
                  {localeFa
                    ? "قیمت تا پایان مهلت فاکتور برایت ثابت است."
                    : "Your price stays locked until the invoice expires."}
                </p>
              )}
              {supplierInquiry && (
                <div className={layout.buy}>
                  <Link
                    href={supportHref || `/${locale}/p/contact`}
                    target={supportHref ? "_blank" : undefined}
                    rel={supportHref ? "noopener noreferrer" : undefined}
                    className="oosta-button inline-flex min-h-11 w-full items-center justify-center px-4"
                    data-button-variant="primary"
                  >
                    {localeFa
                      ? supportHref
                        ? "هماهنگی سفارش در تلگرام"
                        : "هماهنگی سفارش با پشتیبانی"
                      : supportHref
                        ? "Arrange your order on Telegram"
                        : "Arrange your order with support"}
                  </Link>
                  <p className={layout.purchaseNote}>
                    {localeFa
                      ? "قبل از پرداخت، موجودی و شرایط فعال‌سازی رو با پشتیبانی چک کن."
                      : "Confirm availability, price, and activation requirements with support before payment."}
                  </p>
                </div>
              )}

              {plan && !plan.quoteRequired && availabilityOf(plan) === "LOCAL_STOCK" && !canBuy && (
                <p role="status" className={layout.purchaseNote}>
                  {localeFa
                    ? "خرید این پلن فعلاً فعال نیست."
                    : "Checkout is currently unavailable for this plan."}
                </p>
              )}
            </Card>
          </aside>

          {/* Plan picker */}
          <section className={layout.choose} aria-labelledby="plan-choose-title">
            <h2 id="plan-choose-title" className="scroll-mt-24">{t.perPlan}</h2>
            {staleSelection && (
              <p role="alert" className="mt-3 text-sm text-danger">
                {localeFa
                  ? "پلن قبلی دیگر در دسترس نیست. یک پلن را دوباره انتخاب کن."
                  : "Your previous plan is unavailable. Please choose a plan again."}
              </p>
            )}
            {waitingChatgptPlus && waitingChatgptPlus.id !== activePlanId && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface/60 p-3 text-sm">
                <span>
                  {localeFa
                    ? "پلن ChatGPT Plus موقتاً ناموجود است."
                    : "ChatGPT Plus is temporarily out of stock."}
                </span>
                <button
                  type="button"
                  onClick={() => selectPlan(waitingChatgptPlus.id)}
                  className="font-semibold text-primary underline underline-offset-4"
                >
                  {localeFa ? "خبرم کن (انتخاب Plus)" : "Notify me (select Plus)"}
                </button>
              </div>
            )}
            {product.plans.length > 0 && planPicker}
            {waitingGeminiPlus && waitingGeminiPlus.id !== activePlanId && (
              <Link
                href={`/${locale}/products/${slug}?plan=${encodeURIComponent(waitingGeminiPlus.id)}`}
                className="text-sm font-semibold text-primary underline underline-offset-4"
                onClick={() => setSelectedPlan(undefined)}
              >
                {localeFa ? "اعلان موجودی Gemini Plus" : "Gemini Plus stock alert"}
              </Link>
            )}
            {plan && (plan.activationTerms || plan.variant) && (
              <details key={`terms:${plan.id}`} className={layout.termsBox}>
                <summary className="oosta-disclosure min-h-12 p-4 text-sm font-medium">
                  {plan.activationTerms
                    ? locale === "fa"
                      ? "شرایط و ضوابط فعال‌سازی این پلن"
                      : "Activation rules and plan terms"
                    : locale === "fa"
                      ? "شرایط اشتراک انتخاب‌شده"
                      : "Selected subscription terms"}
                </summary>
                <div className="space-y-3 border-t border-border p-4 text-sm leading-7">
                  {plan.activationTerms ? (
                    <Markdown
                      text={plan.activationTerms.replace(
                        "پیش‌نیاز اختصاصی دیگری برای این گزینه از متن عرضه قابل تأیید نبود. اگر شرط خاصی برای حساب، منطقه یا دستگاه داری، قبل از خرید از پشتیبانی بپرس.",
                        "اگر دربارهٔ شرایط حساب، منطقه یا دستگاه سؤال دارید، پیش از خرید از پشتیبانی بپرسید.",
                      )}
                    />
                  ) : (
                    <p className="text-muted">
                      {locale === "fa"
                        ? "اگر برای فعال‌سازی به کمک نیاز دارید، شمارهٔ سفارش و شرح مشکل را در تیکت بنویسید. رمز عبور یا کد تأیید را ارسال نکنید."
                        : "For support, include the order number and error description in a ticket. Keep passwords and verification codes out of tickets."}
                    </p>
                  )}
                  <button
                    type="button"
                    className="min-h-11 text-primary underline underline-offset-4"
                    onClick={() => {
                      setTab("description");
                      requestAnimationFrame(() => {
                        document
                          .getElementById("product-tab-description")
                          ?.focus({ preventScroll: true });
                        document
                          .getElementById("product-panel")
                          ?.scrollIntoView({ block: "start" });
                      });
                    }}
                  >
                    {locale === "fa"
                      ? "توضیحات کامل محصول"
                      : "Read the full product description and terms"}
                  </button>
                </div>
              </details>
            )}
          </section>

          <div className={cn(layout.support, styles.supportNote)}>
            <span>
              <InfoIcon />
              {unavailable
                ? localeFa
                  ? "این گزینه فعلاً ناموجود است."
                  : "This option is currently unavailable."
                : localeFa
                  ? "قبل از خرید نوع دسترسی و شرایط پلن رو یه نگاه بنداز."
                  : "Review access type and plan terms before buying."}
            </span>
            <a href={supportHref} target="_blank" rel="noopener noreferrer">
              {unavailable
                ? localeFa
                  ? "پیگیری موجودی در تلگرام"
                  : "Ask about availability on Telegram"
                : localeFa
                  ? "سؤال قبل از خرید تو تلگرام"
                  : "Ask before buying on Telegram"}{" "}
              ↗
            </a>
          </div>
        </div>

        <div className={layout.stageExtras}>
          <ul
            className={layout.perks}
            aria-label={localeFa ? "پرداخت، تحویل و ضمانت" : "Payment, delivery and warranty"}
          >
            {trustItems(locale, payment).map((item) => (
              <li key={item.icon}>
                <span className={layout.perkIcon} aria-hidden="true">
                  <TrustIcon kind={item.icon} />
                </span>
                <span>
                  <strong>{item.title}</strong>
                  <small>{item.body}</small>
                </span>
              </li>
            ))}
          </ul>
          <section className={layout.steps} aria-labelledby="buy-steps-title">
            <h2 id="buy-steps-title">
              {localeFa ? "مراحل خرید" : "From payment to sign-in"}
            </h2>
            <ol>
              <li>{localeFa ? "انتخاب پلن" : "Choose a plan"}</li>
              <li>
                {payment?.digipay
                  ? localeFa
                    ? "پرداخت امن یا قسطی"
                    : "Pay securely or in instalments"
                  : localeFa
                    ? "پرداخت امن"
                    : "Pay securely"}
              </li>
              <li>{localeFa ? "تحویل تو پنل کاربری" : "Delivered to your account"}</li>
            </ol>
          </section>
        </div>
      </div>

      {/* Tabs */}
      <div id="reviews" className={cn(styles.detailTabs, layout.detailsSurface)}>
        <div role="tablist" aria-label={product.name} className={layout.tablist}>
          {(
            [
              ["description", t.tabDescription],
              ["specs", t.tabSpecs],
              [
                "reviews",
                product.rating.count > 0
                  ? `${t.tabReviews} (${numbers.format(product.rating.count)})`
                  : localeFa
                    ? "ثبت نظر"
                    : "Write a review",
              ],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              role="tab"
              id={`product-tab-${key}`}
              aria-controls="product-panel"
              aria-selected={tab === key}
              tabIndex={tab === key ? 0 : -1}
              onKeyDown={(event) => {
                if (event.altKey || event.ctrlKey || event.metaKey) return;
                const keys = ["description", "specs", "reviews"] as const;
                const index = keys.indexOf(key);
                let next = index;
                if (event.key === "Home") next = 0;
                else if (event.key === "End") next = keys.length - 1;
                else if (event.key === "ArrowRight")
                  next = (index + (locale === "fa" ? -1 : 1) + keys.length) % keys.length;
                else if (event.key === "ArrowLeft")
                  next = (index + (locale === "fa" ? 1 : -1) + keys.length) % keys.length;
                else return;
                event.preventDefault();
                setTab(keys[next]);
                document.getElementById(`product-tab-${keys[next]}`)?.focus();
              }}
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          ))}
        </div>

        <div
          role="tabpanel"
          id="product-panel"
          aria-labelledby={`product-tab-${tab}`}
          className={layout.panel}
        >
          {tab === "description" && (
            <div className={cn(layout.descGrid, product.specs.length > 0 && layout.withSpecs)}>
              <Markdown
                text={product.description}
                headingOffset={0}
                className={cn("text-muted [&_p]:leading-8", layout.desc)}
              />
              {product.specs.length > 0 && (
                <aside className={layout.specsCard} aria-labelledby="specs-aside-title">
                  <h2 id="specs-aside-title">
                    <span className={layout.specsDot} aria-hidden="true" />
                    <span>{t.tabSpecs}</span>
                  </h2>
                  {specsTable}
                </aside>
              )}
            </div>
          )}

          {tab === "specs" && <div className={layout.specsOnly}>{specsTable}</div>}

          {tab === "reviews" && (
            <div className={layout.reviewsGrid}>
              <div className={layout.reviewList}>
                {reviewsList.length === 0 ? (
                  <p className="text-muted">{t.noReviews}</p>
                ) : (
                  reviewsList.map((r) => (
                    <article key={r.id} className={layout.review}>
                      <div className={layout.reviewHead}>
                        <span className={layout.avatar} aria-hidden="true">
                          {Array.from(r.userName.trim())[0] ?? "?"}
                        </span>
                        <span className={layout.reviewWho}>
                          <strong>
                            <bdi>{r.userName}</bdi>
                          </strong>
                          {r.isPendingLocal && (
                            <span className={layout.pending}>{dict.admin.reviews.pending}</span>
                          )}
                          <small>{formatDate(r.createdAt, locale)}</small>
                        </span>
                        <span
                          className={layout.reviewStars}
                          role="img"
                          aria-label={`${numbers.format(r.rating)} / ${numbers.format(5)}`}
                        >
                          {stars(r.rating)}
                        </span>
                      </div>
                      {r.comment && <p>{r.comment}</p>}
                    </article>
                  ))
                )}
              </div>

              {/* Write a review */}
              <Card className={layout.reviewForm}>
                <h3>{t.writeReview}</h3>
                {!user ? (
                  <Link
                    href={loginPath}
                    className="mt-2 inline-block text-sm text-primary hover:underline"
                  >
                    {t.loginToReview}
                  </Link>
                ) : (
                  <div className="mt-3 space-y-3">
                    <div className={layout.ratePick}>
                      <span id="review-rating-label">{t.yourRating}</span>
                      <div role="group" aria-labelledby="review-rating-label">
                        {[1, 2, 3, 4, 5].map((n) => (
                          <button
                            key={n}
                            aria-label={`${n} / 5`}
                            aria-pressed={n === rating}
                            type="button"
                            onClick={() => setRating(n)}
                            data-on={n <= rating}
                          >
                            ★
                          </button>
                        ))}
                      </div>
                    </div>
                    <textarea
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      rows={3}
                      aria-label={t.yourComment}
                      placeholder={t.yourComment}
                      className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-primary"
                    />
                    {reviewMsg && <p className="text-sm text-muted">{reviewMsg}</p>}
                    <Button onClick={submitReview} disabled={reviewBusy}>
                      {reviewBusy ? <Spinner /> : t.submitReview}
                    </Button>
                  </div>
                )}
              </Card>
            </div>
          )}
        </div>
      </div>

      {/* Related products */}
      {product.related.length > 0 && (
        <section className={layout.related} aria-labelledby="related-title">
          <div className={layout.relatedHead}>
            <div>
              <span className={layout.relatedEyebrow}>
                {localeFa ? "پیشنهادهای مشابه" : "Similar tools"}
              </span>
              <h2 id="related-title">{t.related}</h2>
            </div>
            <Link prefetch={false} href={`/${locale}/products`} className={layout.relatedAllLink}>
              <span>{localeFa ? "مشاهدهٔ همهٔ محصولات" : "All products"}</span>
              <span aria-hidden="true">{localeFa ? "←" : "→"}</span>
            </Link>
          </div>
          <div className={layout.relatedGrid}>
            {product.related.map((rp) => {
              const rpTheme = brandThemeFor({ slug: rp.slug, type: rp.type });
              const rpBrandStyle = {
                "--brand-from": rpTheme.from,
                "--brand-mid": rpTheme.mid,
                "--brand-to": rpTheme.to,
                "--brand-glow": rpTheme.glow,
              } as CSSProperties;
              const rpImage = productImageUrl(rp);
              const rpAvailability = availabilityOf(rp);
              const rpHref = {
                pathname: `/${locale}/products/${rp.slug}`,
                query: rp.pricePlanId ? { plan: rp.pricePlanId } : undefined,
              };

              return (
                <TiltCard key={rp.id} className={layout.relatedCardWrap}>
                  <Link prefetch={false} href={rpHref} className={layout.relatedLink}>
                    <div className={layout.relatedBanner} style={rpBrandStyle}>
                      <span className={layout.relatedStock} data-stock={rpAvailability}>
                        {availabilityLabel(rp, locale)}
                      </span>
                      <span
                        className={layout.relatedOrb}
                        data-image={rpImage ? "true" : "false"}
                        style={{ "--brand-glow": rpTheme.glow } as CSSProperties}
                      >
                        {rpImage ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={rpImage} alt="" width={78} height={78} loading="lazy" />
                        ) : (
                          <span className={layout.relatedMonogram} aria-hidden="true">
                            {monogram(rp.name)}
                          </span>
                        )}
                      </span>
                    </div>

                    <div className={layout.relatedBody}>
                      <h3 className={layout.relatedTitle}>
                        <bdi>{rp.name}</bdi>
                      </h3>
                      <span className={layout.relatedCat}>
                        {localizeCategoryName(rp.category.slug, rp.category.name, locale)}
                      </span>
                      <div className={layout.relatedFoot}>
                        <span className={layout.relatedPrice}>
                          {rpAvailability === "SUPPLIER_STOCK" ? (
                            rp.indicativePriceFrom ? (
                              <bdi>
                                {localeFa ? "از " : "From "}
                                {formatPrice(
                                  rp.indicativePriceFrom.amount,
                                  rp.indicativePriceFrom.currency,
                                  locale,
                                )}
                              </bdi>
                            ) : localeFa ? (
                              "قیمت با استعلام"
                            ) : (
                              "Price on request"
                            )
                          ) : rpAvailability === "ON_REQUEST" ||
                            (rpAvailability === "OUT_OF_STOCK" && rp.supplierStockUnconfirmed) ? (
                            localeFa ? (
                              "قیمت با استعلام"
                            ) : (
                              "Price on request"
                            )
                          ) : rp.priceFrom !== null && rp.priceFrom > 0 ? (
                            <bdi>{formatPrice(rp.priceFrom, rp.currency, locale)}</bdi>
                          ) : localeFa ? (
                            "مشاهدهٔ پلن‌ها"
                          ) : (
                            "View plans"
                          )}
                        </span>
                        <span className={layout.relatedCta}>
                          {localeFa ? "مشاهده" : "Explore"}{" "}
                          <span aria-hidden="true">{localeFa ? "←" : "→"}</span>
                        </span>
                      </div>
                    </div>
                  </Link>
                </TiltCard>
              );
            })}
          </div>
        </section>
      )}
    </Container>
  );
}

const iconProps = {
  width: 18,
  height: 18,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

function ClockIcon() {
  return (
    <svg {...iconProps}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

function BoltIcon() {
  return (
    <svg {...iconProps}>
      <path d="M13 3 5 14h6l-1 7 8-11h-6l1-7Z" />
    </svg>
  );
}

function ShieldIcon() {
  return (
    <svg {...iconProps}>
      <path d="M12 3 5 6v6c0 4 3 7 7 9 4-2 7-5 7-9V6l-7-3Z" />
    </svg>
  );
}

function ChatIcon() {
  return (
    <svg {...iconProps}>
      <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z" />
    </svg>
  );
}

function InfoIcon() {
  return (
    <svg {...iconProps}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </svg>
  );
}

// Delivery note while the online gateway is unavailable: only methods that are switched
// on are mentioned (card-to-card can be turned off from the admin panel).
function offlineDeliveryNote(payment: CheckoutMethods, fa: boolean): string {
  const methods = [
    payment.digipay ? (fa ? "درگاه اقساطی دیجی‌پی آنی" : "instant via DigiPay") : null,
    payment.cardToCard
      ? fa
        ? "کارت‌به‌کارت در ساعات ۹ تا ۲۱ حدود ۳۰ دقیقه"
        : "~30 min for card transfer during 09:00–21:00"
      : null,
  ].filter(Boolean);
  const via = methods.length ? ` (${methods.join(" · ")})` : "";
  return fa
    ? `تحویل خودکار پس از تأیید پرداخت${via} · بازگشت وجه در صورت عدم تحویل: حداکثر ۷۲ ساعت کاری پس از تأیید تیکت`
    : `Automatic delivery after payment approval${via} · Refund if undelivered: within 72 business hours after ticket approval`;
}
