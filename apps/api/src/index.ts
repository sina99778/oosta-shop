// API entry point. Loads environment variables first (dotenv), then boots the
// HTTP server with graceful shutdown.

import "dotenv/config";
import { snapshotAiPrices } from "./modules/catalog/ai-history";
import { startFxRefresh } from "./modules/suppliers/fx.service";
import { startCatalogRefresh } from "./modules/suppliers/suppliers.service";
import { config as loadDotenv } from "dotenv";
import { env } from "./config/env";
import { createApp } from "./app";
import { prisma } from "./lib/prisma";
import { notifyAdmin, startBot, stopBot } from "./bot";
import { startOrderMail } from "./lib/mailer";
import { releaseExpiredCart } from "./modules/orders/cart-state";
import { reconcileOnlineCartPayments } from "./modules/orders/cart-payment-recovery";
import { reconcileOnlinePayables } from "./modules/payments/payable-recovery";
import { startStockAlerts } from "./modules/auth/stock-alerts";
import { startAutoListing } from "./modules/suppliers/auto-listing";

// Explicit server-owned path only; never supplied through an HTTP request.
if (process.env.SUPPLIER_CREDENTIALS_FILE) {
  const loaded = loadDotenv({ path: process.env.SUPPLIER_CREDENTIALS_FILE, override: false });
  if (loaded.error) throw new Error("Supplier credential file could not be loaded");
}

const stopCatalogRefresh = startCatalogRefresh();
const stopFxRefresh = startFxRefresh();
const app = createApp();
const stopSupplierCheckout = app.locals.supplierCheckout.start();
const stopOrderMail = startOrderMail();
const stopStockAlerts = startStockAlerts();
const stopAutoListing = startAutoListing((text) => notifyAdmin(text));
const observePrices = () => void snapshotAiPrices().catch(() => console.error("[catalog] price snapshot failed"));
const firstObservation = setTimeout(observePrices, 30000).unref();
const priceTimer = setInterval(observePrices, 3600000).unref();
const cartExpiry = setInterval(() => {
  void releaseExpiredCart().catch(() => console.error("[cart] expiry sweep failed"));
  void reconcileOnlineCartPayments(new Date(), app.locals.supplierCheckout.verify).catch(() =>
    console.error("[cart] payment sweep failed"),
  );
  void reconcileOnlinePayables().catch(() =>
    console.error("[payables] payment sweep failed"),
  );
}, 60000);
cartExpiry.unref();

const server = app.listen(env.API_PORT, () => {
  console.log(`[oosta-api] listening on http://localhost:${env.API_PORT} (${env.NODE_ENV})`);
});

// Start the Telegram admin bot (no-op unless TELEGRAM_BOT_TOKEN + TELEGRAM_ADMIN_ID are set).
startBot();

async function shutdown(signal: string): Promise<void> {
  console.log(`\n[oosta-api] ${signal} received — shutting down...`);
  stopCatalogRefresh();
  stopFxRefresh();
  stopSupplierCheckout();
  stopOrderMail();
  stopStockAlerts();
  stopAutoListing();
  clearInterval(cartExpiry);
  clearTimeout(firstObservation);
  clearInterval(priceTimer);
  // Stop polling first so Telegram does not hand updates to a closing process.
  await Promise.resolve()
    .then(() => stopBot())
    .catch(() => console.error("[telegram] stop failed"));
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await prisma.$disconnect();
  console.log("[oosta-api] shutdown complete");
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
