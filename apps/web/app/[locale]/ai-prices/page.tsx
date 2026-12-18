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
    "/ai-prices",
    locale === "fa"
      ? "قیمت روز اشتراک هوش مصنوعی | جدول مقایسه ChatGPT، جمنای و کلود"
      : "AI subscription price comparison",
    locale === "fa"
      ? "قیمت شروع اشتراک‌ها در اوستا، مدت، معادل ۳۰ روز و روند قیمت هر پلن را ببینید و جدول را دانلود کنید."
      : "Compare Oosta AI subscriptions by price, plan length and use case.",
  );
}
export default async function Page({ params }: Props) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return <GuidePage locale={locale} finder={false} />;
}
