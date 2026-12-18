// Public catalog routes. NOTE: /products/bestselling is declared before
// /products/:slug so the literal path is matched first.

import { readAiHistory } from "./ai-history";
import { Router } from "express";
import { validate } from "../../middleware/validate";
import { authenticate, requireRole } from "../../middleware/auth";
import { createWriteRateLimiter } from "../../middleware/rateLimit";
import {
  bestsellingQuery,
  compareProductsQuery,
  listProductsQuery,
  productParamsSchema,
  reviewParamsSchema,
  submitReviewSchema,
} from "./catalog.schemas";
import {
  bestselling,
  compareProducts,
  galleryImage,
  listCategories,
  listProducts,
  productBySlug,
  productImage,
  productPrices,
  submitReview,
} from "./catalog.controller";

export const catalogRouter = Router();

catalogRouter.get("/ai-price-history",async (_req,res)=>{
 res.set("Cache-Control","public, max-age=300");
 res.json({days:await readAiHistory()});
});
catalogRouter.get("/categories", listCategories);
catalogRouter.get("/products", validate({ query: listProductsQuery }), listProducts);
catalogRouter.get("/products/compare", validate({ query: compareProductsQuery }), compareProducts);
catalogRouter.get("/products/bestselling", validate({ query: bestsellingQuery }), bestselling);
// Two-segment paths — declared before /products/:slug.
catalogRouter.get("/products/:id/image", productImage);
catalogRouter.get("/products/:slug/prices", validate({ params: productParamsSchema }), productPrices);
catalogRouter.get("/product-images/:id", galleryImage);
// Authenticated buyers can leave a star rating + review (held for admin approval).
catalogRouter.post(
  "/products/:id/reviews",
  authenticate,
  requireRole("USER"),
  createWriteRateLimiter(10, 15 * 60 * 1000),
  validate({ params: reviewParamsSchema, body: submitReviewSchema }),
  submitReview,
);
catalogRouter.get("/products/:slug", validate({ params: productParamsSchema }), productBySlug);
