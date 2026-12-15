import { isLocale } from "@/lib/i18n";
import { notFound } from "next/navigation";
import { localizedPageMetadata } from "@/lib/page-metadata";
import { GuidePage } from "@/components/guide-page";
type Props = { params: Promise<{ locale: string }> };
export async function generateMetadata({ params }: Props) {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return localizedPageMetadata(
    locale,
    "/ai-finder",
    locale === "fa"
      ? "راهنمای انتخاب اشتراک هوش مصنوعی بر اساس بودجه و کاربرد"
      : "Find an AI subscription",
    locale === "fa"
      ? "با انتخاب کاربرد، سقف هزینه و شرایط خرید، پیشنهادهای موجود اوستا را مقایسه کنید."
      : "Compare Oosta AI subscriptions by price, plan length and use case.",
  );
}
export default async function Page({ params }: Props) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return <GuidePage locale={locale} finder={true} />;
}
