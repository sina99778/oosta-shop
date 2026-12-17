// Zod schemas for order creation and payment verification.

import { z } from "zod";

export const createOrderSchema = z.object({
  items: z
    .array(
      z.object({
        planId: z.string().min(1),
        quantity: z.coerce.number().int().min(1).max(10),
      }),
    )
    .min(1, "At least one item is required")
    .max(20),
  // "online" → payment gateway (Zarinpal/mock); "digipay" → DigiPay UPG; "card_to_card" → manual transfer.
  method: z.enum(["online", "digipay", "card_to_card"]).default("online"),
});

// Optional note the buyer can attach to a card-to-card receipt (tracking no, last 4, etc.).
export const uploadReceiptSchema = z.object({
  reference: z.string().max(200).optional(),
});

export const verifyPaymentSchema = z.object({
  authority: z.string().min(1),
  status: z.string().min(1), // "OK" on success, otherwise treated as failure/cancel
});

// Order history page. Without a cursor it starts from the newest order.
export const listOrdersQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(80).optional(),
  reference: z.string().regex(/^[a-z0-9]{8}$/i).optional(),
});

export const orderParamsSchema = z.object({
  id: z.string().min(1),
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>;
export type ListOrdersQuery = z.infer<typeof listOrdersQuerySchema>;
export type VerifyPaymentInput = z.infer<typeof verifyPaymentSchema>;
