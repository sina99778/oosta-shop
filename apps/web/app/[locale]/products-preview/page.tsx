import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getDictionary } from "../dictionaries";
import { isLocale } from "@/lib/i18n";
import { Container } from "@/components/ui/container";
import { Spinner } from "@/components/ui/spinner";
import type { CatalogParams } from "@/components/products-browser";
import { ProductsBento, type ProductsStyleVariant } from "@/components/products-bento";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return {
    title: locale === "fa" ? "پیش‌نمایش صفحه محصولات" : "Products Page Preview",
    robots: { index: false, follow: false },
  };
}

export default async function ProductsPreviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<CatalogParams & { style?: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const dict = await getDictionary(locale);
  const filters = await searchParams;
  const styleVariant: ProductsStyleVariant = filters.style === "studio" ? "studio" : "bento";

  return (
    <Suspense
      key={JSON.stringify(filters)}
      fallback={
        <Container className="py-20 text-center">
          <Spinner className="size-6" />
        </Container>
      }
    >
      <ProductsBento
        locale={locale}
        dict={dict}
        params={filters}
        basePath="/products-preview"
        preview
        styleVariant={styleVariant}
      />
    </Suspense>
  );
}
