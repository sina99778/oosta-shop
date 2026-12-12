import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { isLocale } from "@/lib/i18n";
import { fetchJson } from "@/lib/seo";
import { getSiteSettings, telegramSupportHref } from "@/lib/settings";
import { Landing3d } from "@/components/landing-3d";
import type { Category, Paginated, ProductSummary } from "@/lib/types";

// A draft 3D landing page beside the approved home. It stays out of search results
// until the owner decides whether it replaces the home hero.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const fa = locale === "fa";
  return {
    title: fa ? "اوستا در سه بعد" : "Oosta in 3D",
    description: fa
      ? "ابزارهای هوش مصنوعی را در یک نمای سه‌بعدی ببین، مقایسه کن و پلن مناسبت را بگیر."
      : "Explore AI tools in a 3D view, compare them and pick the right plan.",
    robots: { index: false, follow: true },
    alternates: null,
    openGraph: null,
  };
}

export default async function LandingPage({ params }: { params: Promise<{ locale: string }> }) {
  await connection();
  const { locale } = await params;
  if (!isLocale(locale)) notFound();

  const [categoryData, productData, settings] = await Promise.all([
    fetchJson<{ categories: Category[] }>("/categories", 30),
    fetchJson<Paginated<ProductSummary>>("/products?pageSize=8&sort=recommended", 0),
    getSiteSettings(),
  ]);
  // Same rule as the home page: an expired supplier quote is never shown as a price.
  // eslint-disable-next-line react-hooks/purity -- This server component validates cached prices at request time.
  const now = Date.now();
  const products = (productData?.items ?? []).map((product) =>
    product.indicativePriceFrom && Date.parse(product.indicativePriceFrom.expiresAt) <= now
      ? { ...product, indicativePriceFrom: null }
      : product,
  );

  return (
    <Landing3d
      locale={locale}
      products={products}
      categories={categoryData?.categories ?? []}
      catalogUnavailable={productData === null}
      supportHref={telegramSupportHref(settings)}
    />
  );
}
