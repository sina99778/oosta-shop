"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth";
import { latinDigits } from "@/lib/navigation";
import { formatPrice } from "@/lib/format";
import { Container } from "@/components/ui/container";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import type { Locale } from "@/lib/i18n";
import type { ResellerProgram } from "@/lib/types";
import styles from "./reseller.module.css";

export function ResellerPage({
  locale,
  program,
}: {
  locale: Locale;
  program: ResellerProgram;
}) {
  const fa = locale === "fa";
  const { user } = useAuth();
  const [selectedTierKey, setSelectedTierKey] = useState(
    program.tiers[program.tiers.length - 1]?.key ?? "GOLD",
  );
  const [monthlyTomanRaw, setMonthlyTomanRaw] = useState("10000000");

  const selectedTier =
    program.tiers.find((t) => t.key === selectedTierKey) ??
    program.tiers[program.tiers.length - 1];

  const monthlyToman = useMemo(() => {
    const num = Number(latinDigits(monthlyTomanRaw).replace(/[^\d]/g, ""));
    return Number.isFinite(num) && num > 0 ? num : 0;
  }, [monthlyTomanRaw]);

  const savingsToman = selectedTier
    ? Math.floor((monthlyToman * selectedTier.discountPercent) / 100)
    : 0;
  const netPayableToman = Math.max(0, monthlyToman - savingsToman);

  const joinHref = user
    ? `/${locale}/dashboard/reseller`
    : `/${locale}/signup?next=${encodeURIComponent(`/${locale}/dashboard/reseller`)}`;

  return (
    <div className={styles.page}>
      <section className={styles.hero}>
        <Container className={styles.heroGrid}>
          <div>
            <div className={styles.eyebrow}>
              {fa
                ? `همکاری در فروش و نمایندگی اوستا • تا ${program.maxDiscountPercent.toLocaleString("fa-IR")}٪ تخفیف`
                : `Oosta Reseller Program • Up to ${program.maxDiscountPercent}% off`}
            </div>
            <h1>
              {fa ? (
                <>
                  با شارژ کیف پول، تا <span>۱۵٪ تخفیف دائمی</span> روی همه محصولات بگیرید
                </>
              ) : (
                <>
                  Unlock up to <span>15% reseller discount</span> on every product
                </>
              )}
            </h1>
            <p className={styles.lead}>
              {fa
                ? "ثبت‌نام کنید، کیف پول نمایندگی خود را با مبلغ دلخواه (حداقل مطابق سطح انتخابی) شارژ کنید و روی قیمت اصلی تمام اشتراک‌ها و محصولات سایت تخفیف خودکار بگیرید و آنی از کیف پول بپردازید."
                : "Sign up, top up your reseller wallet, and receive automatic tiered discounts up to 15% off base prices across the entire catalog with instant wallet checkout."}
            </p>
            <div className={styles.heroActions}>
              <Link
                href={joinHref}
                className="oosta-button inline-flex min-h-12 items-center px-6 text-sm"
                data-button-variant="primary"
              >
                {user
                  ? fa
                    ? "ورود به پنل کیف پول و نمایندگی"
                    : "Open reseller wallet"
                  : fa
                    ? "ثبت‌نام و شروع همکاری"
                    : "Sign up & become a partner"}
              </Link>
              <Link
                href={`/${locale}/products`}
                className="oosta-button inline-flex min-h-12 items-center px-5 text-sm"
                data-button-variant="outline"
              >
                {fa ? "مشاهده محصولات" : "Browse catalog"}
              </Link>
            </div>
          </div>

          <section className={styles.calcCard} aria-label={fa ? "محاسبه سود نمایندگی" : "Reseller profit calculator"}>
            <h2>{fa ? "محاسبه‌گر سود و تخفیف نمایندگی" : "Reseller savings calculator"}</h2>

            <div className={styles.tierPills} role="group" aria-label={fa ? "سطح نمایندگی" : "Reseller tier"}>
              {program.tiers.map((tier) => (
                <button
                  key={tier.key}
                  type="button"
                  className={styles.tierPill}
                  aria-pressed={selectedTier?.key === tier.key}
                  onClick={() => setSelectedTierKey(tier.key)}
                >
                  <span>{fa ? tier.nameFa : tier.nameEn}</span>
                  <strong>{tier.discountPercent.toLocaleString(fa ? "fa-IR" : "en-US")}٪</strong>
                </button>
              ))}
            </div>

            <div className="grid gap-1.5">
              <label htmlFor="reseller-calc-volume" className="text-xs font-bold text-muted">
                {fa ? "حجم خرید ماهانه به قیمت اصلی (تومان)" : "Monthly base volume (Toman)"}
              </label>
              <Input
                id="reseller-calc-volume"
                dir="ltr"
                inputMode="numeric"
                value={monthlyTomanRaw}
                onChange={(e) => setMonthlyTomanRaw(e.target.value)}
              />
            </div>

            <div className={styles.calcBox}>
              <div className={styles.calcRow}>
                <span>{fa ? "حداقل شارژ مجموع برای این سطح" : "Cumulative top-up threshold"}</span>
                <strong>
                  {selectedTier
                    ? formatPrice(selectedTier.minTotalTopupToman * 10, "IRR", locale)
                    : "—"}
                </strong>
              </div>
              <div className={styles.calcRow}>
                <span>{fa ? "تخفیف روی قیمت اصلی" : "Base-price discount"}</span>
                <Badge tone="primary">
                  {selectedTier
                    ? `${selectedTier.discountPercent.toLocaleString(fa ? "fa-IR" : "en-US")}٪`
                    : "0%"}
                </Badge>
              </div>
              <div className={styles.calcRow}>
                <span>{fa ? "مبلغ پرداختی شما پس از تخفیف" : "Net payable"}</span>
                <strong>{formatPrice(netPayableToman * 10, "IRR", locale)}</strong>
              </div>
              <div className={styles.calcTotal}>
                <span>{fa ? "سود / صرفه‌جویی شما" : "Your savings"}</span>
                <strong>{formatPrice(savingsToman * 10, "IRR", locale)}</strong>
              </div>
            </div>
          </section>
        </Container>
      </section>

      <section className={styles.section}>
        <Container>
          <div className={styles.sectionHead}>
            <h2>{fa ? "سطوح همکاری و تخفیف نمایندگی" : "Partnership tiers"}</h2>
            <p>
              {fa
                ? "با افزایش مجموع شارژ کیف پول، سطح شما به‌صورت خودکار ارتقا پیدا می‌کند. ادمین نیز می‌تواند سطح یا تخفیف اختصاصی برای همکاران فعال تنظیم کند."
                : "Your discount tier upgrades automatically based on cumulative wallet top-ups."}
            </p>
          </div>
          <div className={styles.tiersGrid}>
            {program.tiers.map((tier, idx) => (
              <article
                key={tier.key}
                className={styles.tierCard}
                data-featured={idx === program.tiers.length - 1}
              >
                <span className="text-sm font-bold text-muted">
                  {fa ? tier.nameFa : tier.nameEn}
                </span>
                <strong className={styles.tierBadge}>
                  {fa
                    ? `${tier.discountPercent.toLocaleString("fa-IR")}٪ تخفیف`
                    : `${tier.discountPercent}% off`}
                </strong>
                <p className="text-sm leading-7 text-muted">
                  {fa
                    ? `حداقل مجموع شارژ کیف پول: ${formatPrice(tier.minTotalTopupToman * 10, "IRR", locale)}`
                    : `Minimum cumulative wallet top-up: ${formatPrice(tier.minTotalTopupToman * 10, "IRR", locale)}`}
                </p>
              </article>
            ))}
          </div>
        </Container>
      </section>

      <section className={`${styles.section} ${styles.sectionMuted}`}>
        <Container>
          <div className={styles.sectionHead}>
            <h2>{fa ? "چطور همکار یا نماینده شویم؟" : "How to get started"}</h2>
          </div>
          <div className={styles.stepsGrid}>
            <div className={styles.stepCard}>
              <span className={styles.stepNum}>۱</span>
              <h3 className="font-bold">
                {fa ? "ثبت‌نام در اوستا" : "Create your account"}
              </h3>
              <p className="text-sm leading-7 text-muted">
                {fa
                  ? "در چند ثانیه با ایمیل یا شماره موبایل ثبت‌نام کنید و وارد پنل حساب کاربری شوید."
                  : "Register with your email or phone and open your account dashboard."}
              </p>
            </div>
            <div className={styles.stepCard}>
              <span className={styles.stepNum}>۲</span>
              <h3 className="font-bold">
                {fa ? "شارژ کیف پول نمایندگی" : "Top up your wallet"}
              </h3>
              <p className="text-sm leading-7 text-muted">
                {fa
                  ? `از بخش کیف پول، با هر درگاه بانکی یا کارت‌به‌کارت حداقل ${formatPrice(program.minTopupToman * 10, "IRR", locale)} شارژ کنید تا سطح تخفیف شما فعال شود.`
                  : "Charge your wallet via online gateways or card-to-card to unlock your tier."}
              </p>
            </div>
            <div className={styles.stepCard}>
              <span className={styles.stepNum}>۳</span>
              <h3 className="font-bold">
                {fa ? "خرید با تخفیف و پرداخت آنی از کیف پول" : "Shop with base discounts"}
              </h3>
              <p className="text-sm leading-7 text-muted">
                {fa
                  ? "تخفیف نمایندگی شما روی قیمت اصلی تمام محصولات سبد خرید به‌صورت خودکار اعمال می‌شود و می‌توانید آنی از کیف پول تسویه کنید."
                  : "Your reseller discount applies automatically on base prices at checkout with instant wallet settlement."}
              </p>
            </div>
          </div>
        </Container>
      </section>

      <section className={styles.section}>
        <Container>
          <div className={styles.sectionHead}>
            <h2>{fa ? "سوالات متداول همکاری در فروش" : "Reseller FAQ"}</h2>
          </div>
          <div className={styles.faqList}>
            <details className={styles.faqItem} open>
              <summary>
                {fa ? "تخفیف تا ۱۵٪ روی چه قیمتی محاسبه می‌شود؟" : "How is the up-to-15% discount calculated?"}
              </summary>
              <p>
                {fa
                  ? "تخفیف همکاران روی قیمت اصلی هر محصول اعمال می‌شود و با تخفیف‌های جشنواره‌ای یا کدهای تخفیف جمع (تجمیع) نمی‌شود؛ اگر محصولی تخفیف ویژهٔ بیشتری داشته باشد، قیمت کمتر برای شما لحاظ می‌شود."
                  : "Your reseller discount applies to the product base price and does not stack with sale prices or promo codes (you always get the lower price)."}
              </p>
            </details>
            <details className={styles.faqItem}>
              <summary>
                {fa ? "آیا موجودی کیف پول تاریخ انقضا دارد؟" : "Does wallet credit expire?"}
              </summary>
              <p>
                {fa
                  ? "خیر؛ موجودی کیف پول شما بدون محدودیت زمانی باقی می‌ماند و در همه سفارش‌های موجودی داخلی می‌توانید آنی با آن پرداخت کنید."
                  : "No. Wallet balance never expires and can be used anytime for instant checkout."}
              </p>
            </details>
          </div>
        </Container>
      </section>
    </div>
  );
}
