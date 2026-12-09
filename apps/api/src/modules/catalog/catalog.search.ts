import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import type { ListProductsQuery } from "./catalog.schemas";

const chatgptAliases = ["چت", "چت جی پی تی", "چت جی‌پی‌تی", "chatgtp", "chatgbt", "openai"];
const claudeAliases = ["کلود", "کلاد", "آنتروپیک", "anthropic"];
const grokAliases = ["گراک", "گروک", "xai"];
const perplexityAliases = ["پرپلکسیتی", "پرپلکسی"];
const cursorAliases = ["کرسر", "کرسور"];
const aliases: Record<string, string[]> = {
  chatgpt: chatgptAliases,
  "chatgpt-plus-account": chatgptAliases,
  claude: claudeAliases,
  "claude-pro-account": claudeAliases,
  "claude-api": ["کلود ای پی آی", "anthropic api"],
  gemini: ["جمینای", "جمنای", "جیمینای", "جیمنای", "جمینی", "google ai"],
  grok: grokAliases,
  "grok-api": ["گراک ای پی آی", "گروک ای پی آی", "xai api"],
  perplexity: perplexityAliases,
  "perplexity-pro": perplexityAliases,
  cursor: cursorAliases,
  "cursor-pro": cursorAliases,
  "cursor-api": ["کرسر ای پی آی", "کرسور ای پی آی"],
  midjourney: ["میدجرنی"],
  canva: ["کانوا", "کنوا"],
  capcut: ["کپ کات", "کپ‌کات"],
  netflix: ["نتفلیکس", "نت فلیکس"],
  spotify: ["اسپاتیفای", "اسپوتیفای"],
  "adobe-creative-cloud": ["فتوشاپ", "photoshop", "ادوبی کریتیو کلاد"],
  "youtube-premium": ["یوتیوب", "یوتیوب پریمیوم"],
  "microsoft-365": ["مایکروسافت ۳۶۵", "office 365", "آفیس ۳۶۵"],
};

const aliasesBySlug = JSON.stringify(aliases);
const ignoredSpaces =
  "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u200c\u2028\u2029\u202f\u205f\u3000\ufeff";

function normalize(value: Prisma.Sql) {
  return Prisma.sql`translate(lower(${value}), ${`يىك${ignoredSpaces}`}, ${"ییک"})`;
}

type SearchProduct = {
  id: string;
  slug: string;
  createdAt: Date;
  sortOrder: number;
  exactMatch: number;
};

// Optimal string alignment distance: like Levenshtein, but swapping two neighbouring
// letters ("gork" for "grok") counts as one edit.
function editDistance(a: string, b: string) {
  let before: number[] = [];
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        current[j] = Math.min(current[j], before[j - 2] + 1);
    }
    before = previous;
    previous = current;
  }
  return previous[b.length];
}

const compact = (value: string) =>
  value
    .toLowerCase()
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[\s‌-]+/g, "");

// Fallback for misspellings ("chatgptt", "gemeni") once the exact search finds nothing.
async function typoMatches(term: string, { category, featured }: ListProductsQuery) {
  const needle = compact(term);
  // Four letters is enough for short brands ("gork", "clad"); one edit stays the limit
  // below eight letters so short terms do not match unrelated products.
  if (needle.length < 4 || needle.length > 40) return [];
  const limit = needle.length >= 8 ? 2 : 1;
  const products = await prisma.product.findMany({
    where: {
      isActive: true,
      ...(category ? { category: { slug: category } } : {}),
      ...(featured ? { isFeatured: true } : {}),
    },
    select: { id: true, slug: true, name: true, createdAt: true, sortOrder: true },
    take: 500,
  });
  const scored = products
    .map((product) => {
      const names = [
        product.slug,
        product.name,
        ...product.slug.split("-"),
        ...(aliases[product.slug] ?? []),
      ];
      const distance = Math.min(
        ...names
          .map(compact)
          .filter(Boolean)
          .map((name) => editDistance(needle, name)),
      );
      return { ...product, exactMatch: 0, distance };
    })
    .filter((product) => product.distance <= limit);
  const best = Math.min(...scored.map((product) => product.distance));
  return scored
    .filter((product) => product.distance === best)
    .sort(
      (a, b) =>
        b.sortOrder - a.sortOrder ||
        b.createdAt.getTime() - a.createdAt.getTime() ||
        a.id.localeCompare(b.id),
    )
    .map(({ distance: _distance, name: _name, ...product }) => product);
}

export async function searchProducts(term: string, query: ListProductsQuery) {
  const exact = await exactSearch(term, query);
  return exact.length ? exact : typoMatches(term, query);
}

function exactSearch(term: string, { category, featured }: ListProductsQuery) {
  return prisma.$queryRaw<SearchProduct[]>`
    WITH search AS (SELECT ${normalize(Prisma.sql`${term}::text`)} AS term)
    SELECT p.id, p.slug, p."createdAt", p."sortOrder",
      CASE
        WHEN ${normalize(Prisma.sql`p.slug`)} = search.term
          OR ${normalize(Prisma.sql`p.name`)} = search.term
          OR EXISTS (
            SELECT 1
            FROM jsonb_array_elements_text(coalesce(${aliasesBySlug}::jsonb -> p.slug, '[]')) AS alias(value)
            WHERE ${normalize(Prisma.sql`alias.value`)} = search.term
          )
        THEN 1 ELSE 0
      END AS "exactMatch"
    FROM products p CROSS JOIN search
    WHERE p."isActive" AND search.term <> ''
      ${category ? Prisma.sql`AND p."categoryId" = (SELECT id FROM categories WHERE slug = ${category})` : Prisma.empty}
      ${featured ? Prisma.sql`AND p."isFeatured"` : Prisma.empty}
      AND (
        strpos(${normalize(Prisma.sql`p.name`)}, search.term) > 0
        OR strpos(${normalize(Prisma.sql`p.slug`)}, search.term) > 0
        OR strpos(${normalize(Prisma.sql`p."metaTitle"`)}, search.term) > 0
        OR EXISTS (
          SELECT 1
          FROM jsonb_array_elements_text(coalesce(${aliasesBySlug}::jsonb -> p.slug, '[]')) AS alias(value)
          WHERE strpos(${normalize(Prisma.sql`alias.value`)}, search.term) > 0
        )
        OR EXISTS (
          SELECT 1 FROM product_plans plan
          WHERE plan."productId" = p.id AND plan."isActive"
            AND strpos(${normalize(Prisma.sql`plan.label`)}, search.term) > 0
        )
      )
    ORDER BY "exactMatch" DESC, p."sortOrder" DESC, p."createdAt" DESC, p.id
  `;
}
