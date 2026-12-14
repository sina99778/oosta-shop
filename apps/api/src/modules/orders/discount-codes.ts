import { Prisma } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { auditActorFromReq, writeAuditLog } from "../../lib/audit";
import { prisma } from "../../lib/prisma";
import { validate } from "../../middleware/validate";
import { AppError } from "../../utils/httpError";

type DiscountDb = Pick<Prisma.TransactionClient, "discountCode" | "discountRedemption" | "$queryRaw">;

type DiscountCodeRow = {
  id: string;
  percent: number;
  isActive: boolean;
  maxUses: number | null;
  usedCount: number;
  perUserLimit: number;
  expiresAt: Date | null;
};

function assertDiscountAvailable(row: DiscountCodeRow, userUsedCount: number): void {
  if (!row.isActive || (row.expiresAt && row.expiresAt.getTime() <= Date.now())) {
    throw new AppError(400, "INVALID_DISCOUNT_CODE", "Discount code is invalid or expired");
  }
  if (row.maxUses !== null && row.usedCount >= row.maxUses) {
    throw new AppError(400, "DISCOUNT_CODE_EXHAUSTED", "Discount code usage limit reached");
  }
  if (userUsedCount >= row.perUserLimit) {
    throw new AppError(400, "DISCOUNT_CODE_USED", "You have already used this discount code");
  }
}

async function lockDiscountCode(tx: DiscountDb, code: string) {
  const rows = await tx.$queryRaw<DiscountCodeRow[]>`
    SELECT id, percent, "isActive", "maxUses", "usedCount", "perUserLimit", "expiresAt"
    FROM discount_codes
    WHERE code = ${code}
    FOR UPDATE`;
  return rows[0];
}

export async function lookupDbDiscountPercent(
  db: DiscountDb,
  userId: string,
  code: string,
  maxPercent: number,
  lockForCheckout = false,
): Promise<number | null> {
  const row = lockForCheckout
    ? await lockDiscountCode(db, code)
    : await db.discountCode.findUnique({ where: { code } });
  if (!row) return null;
  const userUsedCount = await db.discountRedemption.count({
    where: { discountCodeId: row.id, userId },
  });
  assertDiscountAvailable(row, userUsedCount);
  return Math.min(row.percent, maxPercent);
}

export async function claimDbDiscountCode(
  tx: Prisma.TransactionClient,
  params: { code: string; userId: string; orderId: string },
): Promise<void> {
  const row = await lockDiscountCode(tx, params.code);
  if (!row) return;

  const userUsedCount = await tx.discountRedemption.count({
    where: { discountCodeId: row.id, userId: params.userId },
  });
  assertDiscountAvailable(row, userUsedCount);

  await tx.discountCode.update({
    where: { id: row.id },
    data: { usedCount: { increment: 1 } },
  });
  await tx.discountRedemption.create({
    data: {
      discountCodeId: row.id,
      userId: params.userId,
      orderId: params.orderId,
    },
  });
}

export async function releaseOrderDiscountRedemptions(
  tx: Prisma.TransactionClient,
  orderIds: string[],
): Promise<void> {
  if (!orderIds.length) return;
  const redemptions = await tx.discountRedemption.findMany({
    where: { orderId: { in: orderIds } },
    select: { id: true, discountCodeId: true },
  });
  if (!redemptions.length) return;

  await tx.discountRedemption.deleteMany({
    where: { id: { in: redemptions.map((r) => r.id) } },
  });

  const counts = new Map<string, number>();
  for (const row of redemptions) {
    counts.set(row.discountCodeId, (counts.get(row.discountCodeId) ?? 0) + 1);
  }
  for (const [discountCodeId, count] of counts) {
    await tx.$executeRaw`
      UPDATE discount_codes
      SET "usedCount" = GREATEST(0, "usedCount" - ${count})
      WHERE id = ${discountCodeId}`;
  }
}

const idParamSchema = z
  .object({ id: z.string().trim().min(1).max(64) })
  .strict();

const createDiscountCodeSchema = z
  .object({
    code: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_-]{3,40}$/, "Code must be 3-40 alphanumeric, dash or underscore chars"),
    percent: z.coerce.number().int().min(1).max(90),
    maxUses: z.coerce.number().int().min(1).max(1_000_000).nullable().optional(),
    perUserLimit: z.coerce.number().int().min(1).max(100).default(1),
    expiresAt: z.iso.datetime().nullable().optional(),
    isActive: z.boolean().default(true),
    note: z.string().trim().max(200).nullable().optional(),
  })
  .strict();

