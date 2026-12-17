// Customer Telegram linking.
//
// The dashboard asks for a one-time code (15 minutes, only its SHA-256 is
// stored) and opens the bot with t.me/<bot>?start=link_<code>. The bot consumes
// the code for the chat that sent it. One chat per account, one account per
// chat; ownership in the bot always comes from this link, never from button data.
import { createHash, randomBytes } from "node:crypto";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma";
import { authenticate, requireRole } from "../../middleware/auth";
import { authRateLimiter } from "../../middleware/rateLimit";
import { validate } from "../../middleware/validate";
import { AppError } from "../../utils/httpError";

const ttlMs = 15 * 60_000;
export const linkTokenPattern = /^[A-Za-z0-9_-]{32}$/;
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export async function createLinkToken(userId: string) {
  const token = randomBytes(24).toString("base64url");
  const expiresAt = new Date(Date.now() + ttlMs);
  await prisma.telegramLinkToken.upsert({
    where: { userId },
    create: { userId, tokenHash: hash(token), expiresAt },
    update: { tokenHash: hash(token), expiresAt, createdAt: new Date() },
  });
  return { token, expiresAt };
}

export type LinkResult = { ok: true; name: string } | { ok: false };

/** Links the chat to the code's account. Expired, used or unknown codes fail the same way. */
export async function consumeLinkToken(
  token: string,
  chatId: number,
  username?: string,
): Promise<LinkResult> {
  if (!linkTokenPattern.test(token) || !Number.isSafeInteger(chatId) || chatId <= 0)
    return { ok: false };
  const tokenHash = hash(token);
  return prisma.$transaction(async (tx) => {
    const row = await tx.telegramLinkToken.findUnique({
      where: { tokenHash },
      select: { userId: true, user: { select: { name: true, role: true, suspendedAt: true } } },
    });
    // Single use: only the request that deletes the row may link.
    const used = await tx.telegramLinkToken.deleteMany({
      where: { tokenHash, expiresAt: { gt: new Date() } },
    });
    if (!row || !used.count || row.user.role !== "USER" || row.user.suspendedAt)
      return { ok: false } as const;
    const chat = BigInt(chatId);
    // A chat linked to another account moves to this one.
    await tx.telegramLink.deleteMany({ where: { chatId: chat, NOT: { userId: row.userId } } });
    const name = username && /^[A-Za-z0-9_]{1,32}$/.test(username) ? username : null;
    await tx.telegramLink.upsert({
      where: { userId: row.userId },
      create: { userId: row.userId, chatId: chat, username: name },
      update: { chatId: chat, username: name, notify: true, linkedAt: new Date() },
    });
    return { ok: true, name: row.user.name } as const;
  });
}

/** The active customer account linked to a chat. */
export async function linkedAccount(chatId: number) {
  if (!Number.isSafeInteger(chatId) || chatId <= 0) return null;
  const link = await prisma.telegramLink.findUnique({
    where: { chatId: BigInt(chatId) },
    select: {
      userId: true,
      notify: true,
      user: { select: { name: true, role: true, suspendedAt: true } },
    },
  });
  if (!link || link.user.role !== "USER" || link.user.suspendedAt) return null;
  return { userId: link.userId, notify: link.notify, name: link.user.name };
}

export async function setNotify(userId: string, notify: boolean) {
  await prisma.telegramLink.updateMany({ where: { userId }, data: { notify } });
}

export async function unlink(userId: string) {
  await prisma.telegramLink.deleteMany({ where: { userId } });
}

/** The account's latest orders, for the bot. No delivery data. */
export async function recentOrders(userId: string) {
  const orders = await prisma.order.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 6,
    select: {
      id: true,
      createdAt: true,
      paymentStatus: true,
      totalAmount: true,
      currency: true,
      items: { take: 2, select: { product: { select: { name: true } } } },
    },
  });
  return orders.map((order) => ({
    id: order.id,
    createdAt: order.createdAt,
    status: order.paymentStatus as string,
    total: Number(order.totalAmount),
    currency: order.currency,
    products: order.items.map((item) => item.product.name),
  }));
}

// ---------------- Dashboard API (/auth/telegram) ----------------

/** The bot's username, when the bot is running (set by the bot at startup). */
let botUsername: () => string | undefined = () => undefined;
export function setTelegramBotUsername(read: () => string | undefined) {
  botUsername = read;
}

function accountUser(req: Request) {
  // API keys are automation credentials; they cannot link chats to the account.
  if (req.authMethod === "api-key")
    throw new AppError(403, "FORBIDDEN", "API keys cannot manage Telegram linking");
  return req.user!.id;
}

const notifyBody = z.object({ notify: z.boolean() }).strict();

export function createTelegramLinkRouter() {
  const router = Router();
  const guard = [authenticate, requireRole("USER")];
  router.get("/telegram", ...guard, async (req: Request, res: Response) => {
    const link = await prisma.telegramLink.findUnique({
      where: { userId: accountUser(req) },
      select: { username: true, notify: true, linkedAt: true },
    });
    res.json({
      available: Boolean(botUsername()),
      link: link && { username: link.username, notify: link.notify, linkedAt: link.linkedAt },
    });
  });
  router.post("/telegram/link", authRateLimiter, ...guard, async (req, res) => {
    const userId = accountUser(req);
    const bot = botUsername();
    if (!bot || !/^[A-Za-z0-9_]{5,32}$/.test(bot))
      throw new AppError(503, "TELEGRAM_UNAVAILABLE", "The Telegram bot is not available");
    const { token, expiresAt } = await createLinkToken(userId);
    res.json({ url: `https://t.me/${bot}?start=link_${token}`, expiresAt });
  });
  router.patch(
    "/telegram",
    authRateLimiter,
    ...guard,
    validate({ body: notifyBody }),
    async (req, res) => {
      const userId = accountUser(req);
      const { notify } = req.body as z.infer<typeof notifyBody>;
      const updated = await prisma.telegramLink.updateMany({ where: { userId }, data: { notify } });
      if (!updated.count) throw new AppError(404, "NOT_FOUND", "Telegram is not linked");
      res.json({ notify });
    },
  );
  router.delete("/telegram", authRateLimiter, ...guard, async (req, res) => {
    const userId = accountUser(req);
    await prisma.$transaction([
      prisma.telegramLink.deleteMany({ where: { userId } }),
      prisma.telegramLinkToken.deleteMany({ where: { userId } }),
    ]);
    res.status(204).end();
  });
  return router;
}
