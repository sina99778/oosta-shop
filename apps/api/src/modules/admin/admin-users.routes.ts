import { Router } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../../lib/prisma";
import { validate } from "../../middleware/validate";
import { AppError } from "../../utils/httpError";

export const adminUsersRouter = Router();

const pageQuery = z.object({ page: z.coerce.number().int().min(1).max(100000).default(1) });
const usersQuery = pageQuery.extend({
  q: z.string().trim().min(1).max(100).optional(),
  status: z.enum(["active", "suspended"]).optional(),
});
const params = z.object({ id: z.string().regex(/^[a-z0-9]{1,100}$/i) });
const statusInput = z.discriminatedUnion("suspended", [
  z.object({ suspended: z.literal(true), reason: z.string().trim().min(3).max(300) }).strict(),
  z.object({ suspended: z.literal(false) }).strict(),
]);
const userSelect = {
  id: true,
  name: true,
  email: true,
  phone: true,
  role: true,
  createdAt: true,
  suspendedAt: true,
} satisfies Prisma.UserSelect;
const pageSize = 25;

adminUsersRouter.use((req, _res, next) => {
  if (req.authMethod === "api-key") {
    next(new AppError(403, "FORBIDDEN", "An administrator session is required"));
    return;
  }
  next();
});

adminUsersRouter.get("/", validate({ query: usersQuery }), async (_req, res) => {
  const { page, q, status } = res.locals.query as z.infer<typeof usersQuery>;
  const query = q?.replace(/[\\%_]/g, "\\$&");
  const where: Prisma.UserWhereInput = {
    ...(status === "active"
      ? { suspendedAt: null }
      : status === "suspended"
        ? { suspendedAt: { not: null } }
        : {}),
    ...(query
      ? {
          OR: [
            { id: { equals: q } },
            { name: { contains: query, mode: "insensitive" } },
            { email: { contains: query, mode: "insensitive" } },
            { phone: { contains: query } },
          ],
        }
      : {}),
  };
  const [items, total, customerCount, suspendedCount] = await prisma.$transaction(
    [
      prisma.user.findMany({
        where,
        select: userSelect,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: pageSize,
        skip: (page - 1) * pageSize,
      }),
      prisma.user.count({ where }),
      prisma.user.count({ where: { role: "USER" } }),
      prisma.user.count({ where: { role: "USER", suspendedAt: { not: null } } }),
    ],
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
  res.json({ items, total, page, pageSize, customerCount, suspendedCount });
});

adminUsersRouter.get("/:id", validate({ params, query: pageQuery }), async (req, res) => {
  const id = String(req.params.id);
  const { page } = res.locals.query as z.infer<typeof pageQuery>;
  const where = { userId: id };
  const [user, orderCount, orders] = await prisma.$transaction(
    [
      prisma.user.findUnique({
        where: { id },
        select: { ...userSelect, suspensionReason: true, verifiedRecoveryEmail: true },
      }),
      prisma.order.count({ where }),
      prisma.order.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: pageSize,
        skip: (page - 1) * pageSize,
        select: {
          id: true,
          createdAt: true,
          paymentStatus: true,
          totalAmount: true,
          currency: true,
          items: {
            select: {
              id: true,
              quantity: true,
              product: { select: { name: true } },
              plan: { select: { label: true } },
              _count: { select: { fulfilledItems: { where: { status: "SOLD" } } } },
            },
          },
        },
      }),
    ],
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
  if (!user) throw new AppError(404, "NOT_FOUND", "User not found");
  const { verifiedRecoveryEmail, ...profile } = user;
  res.json({
    user: {
      ...profile,
      recoveryEmailVerified: !!user.email && verifiedRecoveryEmail === user.email,
    },
    orders: orders.map((order) => ({ ...order, totalAmount: Number(order.totalAmount) })),
    total: orderCount,
    page,
    pageSize,
  });
});

adminUsersRouter.patch("/:id/status", validate({ params, body: statusInput }), async (req, res) => {
  const id = String(req.params.id);
  const input = req.body as z.infer<typeof statusInput>;
  const now = new Date();
  const user = await prisma.$transaction(async (tx) => {
    const updated = await tx.user.updateMany({
      where: { id, role: "USER", suspendedAt: input.suspended ? null : { not: null } },
      data: {
        suspendedAt: input.suspended ? now : null,
        suspensionReason: input.suspended ? input.reason : null,
        sessionVersion: { increment: 1 },
      },
    });
    const target = await tx.user.findUnique({
      where: { id },
      select: { id: true, role: true, suspendedAt: true },
    });
    if (!target) throw new AppError(404, "NOT_FOUND", "User not found");
    if (target.role !== "USER")
      throw new AppError(409, "PROTECTED_ACCOUNT", "Administrator accounts are protected");
    if (updated.count && input.suspended) {
      await tx.userSession.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.apiKey.deleteMany({ where: { userId: id } });
    }
    return { id: target.id, suspendedAt: target.suspendedAt };
  });
  res.json({ user });
});
