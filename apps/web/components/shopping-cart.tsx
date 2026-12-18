"use client";

import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api, ApiError, productImageUrl } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/use-api";
import { cartChangedEvent, isGuestCartChange, notifyCartChanged } from "@/lib/cart-events";
import { cartReviewRecovery, isInvoiceExpired } from "@/lib/cart-review";
import { useGuestCart } from "@/lib/guest-cart";
import { trackStorefrontStep } from "@/lib/storefront-metrics";
import { formatDate, formatPrice } from "@/lib/format";
import { apiErrorMessage } from "@/lib/api-error-message";
import { normalizeCellInput } from "@/lib/iran-phone";
import { CartTerms, type CartTermsData } from "./cart-terms";
import { purchasePlanLabel as planDisplayLabel } from "@/lib/product-variant";
import type { Locale } from "@/lib/i18n";
import type { CreateOrderResponse, PaymentMethod, WelcomeGift } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Container } from "@/components/ui/container";
import { Input } from "@/components/ui/input";
import { GuestCartItems } from "./guest-cart-items";
import {
  AlertIcon,
  CardIcon,
  CheckIcon,
  CartEmpty,
  CheckoutSteps,
  ClockIcon,
  LineTile,
  LockIcon,
  ReceiptIcon,
  TrashIcon,
} from "./checkout-ui";
import styles from "./checkout.module.css";
import { cn } from "@/lib/cn";

