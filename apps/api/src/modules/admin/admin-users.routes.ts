import { Router, type RequestHandler } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { auditActorFromReq, writeAuditLog } from "../../lib/audit";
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
        select: {
          ...userSelect,
          suspensionReason: true,
          verifiedRecoveryEmail: true,
          walletBalanceIrr: true,
          resellerEnabled: true,
          adminNote: true,
        },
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
  const { verifiedRecoveryEmail, walletBalanceIrr, ...profile } = user;
  res.setHeader("Cache-Control", "private, no-store");
  res.json({
    user: {
      ...profile,
      walletBalanceIrr: Number(walletBalanceIrr),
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

// ── Customer management actions ─────────────────────────────────────────────

const MAX_ADJUST_TOMAN = 500_000_000;
const walletAdjustInput = z
  .object({
    direction: z.enum(["credit", "debit"]),
    amountToman: z.number().int().min(1).max(MAX_ADJUST_TOMAN),
    reason: z.string().trim().min(3).max(300),
    idempotencyKey: z.uuid(),
  })
  .strict();
const noteInput = z
  .object({ note: z.string().trim().max(2000).nullable() })
  .strict();
const confirmInput = z.object({ confirm: z.literal(true) }).strict();

const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  next();
};

async function lockCustomer(tx: Prisma.TransactionClient, id: string) {
  const rows = await tx.$queryRaw<{ id: string; role: string; walletBalanceIrr: Prisma.Decimal }[]>`
    SELECT id, role::text AS role, "walletBalanceIrr" FROM users WHERE id = ${id} FOR UPDATE`;
  const user = rows[0];
  if (!user) throw new AppError(404, "NOT_FOUND", "User not found");
  if (user.role !== "USER")
    throw new AppError(409, "PROTECTED_ACCOUNT", "Administrator accounts are protected");
  return { ...user, walletBalanceIrr: new Prisma.Decimal(user.walletBalanceIrr) };
}

async function requireUser(id: string) {
  const user = await prisma.user.findUnique({ where: { id }, select: { id: true } });
  if (!user) throw new AppError(404, "NOT_FOUND", "User not found");
}

adminUsersRouter.get(
  "/:id/wallet",
  noStore,
  validate({ params, query: pageQuery }),
  async (req, res) => {
    const id = String(req.params.id);
    const { page } = res.locals.query as z.infer<typeof pageQuery>;
    const [user, total, rows] = await prisma.$transaction(
      [
        prisma.user.findUnique({ where: { id }, select: { walletBalanceIrr: true } }),
        prisma.walletTransaction.count({ where: { userId: id } }),
        prisma.walletTransaction.findMany({
          where: { userId: id },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: pageSize,
          skip: (page - 1) * pageSize,
          select: {
            id: true,
            type: true,
            amountIrr: true,
            balanceAfterIrr: true,
            orderId: true,
            topupId: true,
            actorId: true,
            note: true,
            createdAt: true,
          },
        }),
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    if (!user) throw new AppError(404, "NOT_FOUND", "User not found");
    const actorIds = [...new Set(rows.map((row) => row.actorId).filter((v): v is string => !!v))];
    const actors = actorIds.length
      ? await prisma.user.findMany({
          where: { id: { in: actorIds } },
          select: { id: true, name: true },
        })
      : [];
    const names = new Map(actors.map((actor) => [actor.id, actor.name]));
    res.json({
      walletBalanceIrr: Number(user.walletBalanceIrr),
      items: rows.map(({ actorId, ...row }) => ({
        ...row,
        amountIrr: Number(row.amountIrr),
        balanceAfterIrr: Number(row.balanceAfterIrr),
        actor: actorId ? { id: actorId, name: names.get(actorId) ?? null } : null,
      })),
      total,
      page,
      pageSize,
    });
  },
);

adminUsersRouter.post(
  "/:id/wallet/adjust",
  noStore,
  validate({ params, body: walletAdjustInput }),
  async (req, res) => {
    const id = String(req.params.id);
    const input = req.body as z.infer<typeof walletAdjustInput>;
    const actor = auditActorFromReq(req);
    const amountIrr = new Prisma.Decimal(input.amountToman * 10);
    const signed = input.direction === "credit" ? amountIrr : amountIrr.neg();
    const type = input.direction === "credit" ? "ADMIN_CREDIT" : "ADMIN_DEBIT";

    const result = await prisma.$transaction(async (tx) => {
      const user = await lockCustomer(tx, id);
      // Replays are checked under the user lock so two identical requests cannot both pass.
      const existing = await tx.walletTransaction.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (existing) {
        if (
          existing.userId !== id ||
          existing.type !== type ||
          !existing.amountIrr.eq(signed) ||
          existing.note !== input.reason
        ) {
          throw new AppError(
            409,
            "IDEMPOTENCY_KEY_REUSED",
            "This request key was already used for a different adjustment",
          );
        }
        return { transactionId: existing.id, balance: user.walletBalanceIrr, replayed: true };
      }
      const next = user.walletBalanceIrr.add(signed);
      if (next.lt(0)) {
        throw new AppError(409, "INSUFFICIENT_WALLET", "Wallet balance cannot become negative");
      }
      await tx.user.update({ where: { id }, data: { walletBalanceIrr: next } });
      const row = await tx.walletTransaction.create({
        data: {
          userId: id,
          type,
          amountIrr: signed,
          balanceAfterIrr: next,
          actorId: actor.actorId ?? null,
          note: input.reason,
          idempotencyKey: input.idempotencyKey,
        },
      });
      await writeAuditLog(tx, {
        actor,
        action: "wallet.adjust",
        entityType: "user",
        entityId: id,
        before: { walletBalanceIrr: Number(user.walletBalanceIrr) },
        after: {
          walletBalanceIrr: Number(next),
          adjustIrr: Number(signed),
          reason: input.reason,
          walletTransactionId: row.id,
        },
      });
      return { transactionId: row.id, balance: next, replayed: false };
    });
    res.json({
      transactionId: result.transactionId,
      walletBalanceIrr: Number(result.balance),
      replayed: result.replayed,
    });
  },
);

adminUsersRouter.patch("/:id/note", noStore, validate({ params, body: noteInput }), async (req, res) => {
  const id = String(req.params.id);
  const note = (req.body as z.infer<typeof noteInput>).note || null;
  const actor = auditActorFromReq(req);
  const saved = await prisma.$transaction(async (tx) => {
    const before = await tx.user.findUnique({ where: { id }, select: { adminNote: true } });
    if (!before) throw new AppError(404, "NOT_FOUND", "User not found");
    const updated = await tx.user.update({
      where: { id },
      data: { adminNote: note },
      select: { adminNote: true },
    });
    await writeAuditLog(tx, {
      actor,
      action: "user.note.update",
      entityType: "user",
      entityId: id,
      before: { adminNote: before.adminNote },
      after: { adminNote: updated.adminNote },
    });
    return updated;
  });
  res.json({ adminNote: saved.adminNote });
});

adminUsersRouter.get("/:id/sessions", noStore, validate({ params }), async (req, res) => {
  const id = String(req.params.id);
  await requireUser(id);
  const items = await prisma.userSession.findMany({
    where: { userId: id, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { lastSeenAt: "desc" },
    take: 50,
    select: {
      id: true,
      userAgent: true,
      ipPrefix: true,
      createdAt: true,
      lastSeenAt: true,
      expiresAt: true,
    },
  });
  res.json({ items });
});

adminUsersRouter.post(
  "/:id/sessions/revoke-all",
  noStore,
  validate({ params, body: confirmInput }),
  async (req, res) => {
    const id = String(req.params.id);
    const actor = auditActorFromReq(req);
    const revoked = await prisma.$transaction(async (tx) => {
      await lockCustomer(tx, id);
      const now = new Date();
      await tx.user.update({ where: { id }, data: { sessionVersion: { increment: 1 } } });
      const result = await tx.userSession.updateMany({
        where: { userId: id, revokedAt: null, expiresAt: { gt: now } },
        data: { revokedAt: now },
      });
      await writeAuditLog(tx, {
        actor,
        action: "user.sessions.revoke_all",
        entityType: "user",
        entityId: id,
        after: { revokedSessions: result.count },
      });
      return result.count;
    });
    res.json({ revoked });
  },
);

adminUsersRouter.get("/:id/tickets", noStore, validate({ params }), async (req, res) => {
  const id = String(req.params.id);
  await requireUser(id);
  const items = await prisma.ticket.findMany({
    where: { userId: id },
    orderBy: { updatedAt: "desc" },
    take: 20,
    select: { id: true, subject: true, status: true, orderId: true, createdAt: true, updatedAt: true },
  });
  res.json({ items });
});

adminUsersRouter.get("/:id/activity", noStore, validate({ params }), async (req, res) => {
  const id = String(req.params.id);
  await requireUser(id);
  const rows = await prisma.auditLog.findMany({
    where: { entityType: "user", entityId: id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 30,
    select: { id: true, action: true, actorId: true, actorType: true, after: true, createdAt: true },
  });
  const actorIds = [...new Set(rows.map((row) => row.actorId).filter((v): v is string => !!v))];
  const actors = actorIds.length
    ? await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } })
    : [];
  const names = new Map(actors.map((actor) => [actor.id, actor.name]));
  res.json({
    items: rows.map(({ actorId, ...row }) => ({
      ...row,
      actor: actorId ? { id: actorId, name: names.get(actorId) ?? null } : null,
    })),
  });
});
