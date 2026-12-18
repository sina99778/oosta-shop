import { prisma } from "../../lib/prisma";
import { listProducts } from "./catalog.service";
import { listProductsQuery } from "./catalog.schemas";
import { z } from "zod";

const key = "public.ai-daily.v1";
const history = z
  .array(
    z.object({
      day: z.string().date(),
      prices: z
        .array(z.object({ plan: z.string().max(120), toman: z.number().positive() }))
        .max(50),
    }),
  )
  .max(31);

export async function readAiHistory() {
  const row = await prisma.siteSetting.findUnique({ where: { key } });
  return row ? history.parse(JSON.parse(row.value)) : [];
}

// One public observation per Tehran day. Repeated starts cannot append duplicates.
export async function snapshotAiPrices() {
  const now = Date.now();
  const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tehran" }).format(now);
  const previous = await readAiHistory();
  if (previous.some((x) => x.day === day)) return;
  const { items } = await listProducts(
    listProductsQuery.parse({ category: "ai-tools", pageSize: 50 }),
  );
  const prices = items.flatMap((p) => {
    if (!p.inStock || !p.pricePlanId) return [];
    const estimate = p.indicativePriceFrom;
    const toman =
      p.priceFrom != null && !p.quoteRequired
        ? p.currency === "IRR"
          ? p.priceFrom / 10
          : p.currency === "IRT"
            ? p.priceFrom
            : 0
        : estimate && Date.parse(estimate.expiresAt) > Date.now()
          ? estimate.amount / 10
          : 0;
    return toman > 0 ? [{ plan: p.pricePlanId, toman }] : [];
  });
  if (!prices.length) return;
  const value = JSON.stringify(history.parse([...previous.slice(-30), { day, prices }]));
  await prisma.siteSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
}
