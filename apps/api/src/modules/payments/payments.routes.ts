// Public payment-verification routes.
// - `/verify`: handles ZarinPal/mock callback from the frontend callback page.
// - `/digipay/callback`: handles direct POST/GET return from DigiPay UPG, verifies & delivers, and redirects.
// - `/paystar/callback`: records PayStar's return, verifies at once (10-minute window), and redirects.

import { Router } from "express";
import multer from "multer";
import { env } from "../../config/env";
import { validate } from "../../middleware/validate";
import { AppError } from "../../utils/httpError";
import { verifyPaymentSchema } from "../orders/orders.schemas";
import * as orders from "../orders/orders.service";
import * as customInvoices from "../invoices/invoices.service";
import * as reseller from "../reseller/reseller.service";
import { verifyPayment, paymentConfig } from "../orders/orders.controller";
import type { SupplierCheckout } from "../suppliers/checkout";
import { isPaystarRefNum, recordPaystarReturn } from "./paystar";

export const paymentsRouter = Router();

// Public: which payment methods the storefront should offer (+ card details).
paymentsRouter.get("/config", paymentConfig);
paymentsRouter.post("/verify", validate({ body: verifyPaymentSchema }), verifyPayment);

function callbackField(req: import("express").Request, key: string): string {
  const fromBody =
    req.body && typeof req.body === "object"
      ? (req.body as Record<string, unknown>)[key]
      : undefined;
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
  } catch (error) {
    // No DigiPay order with this id: nothing to show. Otherwise the outcome is unknown and
    // the order page shows its pending state.
    if (error instanceof AppError && error.code === "NOT_FOUND") {
      try {
        const invoiceOutcome = await customInvoices.handleInvoiceDigipayCallback({
          providerId,
          trackingCode,
          type: typeRaw ? Number(typeRaw) : NaN,
          result,
        });
        if (invoiceOutcome.status === "failed") {
          res.redirect(303, `${base}/fa/checkout/cancel`);
          return;
        }
        res.redirect(
          303,
          `${base}/fa/invoice/${encodeURIComponent(invoiceOutcome.invoiceCode)}?t=${encodeURIComponent(invoiceOutcome.invoiceToken)}`,
        );
        return;
      } catch (invoiceError) {
        if (invoiceError instanceof AppError && invoiceError.code === "NOT_FOUND") {
          try {
            const topupOutcome = await reseller.handleTopupDigipayCallback({
              providerId,
              trackingCode,
              type: typeRaw ? Number(typeRaw) : NaN,
              result,
            });
            if (topupOutcome.status === "failed") {
              res.redirect(303, `${base}/fa/checkout/cancel`);
              return;
            }
            res.redirect(303, `${base}/fa/dashboard/reseller?topup=paid`);
            return;
          } catch (topupError) {
            if (topupError instanceof AppError && topupError.code === "NOT_FOUND") {
              res.redirect(303, `${base}/fa/checkout/cancel`);
              return;
            }
          }
          res.redirect(303, `${base}/fa/checkout/cancel`);
          return;
        }
      }
      res.redirect(303, `${base}/fa/checkout/cancel`);
      return;
    }
    res.redirect(303, `${base}/fa/dashboard/orders/${encodeURIComponent(providerId)}`);
  }
});

// PayStar posts its return as form data by default (urlencoded is parsed app-wide; this
// accepts multipart too). Text fields only, no files.
const paystarForm = multer({ limits: { fields: 20, fieldSize: 512, files: 0, parts: 20 } }).none();

