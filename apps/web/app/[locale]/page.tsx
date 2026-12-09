import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getDictionary } from "./dictionaries";
import { isLocale } from "@/lib/i18n";
import { getSiteSettings, localizedSetting, telegramSupportHref } from "@/lib/settings";
import { Landing3DSections } from "@/components/landing-3d-sections";
import { homeJsonLd, safeJsonLd } from "@/lib/page-metadata";

export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  await connection();
  const { locale } = await params;
  if (!isLocale(locale)) notFound();

  const dict = await getDictionary(locale);
  const settings = await getSiteSettings();
  const heroTitle = localizedSetting(settings, "heroTitle", locale) ?? dict.home.heroTitle;
  const heroSubtitle = localizedSetting(settings, "heroSubtitle", locale) ?? dict.home.heroSubtitle;

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: safeJsonLd(homeJsonLd(locale, dict.meta.title, dict.meta.description)),
        }}
      />
      <Landing3DSections
        locale={locale}
        dict={dict}
        heroTitle={heroTitle}
        heroSubtitle={heroSubtitle}
        supportHref={telegramSupportHref(settings)}
      />
    </>
  );
}
