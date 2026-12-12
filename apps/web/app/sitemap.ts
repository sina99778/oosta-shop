import type { MetadataRoute } from "next";
import { fetchJson, siteUrl } from "@/lib/seo";
import { locales } from "@/lib/i18n";
import { CONTENT_LOCALE } from "@/lib/page-metadata";
import { PRODUCT_REDIRECTS } from "@/lib/catalog-editorial";
import { indexedPolicySlugs, siteInfoSlugs } from "@/lib/site-policies";

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const site = siteUrl();
  const entries: MetadataRoute.Sitemap = [];

  for (const locale of locales) {
    entries.push({ url: `${site}/${locale}`, changeFrequency: "daily", priority: 1 });
    entries.push({ url: `${site}/${locale}/products`, changeFrequency: "daily", priority: 0.8 });
    entries.push({ url: `${site}/${locale}/currency-payment`, changeFrequency: "daily", priority: 0.8 });
    entries.push({ url: `${site}/${locale}/reseller`, changeFrequency: "weekly", priority: 0.8 });
    entries.push({ url: `${site}/${locale}/blog`, changeFrequency: "daily", priority: 0.6 });
  }

  // Page through the whole catalog (the API caps pageSize at 50) so products
  // beyond the first page still appear in the sitemap.
  type ProductsPage = {
    items: { slug: string; updatedAt?: string }[];
    pagination: { totalPages: number };
  };
  // Cached with the sitemap's own revalidate window; a no-store fetch here would turn
  // every crawler hit into up to 50 live catalog queries.
  const first = await fetchJson<ProductsPage>("/products?pageSize=50&page=1", revalidate);
  const productSlugs = [...(first?.items ?? [])];
  const totalPages = Math.min(first?.pagination?.totalPages ?? 1, 50); // hard cap, safety
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, totalPages - 1) }, (_, index) =>
      fetchJson<ProductsPage>(`/products?pageSize=50&page=${index + 2}`, revalidate),
    ),
  );
  for (const next of rest) productSlugs.push(...(next?.items ?? []));
  // Products, posts and CMS pages are single-language (Persian); their /en
  // copies canonicalize to /fa, so only the canonical URL is listed.
  for (const product of productSlugs) {
    if (Object.hasOwn(PRODUCT_REDIRECTS, product.slug)) continue;
    const updatedAt = product.updatedAt ? new Date(product.updatedAt) : undefined;
    entries.push({
      url: `${site}/${CONTENT_LOCALE}/products/${encodeURIComponent(product.slug)}`,
      lastModified: updatedAt && Number.isFinite(updatedAt.getTime()) ? updatedAt : undefined,
      changeFrequency: "weekly",
      priority: 0.7,
    });
  }

  const blog = await fetchJson<{ posts: { slug: string; updatedAt?: string }[] }>("/blog", revalidate);
  for (const post of blog?.posts ?? []) {
    const updatedAt = post.updatedAt ? new Date(post.updatedAt) : undefined;
    entries.push({
      url: `${site}/${CONTENT_LOCALE}/blog/${encodeURIComponent(post.slug)}`,
      lastModified: updatedAt && Number.isFinite(updatedAt.getTime()) ? updatedAt : undefined,
      changeFrequency: "weekly",
      priority: 0.6,
    });
  }

  const pages = await fetchJson<{ pages: { slug: string }[] }>("/pages", revalidate);
  const pageSlugs = new Set([
    ...indexedPolicySlugs,
    ...siteInfoSlugs,
    ...(pages?.pages ?? []).map((page) => page.slug),
  ]);
  for (const slug of pageSlugs) {
    entries.push({
      url: `${site}/${CONTENT_LOCALE}/p/${encodeURIComponent(slug)}`,
      changeFrequency: "monthly",
      priority: 0.5,
    });
  }

  return entries;
}