paymentsRouter.all("/paystar/callback", paystarForm, async (req, res) => {
  const base = env.WEB_BASE_URL.replace(/\/$/, "");
  const cancel = () => res.redirect(303, `${base}/fa/checkout/cancel`);
  const refNum = callbackField(req, "ref_num");
  if (!isPaystarRefNum(refNum)) {
    cancel();
    return;
  }
  const status = callbackField(req, "status") === "1" ? "OK" : "NOK";
  let orderId: string | null = null;
  try {
    orderId = await recordPaystarReturn({
      refNum,
      orderId: callbackField(req, "order_id"),
      status: callbackField(req, "status"),
      cardNumber: callbackField(req, "card_number"),
      trackingCode: callbackField(req, "tracking_code"),
      transactionId: callbackField(req, "transaction_id"),
    });
    if (!orderId) {
      const invoiceOutcome = await customInvoices.handleInvoicePaystarCallback({
        refNum,
        orderId: callbackField(req, "order_id"),
        status: callbackField(req, "status"),
        cardNumber: callbackField(req, "card_number"),
        trackingCode: callbackField(req, "tracking_code"),
        transactionId: callbackField(req, "transaction_id"),
      });
      if (invoiceOutcome) {
        if (invoiceOutcome.status === "failed") {
          cancel();
          return;
        }
        res.redirect(
          303,
          `${base}/fa/invoice/${encodeURIComponent(invoiceOutcome.invoiceCode)}?t=${encodeURIComponent(invoiceOutcome.invoiceToken)}`,
        );
        return;
      }
      const topupOutcome = await reseller.handleTopupPaystarCallback({
        refNum,
        orderId: callbackField(req, "order_id"),
        status: callbackField(req, "status"),
        cardNumber: callbackField(req, "card_number"),
        trackingCode: callbackField(req, "tracking_code"),
        transactionId: callbackField(req, "transaction_id"),
      });
      if (!topupOutcome || topupOutcome.status === "failed") {
        cancel();
        return;
      }
      res.redirect(303, `${base}/fa/dashboard/reseller?topup=paid`);
      return;
    }
    const checkout = req.app.locals.supplierCheckout as SupplierCheckout;
    const outcome =
      (await checkout.verify(refNum, status)) ?? (await orders.verifyAndDeliver(refNum, status));
    if (outcome.status === "failed") {
      cancel();
      return;
    }
    res.redirect(303, `${base}/fa/dashboard/orders/${encodeURIComponent(outcome.orderId)}`);
  } catch {
    // Unknown outcome: the order page shows the pending state and the recovery job settles it.
    if (orderId) res.redirect(303, `${base}/fa/dashboard/orders/${encodeURIComponent(orderId)}`);
    else cancel();
  }
});

// SnappPay redirects back as an HTTP POST form containing transactionId, state (OK/FAILED), and amount.
paymentsRouter.all("/snapppay/callback", paystarForm, async (req, res) => {
  const base = env.WEB_BASE_URL.replace(/\/$/, "");
  const transactionId = callbackField(req, "transactionId");
  const state = callbackField(req, "state");
  const amountRaw = callbackField(req, "amount");
  const parsedAmount = amountRaw && /^\d+$/.test(amountRaw) ? Number(amountRaw) : undefined;
  if (!transactionId || !state) {
    res.redirect(303, `${base}/fa/checkout/cancel`);
    return;
  }
  try {
    const outcome = await orders.handleSnappPayCallback({
      transactionId,
      state,
      ...(parsedAmount !== undefined ? { amount: parsedAmount } : {}),
    });
    if (outcome.status === "failed") {
      res.redirect(303, `${base}/fa/checkout/cancel`);
      return;
    }
    res.redirect(303, `${base}/fa/dashboard/orders/${encodeURIComponent(outcome.orderId)}`);
  } catch (error) {
    // Unknown outcome (gateway or database error mid-settle): the customer may already be
    // charged. Show the order page, which reports its real state, and let the recovery job
    // finish it. Only a transactionId no order owns goes to the cancel page.
    const orderId =
      error instanceof AppError && error.code === "NOT_FOUND"
        ? null
        : await orders.findSnappPayOrderId(transactionId).catch(() => null);
    if (orderId) res.redirect(303, `${base}/fa/dashboard/orders/${encodeURIComponent(orderId)}`);
    else res.redirect(303, `${base}/fa/checkout/cancel`);
  }
});
