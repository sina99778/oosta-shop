"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useApi } from "@/lib/use-api";
import { parseMoney } from "@/lib/money-input";
import { formatDate, formatPrice } from "@/lib/format";
import {
  calculateCurrencyPayment,
  type SupportedForeignCurrency,
} from "@/lib/currency-payment";
import { Container } from "@/components/ui/container";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import type { Locale } from "@/lib/i18n";
import type { PublicFxRates } from "@/lib/types";
import styles from "./currency-payment.module.css";

const PRESETS = [10, 20, 50, 100, 250];

export function CurrencyPaymentPage({
  locale,
  initialRates,
  telegramHref,
}: {
  locale: Locale;
  initialRates: PublicFxRates | null;
  telegramHref: string;
}) {
  const fa = locale === "fa";
  const { data: liveRates, refetch } = useApi<PublicFxRates>("/currency-payment/rates");
  const rates = liveRates ?? initialRates;

  const [currency, setCurrency] = useState<SupportedForeignCurrency>("USD");
  const [rawAmount, setRawAmount] = useState("25");
  const [targetUrl, setTargetUrl] = useState("");
  const [copiedSummary, setCopiedSummary] = useState(false);

  const selectedRate = rates?.currencies[currency];
  const parsedAmount = parseMoney(rawAmount);

  const quote = useMemo(() => {
    if (!selectedRate || !Number.isFinite(parsedAmount)) return null;
    return calculateCurrencyPayment(currency, parsedAmount, selectedRate.irr);
  }, [currency, parsedAmount, selectedRate]);

  const example = selectedRate && calculateCurrencyPayment(currency, 25, selectedRate.irr);
  const activeTier =
    quote?.tier ??
    (Number.isFinite(parsedAmount)
      ? parsedAmount < 20
        ? "UNDER_20"
        : parsedAmount <= 100
          ? "20_TO_100"
          : "OVER_100"
      : null);

  const currencyLabel = (c: SupportedForeignCurrency) =>
    c === "USD" ? (fa ? "دلار" : "USD") : fa ? "یورو" : "EUR";

  async function copySummary() {
    const amountText = Number.isFinite(parsedAmount) ? `${parsedAmount} ${currency}` : `— ${currency}`;
    const lines = [
      fa ? "درخواست پرداخت ارزی اوستا" : "Oosta FX Payment Request",
      `${fa ? "مبلغ ارزی:" : "Amount:"} ${amountText}`,
      quote
        ? fa
          ? `نرخ لحظه‌ای: ${quote.rateToman.toLocaleString("fa-IR")} تومان | کارمزد: ${quote.feeForeign} ${currency} | جمع کل: ${quote.totalToman.toLocaleString("fa-IR")} تومان`
          : `Rate: ${quote.rateToman.toLocaleString("en-US")} Toman | Fee: ${quote.feeForeign} ${currency} | Total: ${quote.totalToman.toLocaleString("en-US")} Toman`
        : fa
          ? "استعلام نرخ توسط ادمین"
          : "Rate to be confirmed by admin",
      targetUrl.trim() ? `${fa ? "سایت مقصد:" : "Target URL:"} ${targetUrl.trim()}` : "",
    ].filter(Boolean);
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 2200);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  }

  return (
    <div className={styles.page}>
      <section className={styles.hero}>
        <Container className={styles.heroInner}>
          <div className={styles.heroCopy}>
            <div className={styles.eyebrow}>
              <span className={styles.eyebrowDot} aria-hidden="true" />
              {fa
                ? "پرداخت دلاری و یورویی • نرخ لحظه‌ای"
                : "Global currency payments • Live FX"}
            </div>
            <h1>
              {fa ? (
                <>
                  پرداخت ارزی در <span>سایت‌های خارجی</span>
                </>
              ) : (
                <>
                  Pay in <span>USD or EUR</span> on international websites
                </>
              )}
            </h1>
            <p className={styles.heroLead}>
              {fa
                ? "مبلغ دلاری یا یورویی خود را با نرخ لحظه‌ای و کارمزد شفاف محاسبه کنید، با ادمین هماهنگ شوید تا فاکتور اختصاصی برایتان صادر شود، سپس با هر درگاه ریالی بپردازید."
                : "Calculate your USD or EUR payment at live rates with transparent fees, coordinate with our admin to get your custom invoice, and pay via any Iranian gateway."}
            </p>

            <div className={styles.rateCards} aria-label={fa ? "نرخ لحظه‌ای ارز" : "Live exchange rates"}>
              {(["USD", "EUR"] as const).map((code) => {
                const entry = rates?.currencies[code];
                return (
                  <div
                    key={code}
                    className={styles.rateCard}
                    data-active={currency === code}
                  >
                    <div className={styles.rateHead}>
                      <span>
                        {code === "USD" ? (fa ? "دلار آمریکا" : "US Dollar") : fa ? "یورو" : "Euro"}
                      </span>
                      <span className={styles.rateCode}>{code}</span>
                    </div>
                    <strong className={styles.rateValue}>
                      {entry ? formatPrice(entry.irr, "IRR", locale) : fa ? "نامشخص" : "Unavailable"}
                    </strong>
                    <span className={styles.rateMeta}>
                      {entry
                        ? `${fa ? "به‌روزرسانی:" : "Updated:"} ${formatDate(entry.updatedAt, locale)}`
                        : fa
                          ? "در حال همگام‌سازی نرخ…"
                          : "Syncing rate…"}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className={styles.heroHighlights}>
              <span>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                  <path d="m5 12 4 4L19 6" />
                </svg>
                {fa ? "زیر ۲۰ دلار: فقط ۱.۵ دلار کارمزد ثابت" : "Under $20: $1.50 flat fee"}
              </span>
              <span>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                  <path d="m5 12 4 4L19 6" />
                </svg>
                {fa ? "پرداخت از همه درگاه‌های بانکی و کارت‌به‌کارت" : "Pay with any supported gateway"}
              </span>
              <span>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                  <path d="m5 12 4 4L19 6" />
                </svg>
                {fa ? "صدور فاکتور اختصاصی پس از هماهنگی با ادمین" : "Custom invoice issued after admin review"}
              </span>
            </div>
          </div>

          <section
            className={styles.calculator}
            aria-label={fa ? "محاسبه‌گر پرداخت ارزی" : "Currency payment calculator"}
          >
            <div className={styles.calcHead}>
              <h2>{fa ? "محاسبه و تبدیل لحظه‌ای ارز" : "Live FX & fee calculator"}</h2>
              <button
                type="button"
                onClick={refetch}
                className="text-xs font-semibold text-primary hover:underline"
              >
                {fa ? "به‌روزرسانی نرخ ↻" : "Refresh rate ↻"}
              </button>
            </div>

            <div className={styles.currencySwitch} role="group" aria-label={fa ? "انتخاب ارز" : "Select currency"}>
              {(["USD", "EUR"] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  className={styles.currencyTab}
                  aria-pressed={currency === code}
                  onClick={() => setCurrency(code)}
                >
                  <span>{code === "USD" ? (fa ? "دلار" : "US Dollar") : (fa ? "یورو" : "Euro")} <bdi dir="ltr">({code})</bdi></span>
                </button>
              ))}
            </div>

            <div className={styles.fieldGroup}>
              <label htmlFor="fx-amount-input" className={styles.fieldLabel}>
                <span>{fa ? "مبلغ مورد نیاز برای پرداخت" : "Amount to pay"}</span>
                {activeTier && (
                  <Badge tone="primary">
                    {activeTier === "UNDER_20"
                      ? fa
                        ? "کارمزد ثابت ۱.۵"
                        : "Flat 1.5 fee"
                      : activeTier === "20_TO_100"
                        ? fa
                          ? "کارمزد ۱۰٪"
                          : "10% fee"
                        : fa
                          ? "کارمزد ۸٪"
                          : "8% fee"}
                  </Badge>
                )}
              </label>
              <div className={styles.amountWrap} dir="ltr">
                <input
                  id="fx-amount-input"
                  inputMode="decimal"
                  dir="ltr"
                  className={styles.amountInput}
                  aria-invalid={!Number.isFinite(parsedAmount)} value={rawAmount}
                  onChange={(e) => setRawAmount(e.target.value)}
                  placeholder="25"
                />
                <label htmlFor="fx-amount-input" className={styles.amountUnit}>{currency}</label>
              </div>
              <div className={styles.presets}>
                {PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={styles.presetBtn}
                    dir="ltr"
                    data-active={parsedAmount === preset}
                    onClick={() => setRawAmount(String(preset))}
                  >
                    {preset} {currency}
                  </button>
                ))}
              </div>
            </div>

            <div className={styles.breakdown}>
              {selectedRate ? (
                quote ? (
                  <>
                    <div className={styles.breakRow}>
                      <span>
                        {fa
                          ? `معادل ارزی (${quote.amount} ${currencyLabel(currency)})`
                          : `Base (${quote.amount} ${currency})`}
                      </span>
                      <strong>{formatPrice(quote.baseIrr, "IRR", locale)}</strong>
                    </div>
                    <div className={styles.breakRow}>
                      <span>
                        {fa
                          ? `کارمزد سایت (${quote.feeType === "FLAT" ? `ثابت ${quote.feeValue} ${currencyLabel(currency)}` : `${quote.feeValue}٪`})`
                          : `Service fee (${quote.feeType === "FLAT" ? `${quote.feeValue} ${currency} flat` : `${quote.feeValue}%`})`}
                      </span>
                      <strong>
                        <bdi dir="ltr">{quote.feeForeign} {currency}</bdi>
                        {" · "}
                        <bdi dir={fa ? "rtl" : "ltr"}>{formatPrice(quote.feeIrr, "IRR", locale)}</bdi>
                      </strong>
                    </div>
                    <div className={styles.breakTotal}>
                      <span>{fa ? "مبلغ نهایی قابل پرداخت" : "Total payable"}</span>
                      <strong>{formatPrice(quote.totalIrr, "IRR", locale)}</strong>
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-muted">
                    {fa
                      ? "مبلغ بین صفر و ۱۰۰٬۰۰۰ با حداکثر دو رقم اعشار وارد کن، مثل ۱۲٫۵۰."
                      : "Enter a positive amount up to 100,000 with up to two decimals, e.g. 12.50."}
                  </p>
                )
              ) : (
                <p className="text-sm text-warning" role="status">
                  {fa
                    ? `نرخ لحظه‌ای ${currencyLabel(currency)} موقتاً در دسترس نیست؛ برای استعلام و صدور فاکتور با ادمین هماهنگ کنید.`
                    : `${currency} live rate is temporarily unavailable; coordinate with admin to get a live quote.`}
                </p>
              )}
            </div>

            <div className={styles.requestForm}>
              <div className="rounded-xl border border-primary/25 bg-primary/5 p-3.5 grid gap-1.5">
                <strong className="text-sm font-extrabold text-foreground">
                  {fa ? "هماهنگی با ادمین قبل از صدور فاکتور" : "Coordinate with admin first"}
                </strong>
                <p className="text-xs leading-6 text-muted">
                  {fa
                    ? "برای اطمینان از امکان پرداخت در سایت مقصد و مبلغ نهایی، ابتدا لینک یا توضیح سفارش خود را برای ادمین بفرستید تا فاکتور اختصاصی با لینک پرداخت صادر شود."
                    : "Before an invoice is issued, share your target website and amount with our admin so we confirm eligibility and send your dedicated payment link."}
                </p>
              </div>

              <div className={styles.fieldGroup}>
                <label htmlFor="fx-target-url" className="text-xs font-bold text-muted">
                  {fa ? "آدرس وبسایت مقصد (اختیاری، برای کپی خلاصه)" : "Target website URL (optional)"}
                </label>
                <Input
                  id="fx-target-url"
                  dir="ltr"
                  type="url"
                  placeholder="https://example.com/billing"
                  value={targetUrl}
                  onChange={(e) => setTargetUrl(e.target.value)}
                />
              </div>

              <div className="grid gap-2">
                <a
                  href={telegramHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="oosta-button inline-flex min-h-12 w-full items-center justify-center px-5 text-sm"
                  data-button-variant="primary"
                >
                  {fa ? "هماهنگی با ادمین در تلگرام ↗" : "Coordinate with admin on Telegram ↗"}
                </a>
                <div className="grid grid-cols-2 gap-2">
                  <Button type="button" variant="outline" size="sm" disabled={!quote} onClick={() => void copySummary()}>
                    {copiedSummary
                      ? fa
                        ? "خلاصه کپی شد ✓"
                        : "Copied ✓"
                      : fa
                        ? "کپی خلاصه محاسبه"
                        : "Copy quote summary"}
                  </Button>
                  <Link
                    href={`/${locale}/support`}
                    className="oosta-button inline-flex min-h-9 items-center justify-center px-3.5 text-sm"
                    data-button-variant="outline"
                  >
                    {fa ? "تیکت پشتیبانی" : "Support ticket"}
                  </Link>
                </div>
              </div>
            </div>
          </section>
        </Container>
      </section>

      <section className={styles.section}>
        <Container>
          <div className={styles.sectionHead}>
            <h2>{fa ? "کارمزد شفاف و پلکانی اوستا" : "Transparent tiered fees"}</h2>
            <p>
              {fa
                ? "هیچ هزینه پنهانی وجود ندارد؛ کارمزد بر اساس مبلغ ارزی شما به‌صورت خودکار در محاسبه‌گر و فاکتور اعمال می‌شود."
                : "No hidden markups. Fees scale down automatically for larger international payments."}
            </p>
          </div>
          <div className={styles.tiersGrid}>
            <article className={styles.tierCard} data-active={activeTier === "UNDER_20"}>
              <span className={styles.tierRange}>
                {fa ? "پرداخت‌های زیر ۲۰ دلار یا یورو" : "Under $20 / €20"}
              </span>
              <strong className={styles.tierFee}>
                {fa ? "۱.۵ دلار / یورو ثابت" : "1.50 USD / EUR flat"}
              </strong>
              <p className={styles.tierDesc}>
                {fa
                  ? "مناسب خریدهای خرد، ابزارهای استارتر، ثبت‌نام وبسایت‌ها و تمدید دامنه‌های کوچک."
                  : "Best for micro-purchases, starter SaaS plans, domain fees, and quick registrations."}
              </p>
            </article>
            <article className={styles.tierCard} data-active={activeTier === "20_TO_100"}>
              <span className={styles.tierRange}>
                {fa ? "پرداخت‌های ۲۰ تا ۱۰۰ دلار یا یورو" : "From 20 to 100 USD / EUR"}
              </span>
              <strong className={styles.tierFee}>{fa ? "۱۰٪ کارمزد" : "10% fee"}</strong>
              <p className={styles.tierDesc}>
                {fa
                  ? "ایده‌آل برای اشتراک‌های ماهانه، سرورهای ابری، پکیج‌های طراحی و ابزارهای توسعه‌دهندگان."
                  : "Ideal for monthly subscriptions, cloud servers, developer tools, and design suites."}
              </p>
            </article>
            <article className={styles.tierCard} data-active={activeTier === "OVER_100"}>
              <span className={styles.tierRange}>
                {fa ? "پرداخت‌های بالای ۱۰۰ دلار یا یورو" : "Above 100 USD / EUR"}
              </span>
              <strong className={styles.tierFee}>{fa ? "۸٪ کارمزد" : "8% fee"}</strong>
              <p className={styles.tierDesc}>
                {fa
                  ? "کارمزد ویژه با تخفیف پلکانی برای فاکتورهای سالانه، آزمون‌های بین‌المللی و پرداخت‌های سنگین."
                  : "Discounted rate for annual plans, international exams, software suites, and large invoices."}
              </p>
            </article>
          </div>
        </Container>
      </section>

      <section className={`${styles.section} ${styles.sectionMuted}`}>
        <Container>
          <div className={styles.sectionHead}>
            <h2>{fa ? "روند انجام پرداخت ارزی در ۳ قدم" : "How it works in 3 steps"}</h2>
          </div>
          <div className={styles.stepsGrid}>
            <div className={styles.stepCard}>
              <span className={styles.stepNum}>۱</span>
              <h3>{fa ? "محاسبه مبلغ و هماهنگی با ادمین" : "Calculate & coordinate with admin"}</h3>
              <p>
                {fa
                  ? "ارز (دلار یا یورو) و مبلغ را در محاسبه‌گر بزنید، معادل لحظه‌ای و کارمزد را ببینید و با ادمین در تلگرام یا تیکت هماهنگ کنید."
                  : "Choose USD or EUR, preview the live Toman total + fee, and confirm your target site with our admin on Telegram or support ticket."}
              </p>
            </div>
            <div className={styles.stepCard}>
              <span className={styles.stepNum}>۲</span>
              <h3>{fa ? "صدور فاکتور توسط ادمین و پرداخت ریالی" : "Receive invoice & pay in Toman"}</h3>
              <p>
                {fa
                  ? "پس از تایید ادمین، لینک فاکتور اختصاصی با مبلغ دقیق برایتان صادر می‌شود تا با هر درگاه بانکی، پی‌استار، دیجی‌پی یا کارت‌به‌کارت بپردازید."
                  : "After coordination, our admin issues a dedicated invoice link payable via Zarinpal, PayStar, DigiPay, or card-to-card receipt."}
              </p>
            </div>
            <div className={styles.stepCard}>
              <span className={styles.stepNum}>۳</span>
              <h3>{fa ? "پرداخت ارزی و ارسال رسید" : "FX fulfillment & confirmation"}</h3>
              <p>
                {fa
                  ? "بلافاصله پس از تایید پرداخت، تیم اوستا پرداخت ارزی را در وبسایت مقصد انجام می‌دهد و رسید نهایی در فاکتور ثبت می‌شود."
                  : "Right after payment clears, Oosta completes the foreign payment on your chosen site and attaches the confirmation."}
              </p>
            </div>
          </div>

          <div className="mt-10">
            <h3 className="mb-4 text-lg font-extrabold">
              {fa ? "موارد پشتیبانی‌شده" : "Supported international payments"}
            </h3>
            <div className={styles.useCases}>
              <div className={styles.useCard}>
                <h3>{fa ? "هوش مصنوعی و SaaS" : "AI & SaaS Tools"}</h3>
                <p>
                  {fa
                    ? "شارژ API، اشتراک‌های تخصصی و پلتفرم‌های ابری"
                    : "API credits, AI platforms, and productivity subscriptions"}
                </p>
              </div>
              <div className={styles.useCard}>
                <h3>{fa ? "سرور و هاستینگ" : "Cloud & Hosting"}</h3>
                <p>
                  {fa
                    ? "Hetzner، DigitalOcean، AWS، دامنه و گواهی SSL"
                    : "Hetzner, DigitalOcean, AWS, domains and SSL"}
                </p>
              </div>
              <div className={styles.useCard}>
                <h3>{fa ? "آزمون و اپلیکیشن‌فی" : "Exams & Applications"}</h3>
                <p>
                  {fa
                    ? "پرداخت هزینه ثبت‌نام آزمون‌ها و اپلیکیشن‌های دانشگاهی"
                    : "International exam registrations and university fees"}
                </p>
              </div>
              <div className={styles.useCard}>
                <h3>{fa ? "نرم‌افزار و لایسنس" : "Software & Plugins"}</h3>
                <p>
                  {fa
                    ? "قالب‌ها، افزونه‌ها، لایسنس‌های رسمی و اکانت‌های ارزی"
                    : "Themes, plugins, official licenses, and developer seats"}
                </p>
              </div>
            </div>
          </div>
        </Container>
      </section>

      <section className={styles.section}>
        <Container>
          <div className={styles.sectionHead}>
            <h2>{fa ? "سوالات متداول پرداخت ارزی" : "Frequently asked questions"}</h2>
          </div>
          {fa && (
            <p className="mb-5 text-sm leading-7">
              اگر برای اشتراک ابزارهای هوش مصنوعی هزینه می‌کنید، پیش از درخواست فاکتور،
              {" "}<Link href="/fa/ai-prices" className="text-primary underline">قیمت اشتراک‌های آماده</Link>{" "}
              را با هزینهٔ پرداخت ارزی مقایسه کنید. مدت و نوع دسترسی هر دو گزینه را یکسان در نظر بگیرید.
            </p>
          )}
          <div className={styles.faqList}>
            {fa && (
              <details className={styles.faqItem}>
                <summary>برای پرداخت یک فاکتور خارجی چه مبلغی وارد کنم؟</summary>
                <p>
                  مبلغ نهایی صفحهٔ پرداخت را بعد از مالیات یا تخفیف وارد کنید. اگر قیمت اولیه ۳۰ و مبلغ نهایی ۲۵ است، عدد ۲۵ را با ارز همان فاکتور انتخاب کنید.
                  {example && <>
                    {" "}برای نمونه، با نرخ نمایش‌داده‌شده، هزینهٔ ۲۵ {currency === "USD" ? "دلار" : "یورو"} با کارمزد {formatPrice(example.feeIrr, "IRR", locale)}، در مجموع {formatPrice(example.totalIrr, "IRR", locale)} می‌شود.
                  </>}
                  {" "}این مبلغ برآورد است. پیش از پرداخت، مبلغ و ارز فاکتور اختصاصی را بررسی کنید. برای هماهنگی فقط نشانی عمومی سرویس و مبلغ را بفرستید و رمز یا لینک خصوصی پرداخت را ارسال نکنید.
                </p>
              </details>
            )}
            <details className={styles.faqItem} open>
              <summary>
                {fa ? "چطور می‌توانم فاکتور با مبلغ دلخواه دریافت کنم؟" : "How do I get a custom-amount invoice?"}
              </summary>
              <p>
                {fa
                  ? "ابتدا مبلغ و لینک سایت مورد نظر را از طریق تلگرام یا تیکت با ادمین هماهنگ کنید؛ پس از تایید، لینک فاکتور اختصاصی برایتان ارسال می‌شود تا با هر درگاه بانکی یا کارت‌به‌کارت پرداخت کنید."
                  : "First coordinate your amount and target link with the admin via Telegram or support ticket; once confirmed, you receive a unique invoice link payable via any enabled gateway."}
              </p>
            </details>
            <details className={styles.faqItem}>
              <summary>
                {fa ? "نرخ دلار و یورو از کجا استعلام می‌شود؟" : "Where do the exchange rates come from?"}
              </summary>
              <p>
                {fa
                  ? "نرخ‌ها به‌صورت خودکار از سرویس استعلام نرخ لحظه‌ای سایت (نوسان) دریافت و همگام‌سازی می‌شوند."
                  : "Rates are automatically synchronized from the site's live exchange-rate feed."}
              </p>
            </details>
            <details className={styles.faqItem}>
              <summary>
                {fa ? "کارمزد پرداخت ارزی دقیقاً چقدر است؟" : "How are service fees calculated?"}
              </summary>
              <p>
                {fa
                  ? "برای پرداخت‌های زیر ۲۰ دلار یا یورو کارمزد ثابت ۱.۵ دلار/یورو، برای مبالغ ۲۰ تا ۱۰۰ دلار/یورو ۱۰ درصد و برای مبالغ بالای ۱۰۰ دلار/یورو ۸ درصد محاسبه می‌شود."
                  : "Under 20 USD/EUR is a flat 1.50 fee; 20 to 100 is 10%; above 100 is 8%."}
              </p>
            </details>
          </div>
        </Container>
      </section>
    </div>
  );
}
