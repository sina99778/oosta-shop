// HTTP handlers for orders + payment verification.

import type { Request, Response } from "express";
import * as orders from "./orders.service";
import * as customInvoices from "../invoices/invoices.service";
import * as reseller from "../reseller/reseller.service";
import { AppError } from "../../utils/httpError";
import { env } from "../../config/env";
import { cancelOnlineOrder } from "./online-session";
import type { CreateOrderInput, ListOrdersQuery, VerifyPaymentInput } from "./orders.schemas";
import type { SupplierCheckout } from "../suppliers/checkout";

export async function createOrder(req: Request, res: Response): Promise<void> {
  // Gateway payments started here had no stock hold or payment recovery; they go
  // through cart checkout. Card-to-card (receipt/Blu) orders remain supported.
  if (
    (req.body as CreateOrderInput).method !== "card_to_card" &&
    !(env.LEGACY_DIRECT_ONLINE_ORDERS && !env.isProduction)
  )
    throw new AppError(410, "USE_CART_CHECKOUT", "Online orders are placed through the cart");
  const result = await orders.createOrder(req.user!.id, req.body as CreateOrderInput);
  res.status(201).json(result);
}

export async function listMyOrders(req: Request, res: Response): Promise<void> {
  const query = (res.locals.query ?? {}) as ListOrdersQuery;
  res.json(await orders.listOrders(req.user!.id, query));
}

export async function getOrder(req: Request, res: Response): Promise<void> {
  res.json({ order: await orders.getOrderDetail(req.user!.id, String(req.params.id)) });
}

export async function cancelOrder(req: Request, res: Response): Promise<void> {
  res.json(await cancelOnlineOrder(req.user!.id, String(req.params.id)));
}

export async function verifyPayment(req: Request, res: Response): Promise<void> {
  const { authority, status } = req.body as VerifyPaymentInput;
  const checkout = req.app.locals.supplierCheckout as SupplierCheckout;
  const supplier = await checkout.verify(authority, status);
  if (supplier) {
    res.json(supplier);
    return;
  }
  const customInvoice = await customInvoices.verifyInvoicePayment(authority, status);
  if (customInvoice) {
    res.json(customInvoice);
    return;
  }
  const walletTopup = await reseller.verifyTopupPayment(authority, status);
  if (walletTopup) {
    res.json(walletTopup);
    return;
  }
  res.json(await orders.verifyAndDeliver(authority, status));
}

export async function uploadReceipt(req: Request, res: Response): Promise<void> {
  const reference = typeof req.body?.reference === "string" ? req.body.reference : undefined;
  const result = await orders.uploadReceipt(
    req.user!.id,
    String(req.params.id),
    req.file ? { buffer: req.file.buffer, mimetype: req.file.mimetype } : undefined,
    reference,
  );
  res.status(201).json(result);
}

export async function paymentConfig(_req: Request, res: Response): Promise<void> {
  res.json(await orders.getPaymentConfig());
}