type Notice = "UNAVAILABLE" | "PRICE_UNAVAILABLE" | "PRICE_INCREASE" | null;
type Line = {
  id: string;
  planId?: string;
  quantity?: number;
  maxQuantity?: number;
  productId?: string;
  product: string;
  slug: string;
  image?: string | null;
  hasImage?: boolean;
  variant?: CartTermsData["variant"];
  sellerTerms?: CartTermsData["sellerTerms"];
  durationDays?: number | null;
  label: string;
  notice: Notice;
  currency: string;
  amount: string | null;
  savedAmount: string;
  expiresAt: string;
  supplier: boolean;
  emailRequired?: boolean;
  customerEmail?: string | null;
};
type CartSummary = {
  currency: string;
  subtotal: string;
  discount: string;
  total: string;
  discountSource: "account" | "welcome" | null;
  resellerDiscountPercent: number;
};
type Invoice = {
  codeApplied?: boolean;
  id: string;
  currency: string;
  items: {
    id: string;
    product: string;
    variant?: CartTermsData["variant"];
    sellerTerms?: CartTermsData["sellerTerms"];
    durationDays?: number | null;
    label: string;
    quantity?: number;
    unitAmount?: string;
    amount: string;
    discountShare?: string;
    netAmount?: string;
    supplier?: boolean;
    customerEmail?: string | null;
    notice: Notice;
  }[];
  subtotal: string;
  discount: string;
  total: string;
  resellerDiscountPercent?: number;
  walletBalanceIrr?: number;
  snapppay?: { title: string; description: string };
  quoteId?: string;
  quoteIds?: Record<string, string>;
  revision?: string;
  expiresAt: string;
  methods: {
    online: boolean;
    digipay?: boolean;
    paystar?: boolean;
    snapppay?: boolean;
    cardToCard: boolean;
    wallet?: boolean;
  };
};
function alertText(notice: Notice, fa: boolean) {
  if (notice === "UNAVAILABLE")
    return fa
      ? "این گزینه دیگر موجود نیست یا مشخصاتش تغییر کرده است."
      : "This option sold out or its terms changed.";
  if (notice === "PRICE_UNAVAILABLE")
    return fa
      ? "قیمت فعلی قابل استعلام نیست. کمی بعد دوباره بررسی کن."
      : "The current price is unavailable. Check again shortly.";
  if (notice === "PRICE_INCREASE")
    return fa
      ? "قیمت این گزینه دست‌کم ۱۰۰ هزار تومان افزایش یافته است."
      : "The price increased by at least 100,000 toman.";
  return null;
}
function failure(error: unknown, fa: boolean) {
  if (error instanceof ApiError && error.code === "WELCOME_GIFT_USED")
    return fa
      ? "این هدیه برای اولین خرید است و اولین پرداختت قبلاً ثبت شده."
      : "This gift was only available for your first purchase.";
  if (error instanceof ApiError && error.code === "WELCOME_GIFT_PENDING")
    return fa
      ? "یک سفارش باز داری. وضعیت پرداختش را در داشبورد بررسی کن."
      : "You have an open order. Check its payment status in your dashboard.";
  if (error instanceof ApiError && error.code === "INVALID_DISCOUNT_CODE")
    return fa ? "کد تخفیف معتبر نیست." : "The discount code is invalid.";
  if (
    error instanceof ApiError &&
    ["CART_CHANGED", "SUPPLIER_QUOTE_EXPIRED"].includes(error.code ?? "")
  )
    return fa
      ? "قیمت یا موجودی عوض شده است. فاکتور تازه بگیر."
      : "Price or availability changed. Request a new invoice.";
  if (error instanceof ApiError && error.code === "BLU_STOCK_ORDER_OPEN")
    return fa
      ? "یک صورتحساب در انتظار پرداخت داری. آن را در داشبورد بررسی کن."
      : "An invoice is awaiting payment. Check your dashboard.";
  if (error instanceof ApiError && error.code === "NOT_FOUND")
    return fa
      ? "این کالا دیگر در سبد نیست یا مهلتش تمام شده است."
      : "This item is no longer in your cart or has expired.";
  if (error instanceof ApiError && error.code === "INVALID_CELL_NUMBER")
    return fa
      ? "برای پرداخت اقساطی یک شماره موبایل معتبر با 09 وارد کن."
      : "Enter a valid Iranian mobile number (09xxxxxxxxx) for installment payment.";
  if (error instanceof ApiError && error.code === "SNAPPPAY_NOT_ELIGIBLE")
    return fa
      ? "پرداخت اقساطی اسنپ‌پی برای مبلغ این فاکتور در دسترس نیست. فاکتور تازه بگیر یا روش دیگری را انتخاب کن."
      : "Snapp! Pay is not available for this invoice amount. Refresh the invoice or choose another method.";
  if (error instanceof ApiError && error.code === "OUT_OF_STOCK")
    return fa
      ? "موجودی یکی از کالاها تغییر کرده است. به سبد برگرد و گزینه‌های موجود را بررسی کن."
      : "An item is no longer available. Go back to your cart and review the available options.";
  if (error instanceof ApiError && error.code === "PRICING_UNAVAILABLE")
    return fa
      ? "استعلام نرخ لحظه‌ای موقتاً در دسترس نیست. چند لحظهٔ دیگر دوباره تلاش کن."
      : "Live pricing is temporarily unavailable. Please try again shortly.";
  if (error instanceof ApiError && error.code === "METHOD_UNAVAILABLE")
    return fa
      ? "در حال حاضر روش پرداخت فعالی برای این سفارش در دسترس نیست."
      : "No active payment method is currently available for this order.";
  if (error instanceof ApiError && error.code === "INSUFFICIENT_WALLET")
    return fa
      ? "موجودی کیف پول برای پرداخت این فاکتور کافی نیست."
      : "Insufficient wallet balance for this invoice.";
  if (error instanceof ApiError && error.code === "INSUFFICIENT_STOCK")
    return fa
      ? "موجودی کالا برای تعداد انتخاب‌شده کافی نیست."
      : "Not enough stock available for this quantity.";
  if (error instanceof ApiError && error.code === "CART_FULL")
    return fa
      ? "مجموع تعداد اقلام سبد خرید حداکثر ۱۰ عدد می‌تواند باشد."
      : "Your cart supports up to ten total units.";
  if (
    error instanceof ApiError &&
    ["SUPPLIER_PURCHASE_UNSUPPORTED", "SUPPLIER_WALLET_UNAVAILABLE", "NO_CURRENT_OFFER"].includes(
      error.code ?? "",
    )
  )
    return fa
      ? "صدور فاکتور برای این گزینه فعلاً امکان‌پذیر نیست. پلن یا محصول دیگری را انتخاب کن."
      : "This option is temporarily unavailable for invoicing. Try another plan.";
  if (error instanceof ApiError && error.code === "SUPPLIER_INQUIRY_ONLY")
    return fa
      ? "این محصول فقط به‌صورت هماهنگی در تلگرام قابل سفارش است."
      : "This plan requires ordering via Telegram support.";
  if (error instanceof ApiError && error.code === "QUOTE_LIMIT")
    return fa
      ? "تعداد فاکتورهای باز به سقف رسیده است. یکی از فاکتورهای قبلی را پرداخت کن یا چند دقیقه صبر کن."
      : "Open quote limit reached. Complete an existing invoice or wait a few minutes.";
  if (error instanceof ApiError && error.code === "INVITE_EMAIL_REQUIRED")
    return fa
      ? "برای این محصول دعوت‌نامه‌ای وارد کردن ایمیل اکانت الزامی است."
      : "Account email is required for this invitation plan.";
  // Shared codes (network, rate limit, validation, payment state) keep their specific text.
  return apiErrorMessage(
    error,
    fa ? "fa" : "en",
    fa
      ? "عملیات انجام نشد. وضعیت سفارش را بررسی کن و دوباره تلاش کن."
      : "The request failed. Check your orders before retrying.",
  );
}
const DISCOUNT_CODE = /^[A-Z0-9_-]{1,48}$/;
export function ShoppingCart({ locale }: { locale: Locale }) {
  const fa = locale === "fa";
  const {
    token: authToken,
    user,
    loading: authLoading,
    sessionError,
    retrySession,
    guestCartTransfer,
    retryGuestCartTransfer,
  } = useAuth();
  const customer = user?.role === "USER";
  const token = customer ? authToken : null;
  const guestCart = useGuestCart();
  const { data, error, loading, refetch } = useApi<{ lines: Line[]; summary?: CartSummary | null }>(
    token ? "/cart" : null,
    token ?? undefined,
  );
  const guestPlanIds =
    !authLoading && !user && guestCart.length > 0
      ? new URLSearchParams({ planIds: guestCart.map((item) => item.planId).join(",") }).toString()
      : null;
  const { data: guestPreview } = useApi<{
    items: {
      currency: string;
      amount: number | null;
      indicativePrice: { amount: number; currency: string; expiresAt: string } | null;
    }[];
  }>(guestPlanIds ? "/cart/guest-preview?" + guestPlanIds : null);
  const { data: guestPayment } = useApi<{
    online?: boolean;
    digipay?: boolean;
    cardToCard?: boolean;
  }>(!authLoading && !user && guestCart.length > 0 ? "/payments/config" : null);
  const guestMethods = [
    guestPayment?.online ? (fa ? "درگاه بانکی آنلاین" : "Online bank gateway") : null,
    guestPayment?.digipay ? (fa ? "پرداخت اقساطی دیجی‌پی" : "DigiPay installment") : null,
    guestPayment?.cardToCard ? (fa ? "کارت‌به‌کارت" : "Card transfer") : null,
  ].filter((label): label is string => Boolean(label));
  // Only Rial/Toman prices can be summed; any other currency hides the estimate instead of
  // adding foreign amounts as if they were Rial.
  const guestSubtotal = (guestPreview?.items ?? []).reduce<number | null>((sum, item) => {
    if (sum === null) return null;
    const val = item.amount ?? item.indicativePrice?.amount ?? null;
    if (val === null) return sum;
    const cur =
      item.amount !== null ? item.currency : (item.indicativePrice?.currency ?? item.currency);
    if (cur === "IRT") return sum + val * 10;
    if (cur === "IRR") return sum + val;
    return null;
  }, 0);
  const [removing, setRemoving] = useState<string>();
  const [updatingQty, setUpdatingQty] = useState<string>();
  const [message, setMessage] = useState("");
  const cartViewed = useRef(false);
  useEffect(() => {
    if (cartViewed.current || (data?.lines.length ?? 0) + guestCart.length === 0) return;
    cartViewed.current = true;
    trackStorefrontStep("cart_viewed");
  }, [data?.lines.length, guestCart.length]);
  useEffect(() => {
    if (!token) return;
    const refresh = () => {
      if (document.visibilityState === "visible") refetch();
    };
    const timer = setInterval(refresh, 60000);
    const refreshCart = (event: Event) => {
      if (!isGuestCartChange(event)) refetch();
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener(cartChangedEvent, refreshCart);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener(cartChangedEvent, refreshCart);
    };
  }, [token, refetch]);
  async function remove(id: string) {
    setRemoving(id);
    setMessage("");
    try {
      await api.del("/cart/items/" + id, token ?? undefined);
      notifyCartChanged();
    } catch (error) {
      setMessage(failure(error, fa));
    } finally {
      setRemoving(undefined);
    }
  }
  async function updateLineQuantity(line: Line, nextQty: number) {
    if (!token || !line.planId || nextQty < 1) return;
    setUpdatingQty(line.id);
    setMessage("");
    try {
      await api.post(
        "/cart/items",
        { planId: line.planId, quantity: nextQty, setQuantity: true },
        token,
      );
      notifyCartChanged();
    } catch (error) {
      setMessage(failure(error, fa));
    } finally {
      setUpdatingQty(undefined);
    }
  }
  const lines = data?.lines ?? [];
  const summary = data?.summary;
  const itemCount = lines.reduce((sum, line) => sum + (line.quantity ?? 1), 0) + guestCart.length;
  const digits = new Intl.NumberFormat(fa ? "fa-IR" : "en-US");
  const supplierLines = lines.filter((line) => line.supplier);
  const purchasableLines = lines.filter((line) => line.amount !== null);
  const hasSupplier = purchasableLines.some((line) => line.supplier);
  const currencies = new Set(purchasableLines.map((line) => line.currency));
  const summaryCurrency =
    hasSupplier || currencies.size > 1 ? "IRR" : (purchasableLines[0]?.currency ?? "IRR");
  const reviewLinks = purchasableLines.length
    ? [
        {
          currency: summaryCurrency,
          count: purchasableLines.reduce((sum, line) => sum + (line.quantity ?? 1), 0),
          subtotal: purchasableLines.reduce((sum, line) => {
            const amount = Number(line.amount) * (line.quantity ?? 1);
            return (
              sum + (summaryCurrency === "IRR" && line.currency === "IRT" ? amount * 10 : amount)
            );
          }, 0),
          href:
            purchasableLines.length > 1
              ? {
                  pathname: `/${locale}/cart/review/${purchasableLines[0].id}`,
                  query: {
                    with: purchasableLines
                      .slice(1)
                      .map((line) => line.id)
                      .join(","),
                  },
                }
              : { pathname: `/${locale}/cart/review/${purchasableLines[0].id}` },
        },
      ]
    : [];
  const signedInEmpty = Boolean(token && data && lines.length === 0 && guestCart.length === 0);
  const guestEmpty = !authLoading && !sessionError && !user && guestCart.length === 0;
  const secureNote = (
    <p className={styles.secure}>
      <LockIcon size={14} />
      {fa
        ? "قیمت تا پایان مهلت فاکتور برایت ثابت است"
        : "Your price stays locked until the invoice expires"}
    </p>
  );
  return (
    <Container className={styles.page}>
      <CheckoutSteps locale={locale} current={1} />
      <header className={styles.head}>
        <div className={styles.headTitle}>
          <h1>{fa ? "سبد خرید" : "Shopping cart"}</h1>
          {itemCount > 0 && (
            <span className={styles.count}>
              {digits.format(itemCount)} {fa ? "قلم" : itemCount === 1 ? "item" : "items"}
            </span>
          )}
        </div>
        <Link href={`/${locale}/products`} className={styles.textLink}>
          {fa ? "← ادامهٔ انتخاب محصولات" : "Continue shopping →"}
        </Link>
      </header>
      <p className="mb-5 max-w-3xl text-sm leading-7 text-muted">
        {fa
          ? "سبدت تا ۲۴ ساعت ذخیره می‌شه. در بازبینی فاکتور کد تخفیفت رو وارد کن. قیمت تا پایان مهلت فاکتور ثابته."
          : "Items stay in your cart for 24 hours, and your final price locks during the invoice review step. Discount codes can also be applied there."}
      </p>
      <div className={styles.notices}>
        {authLoading && <p role="status">{fa ? "در حال بررسی ورود…" : "Checking your session…"}</p>}
        {!authLoading && sessionError && (
          <div role="alert" className={styles.notice} data-tone="danger">
            <p>{fa ? "وضعیت ورود مشخص نشد." : "Your sign-in status could not be checked."}</p>
            <Button type="button" variant="outline" onClick={retrySession}>
              {fa ? "تلاش دوباره" : "Retry"}
            </Button>
          </div>
        )}
        {user?.role === "ADMIN" && (
          <p className={styles.notice}>
            {fa ? "برای خرید وارد حساب مشتری شو." : "Sign in with a customer account to shop."}
          </p>
        )}
        {token && guestCart.length > 0 && guestCartTransfer?.status === "moving" && (
          <p role="status" className={styles.notice}>
            {fa ? "در حال انتقال سبد مهمان…" : "Moving your guest cart…"}
          </p>
        )}
        {token && guestCartTransfer && guestCartTransfer.unavailable > 0 && (
          <p role="status" className={styles.notice}>
            {fa
              ? "پلن‌هایی که دیگر موجود نبودند از سبد مهمان حذف شدند."
              : "Items that were no longer available were removed from the guest cart."}
          </p>
        )}
        {token && guestCart.length > 0 && guestCartTransfer?.status !== "moving" && (
          <div role="status" className={styles.notice}>
            <p>
              {guestCartTransfer?.status === "full"
                ? fa
                  ? "سبد حساب پر است. اقلام باقی‌مانده در این مرورگر ذخیره‌اند. یک قلم از سبد حساب حذف کن و دوباره انتقال بده."
                  : "Your cart is full. The remaining items are saved in this browser. Remove an account cart item and retry."
                : guestCartTransfer?.status === "error"
                  ? fa
                    ? "انتقال بعضی اقلام کامل نشد. می‌توانی دوباره تلاش کنی."
                    : "Some items could not be moved. Try the transfer again."
                  : fa
                    ? "می‌توانی اقلام ذخیره‌شده در این مرورگر را به سبد حساب منتقل کنی."
                    : "You can move the items saved in this browser to your account cart."}
            </p>
            <Button type="button" variant="outline" onClick={retryGuestCartTransfer}>
              {fa ? "تلاش دوباره برای انتقال" : "Retry transfer"}
            </Button>
          </div>
        )}
        {error && (
          <div role="alert" className={styles.notice} data-tone="danger">
            <p>{failure(error, fa)}</p>
            <Button variant="outline" onClick={refetch}>
              {fa ? "تلاش دوباره" : "Retry"}
            </Button>
          </div>
        )}
        {message && (
          <p role="alert" className={styles.notice} data-tone="danger">
            {message}
          </p>
        )}
        {loading && !data && (
          <p role="status">{fa ? "در حال خواندن سبد…" : "Loading your cart…"}</p>
        )}
      </div>

      {/* Holds the cart's space while the session and cart load, so the footer does not jump. */}
      {(authLoading || (loading && !data)) && (
        <div className={styles.pendingLayout} aria-hidden="true" data-cart-pending />
      )}

      {(signedInEmpty || guestEmpty) && <CartEmpty locale={locale} />}

      {!authLoading && !sessionError && !user && guestCart.length > 0 && (
        <div className={styles.layout}>
          <section className={styles.card} aria-labelledby="cart-items-title">
            <div className={styles.cardHead}>
              <h2 id="cart-items-title">{fa ? "اقلام سبد" : "Cart items"}</h2>
              <span>{fa ? "قیمت" : "Price"}</span>
            </div>
            <GuestCartItems locale={locale} signedIn={false} />
          </section>
          <aside className={cn(styles.card, styles.summary, styles.aside)}>
            <h2>{fa ? "خلاصهٔ سفارش" : "Order summary"}</h2>
            <dl className={styles.rows}>
              <div>
                <dt>{fa ? "تعداد اقلام" : "Items"}</dt>
                <dd>{digits.format(guestCart.length)}</dd>
              </div>
              {guestSubtotal !== null && guestSubtotal > 0 && (
                <div className={styles.subtotal}>
                  <dt>{fa ? "جمع تقریبی" : "Estimated total"}</dt>
                  <dd>{renderLtrPrice(formatPrice(guestSubtotal, "IRR", locale))}</dd>
                </div>
              )}
              {guestMethods.length > 0 && (
                <div>
                  <dt>{fa ? "روش‌های پرداخت" : "Payment methods"}</dt>
                  <dd>{guestMethods.join(" · ")}</dd>
                </div>
              )}
            </dl>
            <p className="mt-4 text-sm leading-7 text-muted">
              {fa
                ? "برای دیدن فاکتور و پرداخت حساب بساز یا وارد شو؛ اقلام این مرورگر به سبد حسابت منتقل می‌شوند."
                : "Sign up or sign in to see your invoice and pay. Items saved in this browser move to your account cart."}
            </p>
            <p className="mt-2 text-xs leading-6 font-medium text-primary">
              {fa
                ? "۱۵٪ تخفیف اولین خرید — پس از ورود به‌صورت خودکار روی اولین فاکتور اعمال می‌شود."
                : "15% off your first order — applied automatically on your first invoice after sign-in."}
            </p>
            <div className={styles.cta}>
              <Link
                className="oosta-button inline-flex min-h-12 items-center px-5"
                href={{ pathname: `/${locale}/signup`, query: { next: `/${locale}/cart` } }}
              >
                {fa ? "ادامهٔ خرید" : "Continue to checkout"}
              </Link>
              <Link className={styles.textLink} href={{pathname: "/" + locale + "/login",query:{next:"/"+locale+"/cart"}}}>
                {fa ? "حساب داری؟ وارد شو و خرید را ادامه بده" : "Already registered? Sign in to continue"}
              </Link>
            </div>
            {secureNote}
          </aside>
        </div>
      )}

      {token && (lines.length > 0 || guestCart.length > 0) && (
        <div className={styles.layout}>
          <div className="grid min-w-0 gap-5">
            {lines.length > 0 && (
              <section className={styles.card} aria-labelledby="cart-items-title">
                <div className={styles.cardHead}>
                  <h2 id="cart-items-title">{fa ? "اقلام سبد" : "Cart items"}</h2>
                  <span>{fa ? "قیمت" : "Price"}</span>
                </div>
                <ul className={styles.lines}>
                  {lines.map((line) => {
                    const qty = line.quantity ?? 1;
                    const maxQty = Math.max(qty, line.maxQuantity ?? 10);
                    return (
                    <li key={line.id} className={styles.line}>
                      <LineTile
                        name={line.product}
                        imageUrl={
                          line.productId
                            ? productImageUrl({
                                id: line.productId,
                                image: line.image ?? null,
                                hasImage: line.hasImage,
                              })
                            : null
                        }
                      />
                      <div className={styles.lineInfo}>
                        <Link href={`/${locale}/products/${line.slug}?plan=${encodeURIComponent(line.planId ?? "")}`}>
                          <bdi>{line.product}</bdi>
                        </Link>
                        <p>
                          <bdi>{planDisplayLabel(line.label, fa)}</bdi>
                          {qty > 1 && (
                            <span className="ms-2 font-semibold text-primary">
                              × {digits.format(qty)}
                            </span>
                          )}
                        </p>
                        <CartTerms plan={line} fa={fa} />
                        {line.customerEmail && (
                          <p className="mt-1 text-xs text-muted">
                            {fa ? "ایمیل دعوت‌نامه: " : "Invite email: "}
                            <bdi dir="ltr">{line.customerEmail}</bdi>
                          </p>
                        )}
                        {line.notice && (
                          <p role="status" className={styles.lineAlert}>
                            <AlertIcon size={14} />
                            {alertText(line.notice, fa)}
                          </p>
                        )}
                      </div>
                      <div className={styles.lineEnd}>
                        {line.amount !== null && (
                          <div className="grid justify-items-end gap-0.5">
                            <span className={styles.linePrice}>
                              {formatPrice(Number(line.amount) * qty, line.currency, locale)}
                            </span>
                            {qty > 1 && (
                              <span className="text-xs text-muted">
                                {digits.format(qty)} × {formatPrice(Number(line.amount), line.currency, locale)}
                              </span>
                            )}
                          </div>
                        )}
                        <button
                          type="button"
                          className={styles.iconButton}
                          disabled={!!removing || updatingQty === line.id}
                          aria-label={fa ? `حذف ${line.product} از سبد` : `Remove ${line.product}`}
                          onClick={() => void remove(line.id)}
                        >
                          <TrashIcon />
                        </button>
                      </div>
                      <div className={styles.lineActions}>
                        <span>
                          {fa ? "مهلت سبد" : "Cart expires"} ·{" "}
                          <time dateTime={line.expiresAt}>
                            {formatDate(line.expiresAt, locale)} {locale === "fa" ? "(وقت دستگاه)" : "(local time)"}
                          </time>
                        </span>
                        {!line.supplier && line.planId && (
                          <div
                            className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface/60 p-0.5"
                            role="group"
                            aria-label={fa ? `تعداد ${line.product}` : `Quantity for ${line.product}`}
                          >
                            <button
                              type="button"
                              className="grid size-8 place-items-center rounded-md text-sm font-bold text-foreground hover:bg-card disabled:opacity-40"
                              disabled={Boolean(updatingQty) || Boolean(removing) || qty <= 1}
                              aria-label={fa ? `کاهش تعداد ${line.product}` : `Decrease ${line.product} quantity`}
                              onClick={() => void updateLineQuantity(line, qty - 1)}
                            >
                              −
                            </button>
                            <span className="min-w-6 text-center text-xs font-bold text-foreground">
                              {digits.format(qty)}
                            </span>
                            <button
                              type="button"
                              className="grid size-8 place-items-center rounded-md text-sm font-bold text-foreground hover:bg-card disabled:opacity-40"
                              disabled={Boolean(updatingQty) || Boolean(removing) || qty >= maxQty}
                              aria-label={fa ? `افزایش تعداد ${line.product}` : `Increase ${line.product} quantity`}
                              onClick={() => void updateLineQuantity(line, qty + 1)}
                            >
                              +
                            </button>
                          </div>
                        )}
                        {line.amount !== null && purchasableLines.length > 1 && (
                          <Link
                            className={styles.textLink}
                            href={`/${locale}/cart/review/${line.id}`}
                          >
                            {fa ? "پرداخت فقط همین قلم" : "Pay for this item only"}
                          </Link>
                        )}
                        {line.notice === "UNAVAILABLE" && (
                          <Link
                            className={styles.textLink}
                            href={`/${locale}/products/${line.slug}?plan=${encodeURIComponent(line.planId ?? "")}`}
                          >
                            {fa ? "انتخاب پلن دیگر" : "Choose another plan"}
                          </Link>
                        )}
                      </div>
                    </li>
                    );
                  })}
                </ul>
              </section>
            )}
            {guestCartTransfer?.status !== "moving" && guestCart.length > 0 && (
              <section className={styles.card}>
                <GuestCartItems locale={locale} signedIn />
              </section>
            )}
          </div>
          <aside className={cn(styles.card, styles.summary, styles.aside)}>
            <h2>{fa ? "خلاصهٔ سفارش" : "Order summary"}</h2>
            <dl className={styles.rows}>
              <div>
                <dt>{fa ? "تعداد اقلام" : "Items"}</dt>
                <dd>{digits.format(lines.length)}</dd>
              </div>
              {reviewLinks.map((group) => (
                <div className={styles.subtotal} key={group.currency}>
                  <dt>{fa ? "جمع اقلام قابل خرید" : "Purchasable subtotal"}</dt>
                  <dd>{formatPrice(group.subtotal, group.currency, locale)}</dd>
                </div>
              ))}
              {summary && Number(summary.discount) > 0 && (
                <>
                  <div data-tone="good">
                    <dt>
                      {summary.discountSource === "welcome"
                        ? fa ? "هدیهٔ خرید اول" : "First order discount"
                        : fa
                          ? "تخفیف حساب شما (" + digits.format(summary.resellerDiscountPercent) + "٪ از قیمت اصلی)"
                          : "Account discount (" + summary.resellerDiscountPercent + "% of base price)"}
                    </dt>
                    <dd>{renderLtrPrice(formatPrice(Number(summary.discount), summary.currency, locale))}</dd>
                  </div>
                  <div className={styles.total}>
                    <dt>{fa ? "مبلغ تقریبی پرداخت" : "Estimated total"}</dt>
                    <dd>{renderLtrPrice(formatPrice(Number(summary.total), summary.currency, locale))}</dd>
                  </div>
                </>
              )}
              {supplierLines.length > 0 && (
                <div>
                  <dt>{fa ? "سفارش‌های آنلاین" : "Online items"}</dt>
                  <dd>
                    {digits.format(supplierLines.length)}{" "}
                    {fa ? "قلم در همین فاکتور" : "items in this invoice"}
                  </dd>
                </div>
              )}
            </dl>
            <p className="mt-4 text-sm leading-7 text-muted">
              {fa
                ? "کد تخفیف و روش پرداخت در مرحلهٔ بازبینی فاکتور انتخاب می‌شود."
                : "Add a discount code and choose a payment method on the invoice."}
            </p>
            {reviewLinks.length > 0 && (
              <div className={styles.cta}>
                {reviewLinks.map((group) => (
                  <Link
                    key={group.currency}
                    href={group.href}
                    className="oosta-button inline-flex min-h-12 items-center px-5"
                  >
                    {group.count > 1
                      ? fa
                        ? `بازبینی فاکتور ${digits.format(group.count)} کالا`
                        : `Review invoice for ${group.count} items`
                      : fa
                        ? "بازبینی فاکتور"
                        : "Review invoice"}
                  </Link>
                ))}
              </div>
            )}
            {secureNote}
          </aside>
        </div>
      )}
    </Container>
  );
}

