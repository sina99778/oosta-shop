import { z } from "zod";
import { CustomInvoiceStatus } from "@prisma/client";

const optionalTrimmed = (max: number) =>
  z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? null : v),
    z.string().trim().max(max).nullable().optional(),
  );

const optionalHttpUrl = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z
    .string()
    .trim()
    .max(500)
    .refine((value) => {
      try {
        const parsed = new URL(value);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
      } catch {
        return false;
      }
    }, "URL must start with http:// or https://")
    .nullable()
    .optional(),
);

export const createInvoiceSchema = z
  .object({
    title: z.string().trim().min(3, "Title is too short").max(160),
    overrideReason: z.string().trim().min(5).max(200).optional(),
    amountToman: z.number().int().min(1000).max(500_000_000),
    description: optionalTrimmed(2000),
    targetSiteUrl: optionalHttpUrl,
    foreignCurrency: z.preprocess(
      (v) => (v === "" ? null : v),
      z.enum(["USD", "EUR"]).nullable().optional(),
    ),
    foreignAmount: z.preprocess(
      (v) => (v === "" || v === null || v === undefined ? null : v),
      z.number().finite().positive().max(100_000).refine(v => /^\d+(?:\.\d{1,2})?$/.test(String(v))).nullable().optional(),
    ),
    customerName: optionalTrimmed(120),
    customerContact: optionalTrimmed(160),
    userId: optionalTrimmed(64),
    expiresInHours: z.preprocess(
      (v) => (v === "" || v === null || v === undefined ? null : v),
      z.coerce.number().int().min(1).max(720).nullable().optional(),
    ),
  })
  .refine(
    (data) =>
      (data.foreignCurrency == null && data.foreignAmount == null) ||
      (data.foreignCurrency != null && data.foreignAmount != null),
    {
      message: "Both foreignCurrency and foreignAmount must be provided together",
      path: ["foreignAmount"],
    },
  );

export const invoiceCodeParamsSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^INV-[A-Z0-9]{6,16}$/, "Invalid invoice code"),
});

export const invoiceIdParamsSchema = z.object({
  id: z.string().trim().min(1).max(64),
});

export const invoiceReceiptParamsSchema = z.object({
  id: z.string().trim().min(1).max(64),
  receiptId: z.string().trim().min(1).max(64),
});

export const payInvoiceSchema = z.object({
  method: z.enum(["online", "paystar", "digipay", "card_to_card"]),
  token: z.string().trim().min(1).max(128).optional(),
  cellNumber: z.string().trim().max(32).optional(),
});

export const uploadInvoiceReceiptSchema = z.object({
  reference: z.string().trim().max(100).optional(),
  token: z.string().trim().min(1).max(128).optional(),
});

export const reviewInvoiceReceiptSchema = z.object({
  note: optionalTrimmed(500),
});

export const completeInvoiceSchema = z.object({
  fulfillmentNote: optionalTrimmed(1000),
});

export const adminInvoicesQuerySchema = z.object({
  status: z.nativeEnum(CustomInvoiceStatus).optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

export type CreateInvoiceInput = z.infer<typeof createInvoiceSchema>;
export type PayInvoiceInput = z.infer<typeof payInvoiceSchema>;
export type AdminInvoicesQuery = z.infer<typeof adminInvoicesQuerySchema>;
