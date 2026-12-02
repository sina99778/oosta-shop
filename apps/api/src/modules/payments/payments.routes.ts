// Public payment-verification routes.
// - `/verify`: handles ZarinPal/mock callback from the frontend callback page.
// - `/digipay/callback`: handles direct POST/GET return from DigiPay UPG, verifies & delivers, and redirects.

import { Router } from "express";
import { env } from "../../config/env";
import { validate } from "../../middleware/validate";
import { verifyPaymentSchema } from "../orders/orders.schemas";
import * as orders from "../orders/orders.service";
import { verifyPayment, paymentConfig } from "../orders/orders.controller";
import type { SupplierCheckout } from "../suppliers/checkout";

export const paymentsRouter = Router();

// Public: which payment methods the storefront should offer (+ card details).
paymentsRouter.get("/config", paymentConfig);
paymentsRouter.post("/verify", validate({ body: verifyPaymentSchema }), verifyPayment);

function callbackField(req: import("express").Request, key: string): string {
  const fromBody = req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>)[key] : undefined;
  if (typeof fromBody === "string" && fromBody.trim()) return fromBody.trim();
  const fromQuery = req.query[key];
  if (typeof fromQuery === "string" && fromQuery.trim()) return fromQuery.trim();
  return "";
}

paymentsRouter.all("/digipay/callback", async (req, res) => {
  const base = env.WEB_BASE_URL.replace(/\/$/, "");
  const providerId = callbackField(req, "providerId");
  const trackingCode = callbackField(req, "trackingCode");
  const typeRaw = callbackField(req, "type");
  const result = callbackField(req, "result");
  const checkout = req.app.locals.supplierCheckout as SupplierCheckout;
  if (!providerId) {
    res.redirect(303, `${base}/fa/checkout/cancel`);
    return;
  }
  try {
    const outcome = await orders.handleDigipayCallback({
      providerId,
      trackingCode,
      type: typeRaw ? Number(typeRaw) : NaN,
      result,
      supplierCheckout: checkout,
    });
    if (outcome.status === "failed") {
      res.redirect(303, `${base}/fa/checkout/cancel`);
      return;
    }
    res.redirect(303, `${base}/fa/dashboard/orders/${encodeURIComponent(outcome.orderId)}`);
  } catch {
    res.redirect(303, `${base}/fa/dashboard/orders/${encodeURIComponent(providerId)}`);
  }
});
