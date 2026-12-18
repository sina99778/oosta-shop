import { readFile, stat } from "node:fs/promises";
import { z } from "zod";
import { prisma } from "../../lib/prisma";

const rankReport = z.object({
  start: z.string().date(),
  end: z.string().date(),
  rows: z
    .array(
      z.tuple([
        z.string().date(),
        z.string().min(1).max(500),
        z.string().length(3),
        z.enum(["MOBILE", "DESKTOP", "TABLET"]),
        z.number().int().nonnegative(),
        z.number().int().positive(),
        z.number().min(1),
        z
          .string()
          .startsWith("/")
          .max(1000)
          .regex(/^(?:[^?#]*|\/(?:fa|en)\/products\?category=ai-tools)$/)
          .nullable(),
      ]),
    )
    .max(20000),
});

async function readRanks() {
  const file = "/run/oosta-search/ranks.json";
  try {
    if ((await stat(file)).size > 2_000_000) return null;
    return rankReport.parse(JSON.parse(await readFile(file, "utf8")));
  } catch {
    return null;
  }
}

export const changeSchema = z
  .object({
    day: z
      .string()
      .date()
      .refine((day) => day <= new Date().toISOString().slice(0, 10)),
    note: z.string().trim().min(3).max(180),
  })
  .strict();
export async function logSeoChange(actorId: string, change: z.infer<typeof changeSchema>) {
  await prisma.auditLog.create({
    data: {
      actorId,
      actorType: "ADMIN",
      action: "SEO_CHANGE",
      entityType: "SEO",
      entityId: "oostaai.store",
      after: change,
    },
  });
}

const metric = z.object({
  key: z.string().min(1).max(500),
  clicks: z.number().int().nonnegative(),
  impressions: z.number().int().nonnegative(),
  position: z.number().nonnegative(),
});
const snapshot = z.object({
  days: z.array(metric).max(500),
  queries: z.array(metric).max(1000),
  pages: z.array(metric).max(1000),
  coverage: z.object({
    date: z.string().max(10),
    indexed: z.number().int(),
    excluded: z.number().int(),
  }),
  issues: z.array(z.object({ reason: z.string().max(120), path: z.string().max(400) })).max(5000),
});
async function report() {
  const file = "/run/oosta-search/overview.json";
  try {
    if ((await stat(file)).size > 2_000_000) return null;
    return snapshot.parse(JSON.parse(await readFile(file, "utf8")));
  } catch {
    return null;
  }
}

export async function getSeoOverview() {
  const [ranks, log, search, products, posts, pages, sales] = await Promise.all([
    readRanks(),
    prisma.auditLog.findMany({
      where: { entityType: "SEO", entityId: "oostaai.store", action: "SEO_CHANGE" },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { after: true },
    }),
    report(),
    prisma.product.findMany({
      where: { isActive: true },
      orderBy: { slug: "asc" },
      take: 2500,
      select: {
        id: true,
        slug: true,
        name: true,
        description: true,
        shortDescription: true,
        metaTitle: true,
        metaDescription: true,
        imageMimeType: true,
        image: true,
        specs: true,
        _count: { select: { plans: true } },
      },
    }),
    prisma.blogPost.findMany({
      where: { status: "PUBLISHED" },
      take: 1000,
      select: { slug: true, title: true, content: true },
    }),
    prisma.page.findMany({ where: { status: "PUBLISHED" }, take: 500, select: { slug: true } }),
    prisma.$queryRaw<{ day: string; orders: number; revenue: number }[]>`
      SELECT to_char((o."paidAt" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Los_Angeles','YYYY-MM-DD') AS day,
        COUNT(*)::int AS orders,
        SUM((o."totalAmount" - COALESCE(r.refunded,0)) * CASE WHEN o.currency='IRT' THEN 10 ELSE 1 END)::float AS revenue
      FROM orders o LEFT JOIN LATERAL (
        SELECT SUM(i."refundedAmount") AS refunded FROM order_items i WHERE i."orderId"=o.id
      ) r ON TRUE
      WHERE o."paymentStatus"='PAID' AND o."paidAt" >= (NOW() AT TIME ZONE 'UTC') - INTERVAL '91 days'
      GROUP BY 1 ORDER BY 1`,
  ]);
  return {
    ranks,
    changes: log.flatMap(({ after }) => {
      const parsed = changeSchema.safeParse(after);
      return parsed.success ? [parsed.data] : [];
    }),
    search,
    sales,
    posts,
    pages: pages.map((p) => p.slug),
    products: products.map(({ imageMimeType, image, _count, specs, ...p }) => ({
      ...p,
      hasImage: Boolean(imageMimeType || image),
      planCount: _count.plans,
      specCount: Array.isArray(specs) ? specs.length : 0,
    })),
  };
}
