"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api, ApiError } from "@/lib/api";
import { apiErrorMessage } from "@/lib/api-error-message";
import { notifyCartChanged } from "@/lib/cart-events";
import { trackStorefrontStep } from "@/lib/storefront-metrics";
import { Button } from "@/components/ui/button";
import { CartAddedNotice } from "./checkout-ui";
import { formatPrice } from "@/lib/format";
import type { Locale } from "@/lib/i18n";
import type { PlanDetail } from "@/lib/types";
import { availabilityOf } from "@/lib/product-availability";
type Quote = {
  planId: string;
  amount: number;
  range: { min: number; max: number };
  currency: string;
  expiresAt: string;
  id?: string;
  kind: "INDICATIVE" | "FIRM";
  checkoutEnabled: boolean;
  manualSupplier?: boolean;
  methods?: { online: boolean; digipay?: boolean; paystar?: boolean; cardToCard: boolean };
  fx?: null | {
    source: "NAVASAN_FREE";
    sampled: true;
    fetchedAt: string;
    updatedAt: string;
    refreshIntervalHours: number;
  };
};
export function canBuyFirmQuote(
  quote: Quote | null,
  planId: string,
  now = Date.now(),
): quote is Quote & { id: string } {
  return (
    !!quote &&
    quote.kind === "FIRM" &&
    quote.checkoutEnabled === true &&
    typeof quote.id === "string" &&
    quote.id.length > 0 &&
    quote.planId === planId &&
    quote.currency === "IRR" &&
    Number.isSafeInteger(quote.amount) &&
    quote.amount > 0 &&
    Date.parse(quote.expiresAt) > now
  );
}
export function quoteErrorMessage(error: unknown, fa: boolean) {
  if (error instanceof ApiError) {
    if (error.status === 401)
      return fa ? "برای استعلام دوباره وارد حسابت شو." : "Sign in again to request a quote.";
    if (error.status === 429)
      return fa
        ? "تعداد درخواست‌ها زیاد است؛ کمی بعد دوباره تلاش کن."
        : "Too many requests. Please try again shortly.";
    if (error.code === "PRICING_UNAVAILABLE")
      return fa
        ? "قیمت‌گذاری موقتاً در دسترس نیست؛ کمی بعد دوباره استعلام بگیر."
        : "Pricing is temporarily unavailable. Please request a quote again shortly.";
    if (error.code === "NO_CURRENT_OFFER")
      return fa
        ? "این ترکیب فعلاً موجود نیست؛ گزینهٔ دیگری انتخاب کن."
        : "This configuration is currently unavailable. Choose another option.";
  }
  return fa ? "استعلام انجام نشد؛ دوباره تلاش کن." : "Unable to request a quote. Please retry.";
}
export function SupplierQuotePanel({
  plan,
  token,
  locale,
  loginPath,
}: {
  plan: PlanDetail;
  token: string | null;
  locale: Locale;
  loginPath: string;
}) {
  const fa = locale === "fa";
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(false);
  const [error, setError] = useState("");
  const active = useRef(true);
  const inFlight = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => {
    if (!quote) return;
    const timeout = setTimeout(
      () => {
        setQuote(null);
        setError(
          fa
            ? "اعتبار قیمت تمام شد؛ دوباره استعلام بگیر."
            : "The price has expired. Request a new quote.",
        );
      },
      Math.max(0, Date.parse(quote.expiresAt) - Date.now()),
    );
    return () => clearTimeout(timeout);
  }, [quote, fa]);
  async function inquire() {
    if (inFlight.current || !token) return;
    inFlight.current = true;
    setBusy(true);
    setAdded(false);
    setError("");
    setQuote(null);
    try {
      const result = await api.post<{ quote: Quote }>(
        "/supplier-quotes",
        { planId: plan.id, quantity: 1 },
        token,
      );
      if (!active.current) return;
      if (result.quote.planId === plan.id && Date.parse(result.quote.expiresAt) > Date.now()) {
        setQuote(result.quote);
        if (Number.isSafeInteger(result.quote.amount) && result.quote.amount > 0)
          trackStorefrontStep("quote_received");
      } else setError(fa ? "استعلام منقضی شد؛ دوباره تلاش کن" : "Quote expired. Please retry.");
    } catch (e) {
      if (active.current) setError(quoteErrorMessage(e, fa));
    } finally {
      inFlight.current = false;
      if (active.current) setBusy(false);
    }
  }
  async function addToCart() {
    if (!token || inFlight.current || !canBuyFirmQuote(quote, plan.id)) return;
    inFlight.current = true;
    setBusy(true);
    setAdded(false);
    setError("");
    try {
      await api.post("/cart/items", { planId: plan.id }, token);
      notifyCartChanged();
      if (active.current) setAdded(true);
    } catch (error) {
      if (active.current) {
        setError(
          apiErrorMessage(
            error,
            locale,
            fa ? "افزودن به سبد انجام نشد. دوباره تلاش کن." : "Couldn’t add to cart. Please retry.",
          ),
        );
      }
    } finally {
      inFlight.current = false;
      if (active.current) setBusy(false);
    }
  }
  return (
    <section className="mt-5 space-y-3 rounded-xl border border-primary/25 bg-primary/5 p-4">
      <p className="text-sm leading-7">
        {quote?.manualSupplier
          ? fa
            ? "پس از واریز و تأیید رسید، فروشگاه محصول را تهیه و تحویل می‌دهد."
            : "The store sources and delivers the product after reviewing your receipt."
          : quote?.kind === "FIRM" && quote.checkoutEnabled
            ? fa
              ? "قیمت برای همین پلن و حساب تو ثبت شده است؛ تأمین و تحویل پس از تأیید پرداخت آغاز می‌شود."
              : "This price is bound to your account and plan. Fulfillment starts after payment is verified."
            : fa
              ? "خرید مستقیم این پلن فعلاً فعال نیست. قیمت و موجودی را می‌توانی استعلام بگیری."
              : "Direct checkout is currently disabled for this plan. You can check price and stock."}
      </p>
      {!token ? (
        <Link
          href={loginPath}
          onClick={() => trackStorefrontStep("plan_login_started")}
          className="oosta-button inline-flex min-h-11 w-full items-center justify-center px-5 text-sm"
          data-button-variant="primary"
        >
          {fa ? "ورود برای استعلام قیمت" : "Sign in to request a quote"}
        </Link>
      ) : (
        <Button type="button" onClick={inquire} disabled={busy} className="w-full">
          {busy
            ? fa
              ? "در حال استعلام…"
              : "Checking…"
            : availabilityOf(plan) === "OUT_OF_STOCK"
              ? fa
                ? "بررسی دوبارهٔ موجودی و قیمت"
                : "Recheck stock and price"
              : fa
                ? "استعلام قیمت"
                : "Check price"}
        </Button>
      )}
      {error && (
        <p role="alert" className="text-sm leading-6 text-danger">
          {error}
        </p>
      )}
      {quote && (
        <div role="status">
          <p className="text-lg font-semibold tabular-nums">
            {formatPrice(quote.range.min, quote.currency, locale)}
            {quote.range.max !== quote.range.min &&
              ` — ${formatPrice(quote.range.max, quote.currency, locale)}`}
          </p>
          {quote.fx?.sampled && (
            <p className="mt-2 text-xs leading-6 text-muted">
              {fa
                ? "برآورد با نرخ نمونه‌برداری‌شدهٔ نوسان؛ زمان نرخ منبع: "
                : "Estimate using a sampled Navasan rate; source time: "}
              <time>{new Date(quote.fx.updatedAt).toLocaleString(fa ? "fa-IR" : "en-US")}</time>
              {fa
                ? " — دریافت مشترک هر ۸ ساعت؛ نرخ لحظه‌ای نیست."
                : " — Shared refresh every 8 hours; not a live rate."}
            </p>
          )}
          <p className="mt-2 text-xs leading-6 text-muted">
            {fa
              ? quote.kind === "FIRM"
                ? "این مبلغ تا پایان اعتبار قیمت برای خرید ثبت شده است."
                : "این قیمت برآوردی است و تا پایان اعتبار استعلام نمایش داده می‌شود."
              : quote.kind === "FIRM"
                ? "This purchase price is valid until the quote expires."
                : "This price is an estimate until the quote expires."}
          </p>
          {canBuyFirmQuote(quote, plan.id) &&
            (quote.methods?.online ||
              quote.methods?.digipay ||
              quote.methods?.paystar ||
              quote.methods?.cardToCard) && (
              <Button type="button" onClick={addToCart} disabled={busy} className="mt-3 w-full">
                {fa ? "افزودن به سبد خرید" : "Add to cart"}
              </Button>
            )}
          {added && <CartAddedNotice locale={locale} onContinue={() => setAdded(false)} />}
        </div>
      )}
      <p className="text-xs leading-6 text-muted">
        {fa
          ? "انتخاب نوع، ضمانت یا شیوهٔ تحویل جدید به استعلام تازه نیاز دارد"
          : "Changing configuration requires a fresh price inquiry"}
      </p>
    </section>
  );
}
