// Zod schemas for public catalog query/params.

import { z } from "zod";

const boolFlag = z.preprocess(
  (v) => (v === "true" || v === true ? true : v === "false" || v === undefined ? undefined : v),
  z.boolean().optional(),
);

export const listProductsQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(12),
  category: z.string().trim().min(1).optional(),
  q: z.string().trim().min(1).max(100).optional(),
  sort: z
    .enum([
      "recommended",
      "newest",
      "price_asc",
      "price_desc",
      "available",
      "popular",
      "bestselling",
    ])
    .default("recommended"),
  featured: boolFlag,
  // Storefront filters: purchasable now, access type and delivery of at least one plan.
  inStock: boolFlag,
  access: z.enum(["PERSONAL", "SHARED", "TEAM"]).optional(),
  delivery: z.enum(["AUTOMATIC", "MANUAL"]).optional(),
  duration: z.enum(["30", "90", "365"]).optional(),
  maxPrice: z.coerce.number().int().positive().max(2_000_000_000).optional(),
});

export const bestsellingQuery = z.object({
  limit: z.coerce.number().int().min(1).max(24).default(8),
});

export const productParamsSchema = z.object({
  slug: z.string().trim().min(1),
});

export const compareProductsQuery = z.object({
  slugs: z
    .string()
    .trim()
    .min(1)
    .max(300)
    .transform((value) => [...new Set(value.split(",").map((s) => s.trim()).filter(Boolean))])
    .pipe(z.array(z.string().regex(/^[a-z0-9-]{1,100}$/)).min(1).max(8)),
});

export const reviewParamsSchema = z.object({
  id: z.string().min(1),
});

export const submitReviewSchema = z.object({
  rating: z.coerce.number().int().min(1).max(5),
  comment: z.string().trim().max(2000).optional(),
});

export type ListProductsQuery = z.infer<typeof listProductsQuery>;
export type BestsellingQuery = z.infer<typeof bestsellingQuery>;
export type CompareProductsQuery = z.infer<typeof compareProductsQuery>;
export type SubmitReviewInput = z.infer<typeof submitReviewSchema>;
