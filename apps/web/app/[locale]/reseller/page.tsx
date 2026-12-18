import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isLocale } from "@/lib/i18n";
import { fetchJson } from "@/lib/seo";
import { ResellerPage } from "@/components/reseller-page";
import type { ResellerProgram } from "@/lib/types";

const FALLBACK_PROGRAM: ResellerProgram = {
  enabled: true,
  minTopupToman: 100_000,
  maxDiscountPercent: 15,
  tiers: [
    {
      key: "BRONZE",
      nameFa: "همکار برنزی",
      nameEn: "Bronze Partner",
      minTotalTopupToman: 2_000_000,
      discountPercent: 5,
    },
    {
      key: "SILVER",
      nameFa: "همکار نقره‌ای",
      nameEn: "Silver Partner",
      minTotalTopupToman: 5_000_000,
      discountPercent: 10,
    },
    {
      key: "GOLD",
      nameFa: "نماینده طلایی",
      nameEn: "Gold Reseller",
      minTotalTopupToman: 8_000_000,
      discountPercent: 15,
    },
  ],
};

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  const fa = locale === "fa";
  return {
    title: fa ? "همکاری در فروش و نمایندگی (تا ۱۵٪ تخفیف)" : "Reseller & Affiliate Program",
    description: fa
      ? "ثبت‌نام در پنل همکاری در فروش و نمایندگی اوستا، شارژ کیف پول و دریافت تا ۱۵٪ تخفیف روی قیمت اصلی تمام محصولات."
      : "Join Oosta's reseller partnership, charge your wallet, and unlock up to 15% off base prices.",
    alternates: {
      canonical: `/${locale}/reseller`,
      languages: { fa: "/fa/reseller", en: "/en/reseller" },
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
  const data = await fetchJson<{ program: ResellerProgram }>("/reseller/program", 60);
  return <ResellerPage locale={locale} program={data?.program ?? FALLBACK_PROGRAM} />;
}
