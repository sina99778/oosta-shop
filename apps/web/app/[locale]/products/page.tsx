import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getDictionary } from "../dictionaries";
import { isLocale } from "@/lib/i18n";
import { Container } from "@/components/ui/container";
import { Spinner } from "@/components/ui/spinner";
import type { CatalogParams } from "@/components/products-browser";
import { ProductsBento } from "@/components/products-bento";
import { collectionJsonLd, localizedPageMetadata, safeJsonLd } from "@/lib/page-metadata";
import { AI_CATEGORY_PATH, CATALOG_PAGE_SIZE } from "@/lib/catalog-editorial";
import { fetchJson } from "@/lib/seo";
import { cache } from "react";

// Check the page bound with one shared cache key, never a visitor's search term.
const pageCount = cache(async () => {
  const result = await fetchJson<{ pagination: { totalPages: number } }>(
    `/products?page=1&pageSize=${CATALOG_PAGE_SIZE}&sort=recommended`,
    60,
  );
  return result?.pagination.totalPages ?? 1;
});

async function catalogIdentity(filters: CatalogParams, title: string, locale: string) {
  // Only the curated AI collection has an independent search identity.
  if (filters.category === "ai-tools" && Object.keys(filters).length === 1) {
    return {
      path: AI_CATEGORY_PATH,
      title: locale === "fa"
        ? "خرید اکانت هوش مصنوعی | قیمت ChatGPT، جمنای و Claude"
        : "AI subscriptions | ChatGPT, Gemini and Claude plans",
      description: locale === "fa"
        ? "برای خرید اکانت هوش مصنوعی، قیمت و موجودی اشتراک‌های چت جی‌پی‌تی، Gemini و Claude را مقایسه کنید. نوع حساب، مدت و روش تحویل را در صفحهٔ هر ابزار ببینید."
        : "Compare AI subscription prices and availability for ChatGPT, Gemini and Claude. Check the account type, duration and delivery details for each plan.",
    };
  }
  const page = filters.page;
  if (
    typeof page === "string" && /^[1-9]\d{0,5}$/.test(page) && Number(page) > 1 &&
    Object.keys(filters).length === 1 && Number(page) <= await pageCount()
  ) {
    const label = locale === "fa" ? `صفحهٔ ${Number(page).toLocaleString("fa-IR")}` : `Page ${page}`;
    return { path: `/products?page=${page}`, title: `${title} | ${label}` };
  }
  return { path: "/products", title };
}

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<CatalogParams>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const dict = await getDictionary(locale);
  const identity = await catalogIdentity((await searchParams) ?? {}, dict.meta.catalogTitle, locale);
  return localizedPageMetadata(locale, identity.path, identity.title, identity.description ?? dict.meta.catalogDescription);
}

export default async function ProductsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<CatalogParams>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const dict = await getDictionary(locale);
  const filters = await searchParams;
  const identity = await catalogIdentity(filters, dict.meta.catalogTitle, locale);
  const schema = collectionJsonLd(
    locale,
    identity.path,
    identity.title,
    identity.description ?? dict.meta.catalogDescription,
  );

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(schema) }} />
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
          basePath="/products"
          styleVariant="bento"
        />
      </Suspense>
    </>
  );
}
