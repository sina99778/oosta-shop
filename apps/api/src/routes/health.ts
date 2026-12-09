// Health endpoints: liveness (process is up) and readiness (database reachable).

import { Router, type Request } from "express";
import { env } from "../config/env";
import { prisma } from "../lib/prisma";
import { isInternalRenderRequest } from "../middleware/rateLimit";
import { supplierEndpoints } from "../modules/suppliers/catalog";
import { fxStatus } from "../modules/suppliers/fx.service";
import { catalogs, countChangedMappings } from "../modules/suppliers/suppliers.service";
import { supplierIds } from "../modules/suppliers/variant";
import { AppError } from "../utils/httpError";

function isInternalHealthRequest(req: Request): boolean {
  if (isInternalRenderRequest(req)) return true;
  const ip = req.ip || "";
  return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
}

export const healthRouter = Router();

healthRouter.get("/", (_req, res) => {
  res.json({
    status: "ok",
    timestamp: new Date().toISOString(),
  });
});

healthRouter.get("/db", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    throw new AppError(503, "DB_UNAVAILABLE", "Database is not reachable");
  }
  res.json({ status: "ok", database: "connected" });
});

healthRouter.get("/ready", async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    throw new AppError(503, "DB_UNAVAILABLE", "Database is not reachable");
  }
  const now = Date.now();
  const [fx, allCatalogs] = await Promise.all([fxStatus(), catalogs()]);
  const fxAgeSeconds = fx.snapshot ? Math.max(0, Math.round((now - Date.parse(fx.snapshot.fetchedAt)) / 1000)) : null;
  const configuredIds = supplierIds.filter(
    (id) => !!(process.env[supplierEndpoints[id].env] ?? "").trim(),
  );
  let staleCount = 0;
  let maxAgeSeconds = 0;
  for (const id of configuredIds) {
    const snap = allCatalogs.get(id);
    const ageSec = snap ? Math.max(0, Math.round((now - Date.parse(snap.fetchedAt)) / 1000)) : null;
    if (ageSec === null || ageSec > 120) staleCount++;
    if (ageSec !== null && ageSec > maxAgeSeconds) maxAgeSeconds = ageSec;
  }
  const fxDegraded =
    fx.blocked ||
    (fx.configured && (fxAgeSeconds === null || fxAgeSeconds > 10 * 3600)) ||
    (fx.lastError !== null && fxAgeSeconds !== null && fxAgeSeconds > 6 * 3600);
  const status = fxDegraded || (env.isProduction && staleCount > 0) ? "degraded" : "ok";
  if (!isInternalHealthRequest(req)) {
    res.json({ status });
    return;
  }
  const changedMappings = await countChangedMappings(allCatalogs);
  res.json({
    status,
    database: "connected",
    fx: {
      configured: fx.configured,
      blocked: fx.blocked,
      lastError: fx.lastError,
      ageSeconds: fxAgeSeconds,
    },
    suppliers: {
      configuredCount: configuredIds.length,
      staleCount,
      maxAgeSeconds: configuredIds.length ? maxAgeSeconds : null,
      changedMappings,
    },
  });
});