function renderLtrPrice(formatted: string) {
  const space = formatted.lastIndexOf(" ");
  if (space <= 0) return <bdi dir="ltr">{formatted}</bdi>;
  return (
    <>
      <bdi dir="ltr">{formatted.slice(0, space)}</bdi>
      {formatted.slice(space)}
    </>
  );
}

type CartReviewProps = {
  locale: Locale;
  id: string;
  extraIds: string[];
};

export function CartReview(props: CartReviewProps) {
  const { token } = useAuth();
  return token ? <CartReviewForm {...props} key={token} token={token} /> : null;
}

function CartReviewForm({ locale, id, extraIds, token }: CartReviewProps & { token: string }) {
  const fa = locale === "fa";
  const router = useRouter();
  const { user } = useAuth();
  const [invoice, setInvoice] = useState<Invoice>();
  const [entered, setEntered] = useState("");
  const [applied, setApplied] = useState("");
  const [codeSkipped, setCodeSkipped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [chosen, setChosen] = useState<PaymentMethod | null>(null);
  function selectMethod(next: PaymentMethod) {
    setChosen(next);
    trackStorefrontStep("payment_method_selected");
  }
  // null until the buyer edits the field, so clearing it does not refill the profile phone.
  const [cellNumber, setCellNumber] = useState<string | null>(null);
  const [expiredAt, setExpiredAt] = useState<string | null>(null);
  const running = useRef(false);
  const path = "/cart/items/" + encodeURIComponent(id);
  const expired = Boolean(invoice && expiredAt === invoice.expiresAt);
  const recovery = message ? cartReviewRecovery(errorCode, Boolean(invoice)) : null;
  const resolvedCell = (cellNumber ?? user?.phone ?? "").trim();
  const validCell = normalizeCellInput(resolvedCell);
  const cellInvalid = cellNumber !== null && resolvedCell !== "" && !validCell;
  const enteredCode = entered.trim().toUpperCase();
  const codeInvalid = enteredCode !== "" && !DISCOUNT_CODE.test(enteredCode);

  useEffect(() => {
    let current = true;
    (async () => {
      const inbox = await api
        .get<{ welcomeGift: WelcomeGift | null }>("/auth/inbox", token)
        .catch(() => null);
      const giftCode = inbox?.welcomeGift?.state === "AVAILABLE" ? inbox.welcomeGift.code : "";
      if (giftCode) {
        try {
          const data = await api.post<{ invoice: Invoice }>(
            path + "/review",
            { extraIds, code: giftCode },
            token,
          );
          if (current) {
            setInvoice(data.invoice);
            const accepted = data.invoice.codeApplied !== false;
            setApplied(accepted ? giftCode : "");
            setEntered(accepted ? giftCode : "");
            setCodeSkipped(false);
            setErrorCode(null);
            setExpiredAt(null);
          }
          return;
        } catch (error) {
          if (
            !(error instanceof ApiError) ||
            !["WELCOME_GIFT_USED", "WELCOME_GIFT_PENDING", "INVALID_DISCOUNT_CODE"].includes(
              error.code ?? "",
            )
          ) {
            throw error;
          }
        }
      }
      const data = await api.post<{ invoice: Invoice }>(path + "/review", { extraIds }, token);
      if (current) {
        setInvoice(data.invoice);
        setApplied("");
        setEntered("");
        setCodeSkipped(false);
        setErrorCode(null);
        setExpiredAt(null);
      }
    })().catch((error) => {
      if (current) {
        setErrorCode(error instanceof ApiError ? (error.code ?? null) : null);
        setMessage(failure(error, fa));
      }
    });
    return () => {
      current = false;
    };
  }, [path, token, fa, extraIds]);

  useEffect(() => {
    if (!invoice) return;
    const expiresAt = invoice.expiresAt;
    const delay = Math.max(0, Date.parse(expiresAt) - Date.now());
    const timer = setTimeout(
      () => setExpiredAt(expiresAt),
      Number.isFinite(delay) ? Math.min(delay, 2147483647) : 0,
    );
    return () => clearTimeout(timer);
  }, [invoice]);

  function handleError(error: unknown) {
    const code = error instanceof ApiError ? (error.code ?? null) : null;
    if (
      code &&
      ["CART_CHANGED", "SUPPLIER_QUOTE_EXPIRED", "OUT_OF_STOCK", "NOT_FOUND"].includes(code)
    )
      setInvoice(undefined);
    setErrorCode(code);
    setMessage(failure(error, fa));
  }

  async function refresh(value: string) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setMessage("");
    setErrorCode(null);
    try {
      const data = await api.post<{ invoice: Invoice }>(
        path + "/review",
        { extraIds, ...(value ? { code: value } : {}) },
        token,
      );
      setInvoice(data.invoice);
      setExpiredAt(null);
      const skipped = Boolean(value) && data.invoice.codeApplied === false;
      setCodeSkipped(skipped);
      setApplied(skipped ? "" : value);
      setEntered(value);
    } catch (error) {
      handleError(error);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  async function pay(method: PaymentMethod) {
    if (!invoice || running.current) return;
    if (isInvoiceExpired(invoice.expiresAt)) {
      setExpiredAt(invoice.expiresAt);
      setErrorCode("INVOICE_EXPIRED");
      setMessage(
        fa
          ? "مهلت این فاکتور تمام شد. برای ادامه، فاکتور تازه بگیر."
          : "This invoice expired. Request a fresh invoice to continue.",
      );
      return;
    }
    running.current = true;
    setBusy(true);
    setMessage("");
    setErrorCode(null);
    try {
      const result = await api.post<CreateOrderResponse>(
        path + "/pay",
        {
          method,
          subtotal: invoice.subtotal,
          total: invoice.total,
          quoteId: invoice.quoteId,
          ...(!invoice.quoteId && invoice.quoteIds ? { quoteIds: invoice.quoteIds } : {}),
          revision: invoice.revision,
          extraIds,
          ...(applied ? { code: applied } : {}),
          ...(method === "digipay" || method === "snapppay"
            ? { cellNumber: validCell ?? resolvedCell }
            : {}),
        },
        token,
      );
      notifyCartChanged();
      if (method === "card_to_card") {
        router.push(`/${locale}/checkout/card/${encodeURIComponent(result.order.id)}`);
      } else if (result.order.paymentStatus === "PAID") {
        router.push(`/${locale}/dashboard/orders/${encodeURIComponent(result.order.id)}`);
      } else {
        const url = new URL(result.payment?.redirectUrl ?? "");
        if (
          url.protocol !== "https:" &&
          !(process.env.NODE_ENV !== "production" && url.protocol === "http:")
        )
          throw new Error();
        window.location.assign(url.href);
      }
    } catch (error) {
      handleError(error);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  const price = (value: string) =>
    renderLtrPrice(formatPrice(Number(value), invoice?.currency ?? "IRR", locale));
  const methods: PaymentMethod[] = invoice
    ? [
        ...(invoice.methods.wallet ? (["wallet"] as const) : []),
        ...(invoice.methods.online ? (["online"] as const) : []),
        ...(invoice.methods.paystar ? (["paystar"] as const) : []),
        ...(invoice.methods.digipay ? (["digipay"] as const) : []),
        ...(invoice.methods.snapppay && invoice.snapppay ? (["snapppay"] as const) : []),
        ...(invoice.methods.cardToCard ? (["card_to_card"] as const) : []),
      ]
    : [];
  const method = chosen && methods.includes(chosen) ? chosen : methods[0];
  return (
    <Container className={styles.page}>
      <CheckoutSteps locale={locale} current={2} />
      <header className={styles.head}>
        <div className={styles.headTitle}>
          <h1>{fa ? "بازبینی فاکتور" : "Review invoice"}</h1>
        </div>
        {invoice && (
          <p className={styles.meta}>
            <ClockIcon size={16} />
            <span>
              {fa ? "اعتبار فاکتور تا" : "Invoice valid until"}{" "}
              <time dateTime={invoice.expiresAt}>{formatDate(invoice.expiresAt, locale)} {locale === "fa" ? "(وقت دستگاه)" : "(local time)"}</time>
            </span>
          </p>
        )}
      </header>
      {message && (
        <div role="alert" className={cn(styles.notice, "mb-5")} data-tone="danger">
          <p>{message}</p>
          {recovery === "refresh" && (
            <Button type="button" disabled={busy} onClick={() => void refresh(applied)}>
              {fa ? "دریافت فاکتور تازه" : "Get fresh invoice"}
            </Button>
          )}
          {recovery === "cart_or_products" && (
            <div className="flex flex-wrap items-center gap-3">
              <Link
                href={`/${locale}/cart`}
                className="oosta-button inline-flex min-h-11 items-center px-5"
              >
                {fa ? "بازگشت به سبد خرید" : "Back to cart"}
              </Link>
              <Link href={`/${locale}/products`} className={styles.textLink}>
                {fa ? "انتخاب پلن دیگر" : "Choose another plan"}
              </Link>
            </div>
          )}
          {recovery === "orders" && (
            <Link
              href={`/${locale}/dashboard#account-orders`}
              className="oosta-button inline-flex min-h-11 items-center px-5"
            >
              {fa ? "مشاهدهٔ سفارش‌ها" : "View orders"}
            </Link>
          )}
          {recovery === "retry" && (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void refresh(applied)}
            >
              {fa ? "بازبینی دوباره" : "Review again"}
            </Button>
          )}
        </div>
      )}
      {!invoice && !message && (
        <p role="status">{fa ? "در حال آماده‌سازی فاکتور…" : "Preparing invoice…"}</p>
      )}
      {!invoice && (
        <Link href={`/${locale}/cart`} className={styles.textLink}>
          {fa ? "بازگشت به سبد" : "Back to cart"}
        </Link>
      )}
      {invoice && (
        <div className={styles.layout}>
          <section className={styles.card} aria-labelledby="invoice-items-title">
            <div className={styles.cardHead}>
              <h2 id="invoice-items-title">{fa ? "اقلام فاکتور" : "Invoice items"}</h2>
              <span>
                {new Intl.NumberFormat(fa ? "fa-IR" : "en-US").format(invoice.items.length)}{" "}
                {fa ? "قلم" : invoice.items.length === 1 ? "item" : "items"}
              </span>
            </div>
            <ul className={styles.lines}>
              {invoice.items.map((item) => (
                <li key={item.id} className={styles.line}>
                  <LineTile name={item.product} />
                  <div className={styles.lineInfo}>
                    <h3>
                      <bdi>{item.product}</bdi>
                    </h3>
                    <p>
                      <bdi>{planDisplayLabel(item.label, fa)}</bdi>
                      {(item.quantity ?? 1) > 1 && (
                        <span className="ms-2 font-semibold text-primary">
                          × {new Intl.NumberFormat(fa ? "fa-IR" : "en-US").format(item.quantity ?? 1)}
                        </span>
                      )}
                    </p>
                    <CartTerms plan={item} fa={fa} />
                    {item.customerEmail && (
                      <p className="mt-1 text-xs text-muted">
                        {fa ? "ایمیل دعوت‌نامه: " : "Invite email: "}
                        <bdi dir="ltr">{item.customerEmail}</bdi>
                      </p>
                    )}
                    {item.notice && (
                      <p role="status" className={styles.lineAlert}>
                        <AlertIcon size={14} />
                        {alertText(item.notice, fa)}
                      </p>
                    )}
                  </div>
                  <div className={styles.lineEnd}>
                    <span className={styles.linePrice}>{price(item.amount)}</span>
                    {(item.quantity ?? 1) > 1 && item.unitAmount && (
                      <span className="text-xs text-muted">
                        {new Intl.NumberFormat(fa ? "fa-IR" : "en-US").format(item.quantity ?? 1)} ×{" "}
                        {price(item.unitAmount)}
                      </span>
                    )}
                    {item.discountShare && Number(item.discountShare) > 0 && (
                      <span className="text-xs text-muted">
                        {fa ? "سهم تخفیف: " : "Discount: "}
                        {price(item.discountShare)}
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            <div className={cn(styles.notice, "mt-5")} data-tone="warn">
              <AlertIcon />
              <p>
                <strong>
                  {fa ? "قیمت یا موجودی عوض شده است؟" : "Did the price or stock change?"}
                </strong>{" "}
                {fa
                  ? "قیمت تا پایان مهلت فاکتور برایت ثابت است؛ اگر مهلت تمام شود، «دریافت فاکتور تازه» را بزن و مبلغی از تو کسر نمی‌شود."
                  : "Your price stays locked until the invoice expires; if it expires, choose “Get fresh invoice”. Nothing is charged."}
              </p>
            </div>
          </section>

          <aside className={cn(styles.card, styles.summary, styles.aside)}>
            <form
              className={styles.discount}
              onSubmit={(e) => {
                e.preventDefault();
                if (codeInvalid) return;
                void refresh(enteredCode);
              }}
            >
              <label htmlFor="cart-discount">{fa ? "کد تخفیف" : "Discount code"}</label>
              <div className={styles.discountRow}>
                <Input
                  id="cart-discount"
                  value={entered}
                  onChange={(e) => { setEntered(e.target.value); setCodeSkipped(false); }}
                  disabled={busy}
                  maxLength={48}
                  dir="ltr"
                  aria-invalid={codeInvalid || undefined}
                />
                <Button
                  variant="outline"
                  type="submit"
                  disabled={busy || !enteredCode || codeInvalid}
                >
                  {fa ? "اعمال کد" : "Apply"}
                </Button>
              </div>
              {codeSkipped && (
                <p role="status" className="text-sm text-muted">
                  {fa
                    ? "این کد تخفیف بیشتری نمی‌دهد و مصرف نمی‌شود."
                    : "This code gives no extra savings and will not be used."}
                </p>
              )}
              {applied && (
                <p role="status" className={styles.applied}>
                  <CheckIcon size={14} />
                  <span>
                    {fa ? "کد اعمال شد." : "Code applied."} <bdi dir="ltr">{applied}</bdi>
                  </span>
                  <button type="button" disabled={busy} onClick={() => void refresh("")}>
                    {fa ? "حذف کد" : "Remove code"}
                  </button>
                </p>
              )}
              {!applied && !invoice.resellerDiscountPercent && (
                <Link href={`/${locale}/dashboard/inbox`} className={styles.textLink}>
                  {fa
                    ? "مشاهدهٔ کد هدیهٔ خرید اول در صندوق پیام"
                    : "Find your first-purchase gift code in your inbox"}
                </Link>
              )}
              {!applied && Number(invoice.discount) > 0 && (invoice.resellerDiscountPercent ?? 0) > 0 && (
                <p role="status" className={styles.applied}>
                  <CheckIcon size={14} />
                  <span>
                    {fa
                      ? `تخفیف حساب شما روی قیمت اصلی ${(invoice.resellerDiscountPercent ?? 0).toLocaleString("fa-IR")}٪`
                      : `Account discount on base price ${invoice.resellerDiscountPercent}%`}
                  </span>
                </p>
              )}
            </form>

            {methods.length > 0 ? (
              <fieldset className={styles.methods}>
                <legend>{fa ? "روش پرداخت را انتخاب کنید" : "Choose a payment method"}</legend>
                {invoice.methods.wallet && (
                  <label className={styles.method}>
                    <input
                      type="radio"
                      name="payment-method"
                      value="wallet"
                      checked={method === "wallet"}
                      onChange={() => selectMethod("wallet")}
                    />
                    <span className={styles.methodIcon} aria-hidden="true">
                      <CardIcon />
                    </span>
                    <span>
                      <strong>
                        {fa ? "پرداخت آنی از کیف پول" : "Pay with wallet balance"}
                        <span className={styles.fast}>{fa ? "بدون درگاه" : "Instant"}</span>
                      </strong>
                      <small>
                        {fa
                          ? `موجودی فعلی: ${formatPrice(invoice.walletBalanceIrr ?? 0, invoice.currency, locale)}`
                          : `Available balance: ${formatPrice(invoice.walletBalanceIrr ?? 0, invoice.currency, locale)}`}
                      </small>
                    </span>
                  </label>
                )}
                {invoice.methods.online && (
                  <label className={styles.method}>
                    <input
                      type="radio"
                      name="payment-method"
                      value="online"
                      checked={method === "online"}
                      onChange={() => selectMethod("online")}
                    />
                    <span className={styles.methodIcon} aria-hidden="true">
                      <CardIcon />
                    </span>
                    <span>
                      <strong>
                        {fa ? "پرداخت آنلاین" : "Pay online"}
                        <span className={styles.fast}>{fa ? "سریع‌تر" : "Faster"}</span>
                      </strong>
                      <small>
                        {fa
                          ? "درگاه بانکی؛ تحویل بلافاصله پس از تأیید"
                          : "Bank gateway; delivered right after confirmation"}
                      </small>
                    </span>
                  </label>
                )}
                {invoice.methods.paystar && (
                  <label className={styles.method}>
                    <input
                      type="radio"
                      name="payment-method"
                      value="paystar"
                      checked={method === "paystar"}
                      onChange={() => selectMethod("paystar")}
                    />
                    <span className={styles.methodIcon} aria-hidden="true">
                      <CardIcon />
                    </span>
                    <span>
                      <strong>{fa ? "پرداخت آنلاین پی‌استار" : "Pay online with PayStar"}</strong>
                      <small>
                        {fa
                          ? "درگاه پرداخت‌یاری پی‌استار؛ تحویل بلافاصله پس از تأیید"
                          : "PayStar payment gateway; delivered right after confirmation"}
                      </small>
                    </span>
                  </label>
                )}
                {invoice.methods.digipay && (
                  <label className={styles.method}>
                    <input
                      type="radio"
                      name="payment-method"
                      value="digipay"
                      checked={method === "digipay"}
                      onChange={() => selectMethod("digipay")}
                    />
                    <span className={styles.methodIcon} aria-hidden="true">
                      <CardIcon />
                    </span>
                    <span>
                      <strong>
                        {fa ? "پرداخت اقساطی دیجی‌پی" : "DigiPay installment"}
                        <span className={styles.fast}>
                          {fa ? "اقساطی / اعتباری" : "Credit / BNPL"}
                        </span>
                      </strong>
                      <small>
                        {fa
                          ? "پرداخت از اعتبار یا کیف پول دیجی‌پی؛ نیازمند شماره موبایل ثبت‌شده در دیجی‌پی"
                          : "Pay with DigiPay credit or wallet using your registered mobile number"}
                      </small>
                    </span>
                  </label>
                )}
                {invoice.methods.snapppay && invoice.snapppay && (
                  <label className={styles.method}>
                    <input
                      type="radio"
                      name="payment-method"
                      value="snapppay"
                      checked={method === "snapppay"}
                      onChange={() => selectMethod("snapppay")}
                    />
                    <span className={styles.methodIcon} aria-hidden="true">
                      <Image
                        src="/images/snapppay-logo.svg"
                        alt=""
                        width={28}
                        height={20}
                        unoptimized
                        className="h-5 w-auto object-contain"
                      />
                    </span>
                    <span>
                      <strong>{invoice.snapppay.title}</strong>
                      <small>{invoice.snapppay.description}</small>
                    </span>
                  </label>
                )}
                {invoice.methods.cardToCard && (
                  <label className={styles.method}>
                    <input
                      type="radio"
                      name="payment-method"
                      value="card_to_card"
                      checked={method === "card_to_card"}
                      onChange={() => selectMethod("card_to_card")}
                    />
                    <span className={styles.methodIcon} aria-hidden="true">
                      <ReceiptIcon />
                    </span>
                    <span>
                      <strong>{fa ? "کارت‌به‌کارت" : "Card transfer"}</strong>
                      <small>
                        {fa
                          ? "واریز به کارت و ثبت رسید؛ بررسی در ساعات ۹ تا ۲۱ معمولاً زیر ۳۰ دقیقه"
                          : "Transfer and upload the receipt; reviewed within 30 min during 09:00–21:00"}
                      </small>
                    </span>
                  </label>
                )}
                {(method === "digipay" && invoice.methods.digipay) ||
                (method === "snapppay" && invoice.methods.snapppay) ? (
                  <div className="mt-2 grid gap-1.5 rounded-xl border border-border bg-surface/60 p-3">
                    <label htmlFor="installment-cell" className="text-sm font-medium text-foreground">
                      {method === "snapppay"
                        ? fa
                          ? "شماره موبایل ثبت‌شده در اسنپ‌پی"
                          : "Snapp! Pay mobile number"
                        : fa
                          ? "شماره موبایل حساب دیجی‌پی"
                          : "DigiPay mobile number"}
                    </label>
                    <Input
                      id="installment-cell"
                      type="tel"
                      dir="ltr"
                      autoComplete="tel"
                      placeholder="09123456789"
                      value={resolvedCell}
                      onChange={(e) => setCellNumber(e.target.value)}
                      disabled={busy}
                      maxLength={20}
                      aria-invalid={cellInvalid || undefined}
                      aria-describedby="installment-cell-hint"
                    />
                    {cellInvalid && (
                      <p role="alert" className="text-xs text-danger">
                        {fa
                          ? "شماره موبایل معتبر نیست؛ مثال: 09123456789"
                          : "This mobile number is not valid, e.g. 09123456789"}
                      </p>
                    )}
                    <p id="installment-cell-hint" className="text-xs leading-5 text-muted">
                      {method === "snapppay"
                        ? fa
                          ? "شماره باید به فرمت 09xxxxxxxxx باشد (در درگاه اسنپ‌پی قابل تغییر است)."
                          : "Enter an Iranian mobile number (09xxxxxxxxx)."
                        : fa
                          ? "شماره باید به فرمت 09xxxxxxxxx و متصل به کیف پول یا اعتبار دیجی‌پی شما باشد."
                          : "Enter an Iranian mobile number (09xxxxxxxxx) registered on DigiPay."}
                    </p>
                  </div>
                ) : null}
              </fieldset>
            ) : (
              <p role="status" className="mb-4 text-sm">
                {fa ? "روش پرداخت فعالی وجود ندارد." : "No payment method is available."}
              </p>
            )}

            <dl className={styles.rows}>
              <div>
                <dt>{fa ? "جمع اقلام" : "Subtotal"}</dt>
                <dd>{price(invoice.subtotal)}</dd>
              </div>
              <div data-tone={Number(invoice.discount) > 0 ? "good" : undefined}>
                <dt>
                  {fa ? "تخفیف" : "Discount"}
                  {applied && (
                    <>
                      {" "}
                      (
                      <bdi dir="ltr" className="break-all">
                        {applied}
                      </bdi>
                      )
                    </>
                  )}
                </dt>
                <dd>{price(invoice.discount)}</dd>
              </div>
            </dl>
            <dl>
              <div className={styles.total}>
                <dt>{fa ? "مبلغ قابل پرداخت" : "Total due"}</dt>
                <dd>{price(invoice.total)}</dd>
              </div>
            </dl>
            {expired && !message && (
              <div role="alert" className={cn(styles.notice, "mt-4")} data-tone="danger">
                <p>
                  {fa
                    ? "مهلت این فاکتور تمام شد. برای ادامه، فاکتور تازه بگیر."
                    : "This invoice expired. Request a fresh invoice to continue."}
                </p>
                <Button type="button" disabled={busy} onClick={() => void refresh(applied)}>
                  {fa ? "دریافت فاکتور تازه" : "Get fresh invoice"}
                </Button>
              </div>
            )}
            <div className={styles.cta}>
              {method && (
                <Button
                  size="lg"
                  disabled={
                    busy ||
                    expired ||
                    ((method === "digipay" || method === "snapppay") && !validCell)
                  }
                  onClick={() => void pay(method)}
                >
                  <LockIcon size={16} />
                  {method === "online"
                    ? fa
                      ? "تأیید و پرداخت آنلاین"
                      : "Confirm and pay online"
                    : method === "digipay"
                      ? fa
                        ? "تأیید و پرداخت با دیجی‌پی"
                        : "Confirm and pay with DigiPay"
                      : method === "snapppay"
                        ? fa
                          ? "تأیید و پرداخت اقساطی اسنپ‌پی"
                          : "Confirm and pay with Snapp! Pay"
                        : method === "paystar"
                          ? fa
                            ? "تأیید و پرداخت با پی‌استار"
                            : "Confirm and pay with PayStar"
                          : method === "wallet"
                            ? fa
                              ? "تأیید و پرداخت از کیف پول"
                              : "Confirm and pay from wallet"
                            : fa
                              ? "تأیید و کارت‌به‌کارت"
                              : "Confirm and pay by card transfer"}
                </Button>
              )}
              <Link
                href={`/${locale}/cart`}
                className="oosta-button inline-flex min-h-11 items-center px-5"
                data-button-variant="ghost"
              >
                {fa ? "بازگشت به سبد" : "Back to cart"}
              </Link>
            </div>
          </aside>
        </div>
      )}
    </Container>
  );
}
