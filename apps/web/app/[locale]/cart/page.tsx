import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { PRIVATE_PAGE_METADATA } from "@/lib/page-metadata";
import { isLocale } from "@/lib/i18n";
import { ShoppingCart } from "@/components/shopping-cart";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  return {
    ...PRIVATE_PAGE_METADATA,
    title: locale === "fa" ? "سبد خرید" : "Cart",
  };
}
export default async function CartPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return <ShoppingCart locale={locale} />;
}
