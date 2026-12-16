// The site account that bot actions are performed and audited as.
// Telegram identifies the chat; SUPPLIER_TELEGRAM_ADMIN_USER_ID names the site
// admin behind it. It must exist, be an ADMIN and not be suspended at the time
// of every money or settings change; otherwise the change is refused.
import type { AuditActor } from "../lib/audit";
import { prisma } from "../lib/prisma";

export type BotActor = AuditActor & { actorId: string; actorType: "ADMIN" };

export type ActorResult = { ok: true; actor: BotActor } | { ok: false; reason: string };

export const configuredAdminUserId = () =>
  process.env.SUPPLIER_TELEGRAM_ADMIN_USER_ID?.trim() || undefined;

export async function resolveBotActor(): Promise<ActorResult> {
  const id = configuredAdminUserId();
  if (!id)
    return {
      ok: false,
      reason:
        "حساب مدیر سایت برای ربات تنظیم نشده است (SUPPLIER_TELEGRAM_ADMIN_USER_ID). این کار را از پنل سایت انجام بده.",
    };
  const user = await prisma.user.findUnique({
    where: { id },
    select: { role: true, suspendedAt: true },
  });
  if (!user || user.role !== "ADMIN" || user.suspendedAt)
    return {
      ok: false,
      reason:
        "حساب تنظیم‌شده برای ربات، مدیر فعال سایت نیست. تنظیم SUPPLIER_TELEGRAM_ADMIN_USER_ID را بررسی کن یا از پنل سایت اقدام کن.",
    };
  return { ok: true, actor: { actorId: id, actorType: "ADMIN", ip: null } };
}