const updateDiscountCodeSchema = z
  .object({
    percent: z.coerce.number().int().min(1).max(90).optional(),
    maxUses: z.coerce.number().int().min(1).max(1_000_000).nullable().optional(),
    perUserLimit: z.coerce.number().int().min(1).max(100).optional(),
    expiresAt: z.iso.datetime().nullable().optional(),
    isActive: z.boolean().optional(),
    note: z.string().trim().max(200).nullable().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "At least one field must be updated");

function serializeDiscountCode(row: {
  id: string;
  code: string;
  percent: number;
  maxUses: number | null;
  usedCount: number;
  perUserLimit: number;
  expiresAt: Date | null;
  isActive: boolean;
  note: string | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: row.id,
    code: row.code,
    percent: row.percent,
    maxUses: row.maxUses,
    usedCount: row.usedCount,
    perUserLimit: row.perUserLimit,
    expiresAt: row.expiresAt,
    isActive: row.isActive,
    note: row.note,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export const discountCodesAdminRouter = Router();

discountCodesAdminRouter.get("/", async (_req, res) => {
  const rows = await prisma.discountCode.findMany({
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  res.json({ discountCodes: rows.map(serializeDiscountCode) });
});

discountCodesAdminRouter.post(
  "/",
  validate({ body: createDiscountCodeSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof createDiscountCodeSchema>;
    const actor = auditActorFromReq(req);
    try {
      const created = await prisma.$transaction(async (tx) => {
        const row = await tx.discountCode.create({
          data: {
            code: body.code,
            percent: body.percent,
            maxUses: body.maxUses ?? null,
            perUserLimit: body.perUserLimit,
            expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
            isActive: body.isActive,
            note: body.note ?? null,
          },
        });
        await writeAuditLog(tx, {
          actor,
          action: "discount_code.create",
          entityType: "discount_code",
          entityId: row.id,
          after: {
            code: row.code,
            percent: row.percent,
            maxUses: row.maxUses,
            perUserLimit: row.perUserLimit,
            expiresAt: row.expiresAt?.toISOString() ?? null,
            isActive: row.isActive,
          },
        });
        return row;
      });
      res.status(201).json({ discountCode: serializeDiscountCode(created) });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new AppError(409, "DISCOUNT_CODE_EXISTS", "Discount code already exists");
      }
      throw error;
    }
  },
);

discountCodesAdminRouter.patch(
  "/:id",
  validate({ params: idParamSchema, body: updateDiscountCodeSchema }),
  async (req, res) => {
    const id = String(req.params.id);
    const body = req.body as z.infer<typeof updateDiscountCodeSchema>;
    const actor = auditActorFromReq(req);
    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.discountCode.findUnique({ where: { id } });
      if (!existing) throw new AppError(404, "NOT_FOUND", "Discount code not found");
      const row = await tx.discountCode.update({
        where: { id },
        data: {
          ...(body.percent !== undefined ? { percent: body.percent } : {}),
          ...(body.maxUses !== undefined ? { maxUses: body.maxUses } : {}),
          ...(body.perUserLimit !== undefined ? { perUserLimit: body.perUserLimit } : {}),
          ...(body.expiresAt !== undefined
            ? { expiresAt: body.expiresAt ? new Date(body.expiresAt) : null }
            : {}),
          ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
          ...(body.note !== undefined ? { note: body.note } : {}),
        },
      });
      await writeAuditLog(tx, {
        actor,
        action: "discount_code.update",
        entityType: "discount_code",
        entityId: row.id,
        before: {
          percent: existing.percent,
          maxUses: existing.maxUses,
          perUserLimit: existing.perUserLimit,
          expiresAt: existing.expiresAt?.toISOString() ?? null,
          isActive: existing.isActive,
        },
        after: {
          percent: row.percent,
          maxUses: row.maxUses,
          perUserLimit: row.perUserLimit,
          expiresAt: row.expiresAt?.toISOString() ?? null,
          isActive: row.isActive,
        },
      });
      return row;
    });
    res.json({ discountCode: serializeDiscountCode(updated) });
  },
);

discountCodesAdminRouter.delete(
  "/:id",
  validate({ params: idParamSchema }),
  async (req, res) => {
    const id = String(req.params.id);
    const actor = auditActorFromReq(req);
    await prisma.$transaction(async (tx) => {
      const existing = await tx.discountCode.findUnique({ where: { id } });
      if (!existing) throw new AppError(404, "NOT_FOUND", "Discount code not found");
      await tx.discountCode.delete({ where: { id } });
      await writeAuditLog(tx, {
        actor,
        action: "discount_code.delete",
        entityType: "discount_code",
        entityId: id,
        before: {
          code: existing.code,
          percent: existing.percent,
          usedCount: existing.usedCount,
        },
      });
    });
    res.json({ deleted: true });
  },
);
