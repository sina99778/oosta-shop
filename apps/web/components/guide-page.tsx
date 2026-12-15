import type { Locale } from "@/lib/i18n";
import { fetchJson } from "@/lib/seo";
import type { ProductSummary, PublicFxRates } from "@/lib/types";
import type { HistoryDay } from "@/lib/ai-guide";
import { AiGuide } from "./ai-guide";
export async function GuidePage({ locale, finder }: { locale: Locale; finder: boolean }) {
  const [catalog, rates, history] = await Promise.all([
    fetchJson<{ items: ProductSummary[] }>("/products?category=ai-tools&pageSize=50", 0, true),
    fetchJson<PublicFxRates>("/currency-payment/rates", 60),
    finder ? null : fetchJson<{ days: HistoryDay[] }>("/ai-price-history", 300),
  ]);
  if (!catalog) throw Error("Catalog temporarily unavailable");
  return (
    <AiGuide
      products={catalog.items}
      fa={locale === "fa"}
      finder={finder}
      rates={rates}
      history={history?.days ?? []}
      observed={new Date().toISOString()}
    />
  );
}
