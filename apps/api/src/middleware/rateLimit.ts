// Rate limiters (express-rate-limit v8). A permissive global limiter is applied to
// every request; a stricter limiter is exported for sensitive auth endpoints (Phase 3).

import { timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import rateLimit from "express-rate-limit";
import { env } from "../config/env";

function isInternalRenderRequest(req: Request): boolean {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  const secret = process.env.INTERNAL_RENDER_SECRET?.trim() || env.INTERNAL_RENDER_SECRET;
  if (!secret || secret.length < 16) return false;
  const header = req.header("x-internal-render")?.trim();
  if (!header) return false;
  const actual = Buffer.from(header);
  const expected = Buffer.from(secret);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export const globalRateLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  limit: 120,
  skip: isInternalRenderRequest,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    error: { code: "RATE_LIMITED", message: "Too many requests, please slow down." },
  },
});

export function createAuthRateLimiter() {
  return rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    limit: 10,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: {
      error: { code: "RATE_LIMITED", message: "Too many attempts, please try again later." },
    },
  });
}

export const authRateLimiter = createAuthRateLimiter();
