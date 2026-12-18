// HTTP handlers for the public catalog. Coerced query params are read from
// res.locals.query (set by the validate() middleware — see Express 5 note there).

import type { Request, Response } from "express";
import * as catalog from "./catalog.service";
import type {
  BestsellingQuery,
  CompareProductsQuery,
  ListProductsQuery,
  SubmitReviewInput,
} from "./catalog.schemas";

export async function listCategories(_req: Request, res: Response): Promise<void> {
  res.json({ categories: await catalog.listCategories() });
}

export async function listProducts(_req: Request, res: Response): Promise<void> {
  const query = res.locals.query as ListProductsQuery;
  res.setHeader("Cache-Control", "no-store");
  res.json(await catalog.listProducts(query));
}

export async function bestselling(_req: Request, res: Response): Promise<void> {
  const { limit } = res.locals.query as BestsellingQuery;
  res.setHeader("Cache-Control", "no-store");
  res.json({ products: await catalog.getBestselling(limit) });
}

export async function compareProducts(_req: Request, res: Response): Promise<void> {
  const { slugs } = res.locals.query as CompareProductsQuery;
  res.setHeader("Cache-Control", "no-store");
  res.json({ products: await catalog.getCompareProducts(slugs) });
}

export async function productPrices(req: Request, res: Response): Promise<void> {
  res.setHeader("Cache-Control", "no-store");
  res.json(await catalog.getProductPrices(String(req.params.slug)));
}

export async function productBySlug(req: Request, res: Response): Promise<void> {
  res.setHeader("Cache-Control", "no-store");
  res.json({ product: await catalog.getProductBySlug(String(req.params.slug)) });
}

// 1h fresh + a day of stale-while-revalidate for unversioned image URLs;
// versioned (?v=...) URLs are cache-busted by updatedAt and safe as immutable.
const IMAGE_CACHE = "public, max-age=3600, stale-while-revalidate=86400";
const IMMUTABLE_IMAGE_CACHE = "public, max-age=31536000, immutable";

function imageCacheHeader(req: Request): string {
  return typeof req.query.v === "string" && req.query.v.trim().length > 0
    ? IMMUTABLE_IMAGE_CACHE
    : IMAGE_CACHE;
}

export async function productImage(req: Request, res: Response): Promise<void> {
  res.setHeader("Cache-Control", "private, no-store");
  const { data, mimeType } = await catalog.getProductImage(String(req.params.id));
  res.setHeader("Content-Type", mimeType);
  res.setHeader("Cache-Control", imageCacheHeader(req));
  res.send(data);
}

export async function galleryImage(req: Request, res: Response): Promise<void> {
  res.setHeader("Cache-Control", "private, no-store");
  const { data, mimeType } = await catalog.getGalleryImage(String(req.params.id));
  res.setHeader("Content-Type", mimeType);
  res.setHeader("Cache-Control", imageCacheHeader(req));
  res.send(data);
}

export async function submitReview(req: Request, res: Response): Promise<void> {
  const { rating, comment } = req.body as SubmitReviewInput;
  res
    .status(201)
    .json(await catalog.submitReview(req.user!.id, String(req.params.id), rating, comment));
}
