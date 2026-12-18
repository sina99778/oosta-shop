import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getDictionary } from "../dictionaries";
import { Landing3DSections } from "@/components/landing-3d-sections";
import { isLocale } from "@/lib/i18n";
import { getSiteSettings, localizedSetting, telegramSupportHref } from "@/lib/settings";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return {
    title: locale === "fa" ? "پیش‌نمایش لندینگ سه‌بعدی" : "3D Landing Preview",
    robots: { index: false, follow: false },
  };
}

export default async function LandingPreviewPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  await connection();
  const { locale } = await params;
  if (!isLocale(locale)) notFound();

  const dict = await getDictionary(locale);
  const settings = await getSiteSettings();
  const heroTitle = localizedSetting(settings, "heroTitle", locale) ?? dict.home.heroTitle;
  const heroSubtitle = localizedSetting(settings, "heroSubtitle", locale) ?? dict.home.heroSubtitle;

  return (
    <Landing3DSections
      locale={locale}
      dict={dict}
      heroTitle={heroTitle}
      heroSubtitle={heroSubtitle}
      supportHref={telegramSupportHref(settings)}
      preview
    />
  );
}
