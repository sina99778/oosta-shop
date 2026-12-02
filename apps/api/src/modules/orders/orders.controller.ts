// HTTP handlers for orders + payment verification.

import type { Request, Response } from "express";
import * as orders from "./orders.service";
import { cancelPendingOnlineOrder } from "./cart-state";
import type { CreateOrderInput, VerifyPaymentInput } from "./orders.schemas";
import type { SupplierCheckout } from "../suppliers/checkout";

export async function createOrder(req: Request, res: Response): Promise<void> {
  const result = await orders.createOrder(req.user!.id, req.body as CreateOrderInput);
  res.status(201).json(result);
}

export async function listMyOrders(req: Request, res: Response): Promise<void> {
  res.json({ orders: await orders.listOrders(req.user!.id) });
}

export async function getOrder(req: Request, res: Response): Promise<void> {
  res.json({ order: await orders.getOrderDetail(req.user!.id, String(req.params.id)) });
}

export async function cancelOrder(req: Request, res: Response): Promise<void> {
  res.json(await cancelPendingOnlineOrder(req.user!.id, String(req.params.id)));
}

export async function verifyPayment(req: Request, res: Response): Promise<void> {
  const { authority, status } = req.body as VerifyPaymentInput;
  const checkout = req.app.locals.supplierCheckout as SupplierCheckout;
  const supplier = await checkout.verify(authority, status);
  if (supplier) {
    res.json(supplier);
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
