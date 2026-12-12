import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { fetchJson } from "@/lib/seo";
import { getSiteConfig, telegramSupportHref } from "@/lib/settings";
import { CurrencyPaymentPage } from "@/components/currency-payment-page";
import type { PublicFxRates } from "@/lib/types";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const fa = locale === "fa";
  return {
    title: fa ? "پرداخت ارزی در هر وبسایت خارجی" : "International Currency Payment",
    description: fa
      ? "محاسبه لحظه‌ای نرخ دلار و یورو با کارمزد شفاف و انجام پرداخت ارزی در تمام وبسایت‌های خارجی با فاکتور اختصاصی اوستا."
      : "Calculate live USD and EUR payments with transparent tiered fees and settle via custom invoices.",
    alternates: {
      canonical: `/${locale}/currency-payment`,
      languages: { fa: "/fa/currency-payment", en: "/en/currency-payment" },
    },
  };
}

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const [initialRates, siteConfig] = await Promise.all([
    fetchJson<PublicFxRates>("/currency-payment/rates", 60),
    getSiteConfig(),
  ]);
  return (
    <CurrencyPaymentPage
      locale={locale}
      initialRates={initialRates}
      telegramHref={telegramSupportHref(siteConfig.settings)}
    />
  );
}
