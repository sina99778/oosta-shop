import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { fetchJson } from "@/lib/seo";
import { getSiteConfig, telegramSupportHref } from "@/lib/settings";
import { CurrencyPaymentPage } from "@/components/currency-payment-page";
import type { PublicFxRates } from "@/lib/types";
import { absoluteUrl, localizedPageMetadata, organizationJsonLd, safeJsonLd } from "@/lib/page-metadata";

const path = "/currency-payment";
const serviceTitle = {
  fa: "پرداخت ارزی سایت‌های خارجی | محاسبه هزینه دلار و یورو",
  en: "International payments | USD and EUR cost calculator",
};

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const fa = locale === "fa";
  return localizedPageMetadata(locale, path, serviceTitle[locale], fa
    ? "برای پرداخت ارزی در سایت‌های خارجی، مبلغ دلاری یا یورویی را وارد کنید تا کارمزد و هزینه به تومان را ببینید. پیش از پرداخت، امکان انجام سفارش را با اوستا بررسی کنید."
    : "Estimate USD or EUR payments in tomans, including fees. Check the request with Oosta support before paying a custom invoice.");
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
  const url = absoluteUrl(`/${locale}${path}`);
  const provider = organizationJsonLd();
  const name = serviceTitle[locale];
  const graph = {
    "@context": "https://schema.org",
    "@graph": [
      provider,
      { "@type": "Service", name, url, provider: { "@id": provider["@id"] },
        serviceType: locale === "fa" ? "پرداخت ارزی" : "International payments" },
      { "@type": "BreadcrumbList", itemListElement: [
        { "@type": "ListItem", position: 1, name: locale === "fa" ? "خانه" : "Home", item: absoluteUrl(`/${locale}`) },
        { "@type": "ListItem", position: 2, name, item: url },
      ] },
    ],
  };
  return (<>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(graph) }} />
    <CurrencyPaymentPage
      locale={locale}
      initialRates={initialRates}
      telegramHref={telegramSupportHref(siteConfig.settings)}
    />
    </>
  );
}
