import { z } from "zod";
import { HARD_MAX_RESELLER_DISCOUNT, resellerTierSchema } from "./reseller.config";

const optionalNote = (max: number) =>
  z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? null : v),
    z.string().trim().max(max).nullable().optional(),
  );

export const createTopupSchema = z.object({
  amountToman: z.coerce.number().int().min(10_000).max(500_000_000),
  method: z.enum(["online", "paystar", "digipay", "card_to_card"]),
  cellNumber: z.string().trim().max(32).optional(),
});

export const topupIdParamsSchema = z.object({
  id: z.string().trim().min(1).max(64),
});

export const resellerUserParamsSchema = z.object({
  userId: z.string().trim().min(1).max(64),
});

export const uploadTopupReceiptSchema = z.object({
  reference: z.string().trim().max(100).optional(),
});

export const reviewTopupSchema = z.object({
  note: optionalNote(500),
});

export const updateResellerConfigSchema = z
  .object({
    enabled: z.boolean().optional(),
    minTopupToman: z.coerce.number().int().min(10_000).max(500_000_000).optional(),
    maxDiscountPercent: z.coerce
      .number()
      .int()
      .min(1)
      .max(HARD_MAX_RESELLER_DISCOUNT)
      .optional(),
    tiers: z.array(resellerTierSchema).min(1).max(5).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, "No fields to update");

export const adminUpdateResellerUserSchema = z
  .object({
    resellerEnabled: z.boolean().optional(),
    resellerDiscountOverride: z
      .preprocess(
        (v) => (v === "" || v === null ? null : v),
        z.coerce.number().int().min(0).max(HARD_MAX_RESELLER_DISCOUNT).nullable(),
      )
      .optional(),
    walletAdjustToman: z.coerce.number().int().min(-500_000_000).max(500_000_000).optional(),
    note: optionalNote(300),
  })
  .refine((data) => Object.keys(data).length > 0, "No fields to update");

export type CreateTopupInput = z.infer<typeof createTopupSchema>;
export type UpdateResellerConfigInput = z.infer<typeof updateResellerConfigSchema>;
export type AdminUpdateResellerUserInput = z.infer<typeof adminUpdateResellerUserSchema>;
