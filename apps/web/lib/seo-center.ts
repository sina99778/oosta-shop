import { analyzeSeo, type SeoInput } from "./seo-analyzer";
import { ARTICLE_PRODUCTS, API_PLAN_DESCRIPTIONS, NOINDEX_PRODUCTS } from "./catalog-editorial";
export type Metric = { key: string; clicks: number; impressions: number; position: number };
type Product = Omit<SeoInput, "shortDescription" | "metaTitle" | "metaDescription"> & {
  id: string;
  shortDescription: string | null;
  metaTitle: string | null;
  metaDescription: string | null;
};
type Article = { slug: string; title: string; content: string };
export type SearchReport = { queries: Metric[]; days: Metric[]; pages: Metric[] };
export type Overview = {
  ranks?: import("./seo-ranks").RankData | null;
  changes?: import("./seo-ranks").Change[];
  products: Product[];
  posts: Article[];
  pages: string[];
  sales: { day: string; orders: number; revenue: number }[];
  search:
    | null
    | (SearchReport & {
        coverage: { date: string; indexed: number; excluded: number };
        issues: { reason: string; path: string }[];
      });
};

function fields(line: string) {
  const row: string[] = [];
  let value = "",
    quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (quoted && line[i + 1] === '"') {
        value += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === "," && !quoted) {
      row.push(value);
      value = "";
    } else value += c;
  }
  if (quoted) throw Error("CSV");
  return [...row, value];
}
export function readMetrics(csv: string) {
  const [head, ...lines] = csv.trim().split(/\r?\n/);
  const [first, ...columns] = fields(head);
  const kind =
    first === "Date"
      ? "days"
      : first === "Top queries"
        ? "queries"
        : first === "Top pages"
          ? "pages"
          : null;
  if (
    !kind ||
    columns.join(",") !== "Clicks,Impressions,CTR,Position" ||
    !lines.length ||
    lines.length > 1000
  )
    throw Error("header");
  const seen = new Set<string>();
  const rows = lines.map((line) => {
    const parts = fields(line),
      [key, c, i, , p] = parts;
    const position = Number(p);
    if (
      parts.length !== 5 ||
      !key ||
      key.length > 500 ||
      seen.has(key) ||
      !/^\d{1,10}$/.test(c) ||
      !/^\d{1,10}$/.test(i) ||
      (p !== "" && !/^\d{1,6}(?:\.\d+)?$/.test(p)) ||
      (+i > 0 && position < 1) ||
      (kind === "days" &&
        (!/^\d{4}-\d\d-\d\d$/.test(key) || new Date(key).toISOString().slice(0, 10) !== key)) ||
      (kind === "pages" && !key.startsWith("https://oostaai.store/"))
    )
      throw Error("row");
    seen.add(key);
    return { key, clicks: +c, impressions: +i, position };
  });
  if (kind === "days") rows.sort((a, b) => a.key.localeCompare(b.key));
  return { kind, rows } as const;
}
export function totals(rows: Metric[]) {
  let clicks = 0,
    impressions = 0,
    weight = 0;
  for (const row of rows) {
    clicks += row.clicks;
    impressions += row.impressions;
    weight += row.position * row.impressions;
  }
  return {
    clicks,
    impressions,
    ctr: impressions ? (100 * clicks) / impressions : 0,
    position: impressions ? weight / impressions : 0,
  };
}
export function compareDays(days: Metric[], n: number) {
  if (days.length < 2 * n) return null;
  const period = days.slice(-2 * n);
  if (
    Date.parse(period[period.length - 1].key) - Date.parse(period[0].key) !==
    (2 * n - 1) * 86400000
  )
    return null;
  return { current: totals(days.slice(-n)), previous: totals(days.slice(-2 * n, -n)) };
}
export function internalLinks(text: string) {
  return Array.from(
    text.matchAll(
      /\]\((?:https:\/\/oostaai\.store)?(\/(?:fa|en)\/(?:products|blog|p)\/[\w-]+)(?=[?#)])/g,
    ),
    (m) => m[1],
  );
}
export function auditCatalog(products: Product[], posts: Article[], pages: string[]) {
  const valid = new Set([
    ...products.map((p) => "products/" + p.slug),
    ...posts.map((a) => "blog/" + a.slug),
    ...[...pages, "terms", "privacy-policy", "return-policy", "api-guide"].map((p) => "p/" + p),
  ]);
  const values = products
    .filter((p) => !NOINDEX_PRODUCTS.has(p.slug))
    .map((p) => ({
      ...p,
      shortDescription: p.shortDescription || "",
      metaTitle:
        p.metaTitle ||
        (API_PLAN_DESCRIPTIONS.has(p.slug)
          ? "خرید اعتبار " + p.name + " | قیمت و شرایط پلن‌ها"
          : p.name),
      metaDescription:
        p.metaDescription || API_PLAN_DESCRIPTIONS.get(p.slug) || p.shortDescription || "",
    }));
  const counts = new Map<string, number>();
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  for (const p of values)
    for (const key of ["metaTitle", "metaDescription"] as const) {
      const k = key + norm(p[key]);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
  return values
    .map((p) => {
      const issues: string[] = [];
      if (p.description.trim().length < 300) issues.push("thin");
      if (!p.metaDescription || !p.metaTitle) issues.push("missing");
      if (
        ["metaTitle", "metaDescription"].some(
          (k) =>
            (counts.get(k + norm(k === "metaTitle" ? p.metaTitle : p.metaDescription)) ?? 0) > 1,
        )
      )
        issues.push("duplicate");
      const broken = internalLinks(p.description).filter((path) => !valid.has(path.slice(4)));
      if (broken.length) issues.push("link");
      const guides = posts.filter(
        (a) =>
          ARTICLE_PRODUCTS[a.slug]?.includes(p.slug) ||
          internalLinks(a.content).some((l) => l.endsWith("/products/" + p.slug)),
      );
      const suggestion = posts.find(
        (a) =>
          !guides.includes(a) &&
          p.name.length > 2 &&
          norm(a.title + " " + a.content).includes(norm(p.name)),
      );
      if (!guides.length) issues.push("orphan");
      const suggestedTitle = "خرید " + p.name + " | مقایسه قیمت، مدت و نحوهٔ تحویل";
      const suggestedDescription =
        (
          p.name +
          " را بر اساس نوع دسترسی و مدت اعتبار انتخاب کنید. " +
          p.description
            .replace(/^#+.*$/gm, "")
            .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
            .replace(/\s+/g, " ")
            .trim()
        )
          .slice(0, 155)
          .replace(/\s+\S*$/, "") + "…";
      return {
        ...p,
        score: analyzeSeo(p, "").score,
        issues,
        broken,
        guides,
        suggestion,
        suggestedTitle,
        suggestedDescription,
      };
    })
    .sort((a, b) => a.score - b.score);
}
