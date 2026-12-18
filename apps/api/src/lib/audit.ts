import type { Request } from "express";
import { Prisma } from "@prisma/client";

export type AuditActor = {
  actorId?: string | null;
  actorType: "ADMIN" | "API_KEY" | "SYSTEM";
  ip?: string | null;
};

export const SYSTEM_ACTOR: AuditActor = {
  actorId: null,
  actorType: "SYSTEM",
  ip: null,
};

export function auditActorFromReq(req: Request): AuditActor {
  return {
    actorId: req.user?.id ?? null,
    actorType: req.authMethod === "api-key" ? "API_KEY" : "ADMIN",
    ip: req.ip ?? null,
  };
}

function toJsonField(
  value: Prisma.InputJsonValue | null | undefined,
): Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput | undefined {
  if (value === undefined) return undefined;
  if (value === null) return Prisma.JsonNull;
  return value;
}

export async function writeAuditLog(
  db: Pick<Prisma.TransactionClient, "auditLog">,
  entry: {
    actor?: AuditActor;
    action: string;
    entityType: string;
    entityId: string;
    before?: Prisma.InputJsonValue | null;
    after?: Prisma.InputJsonValue | null;
  },
) {
  const actor = entry.actor ?? SYSTEM_ACTOR;
  return db.auditLog.create({
    data: {
      actorId: actor.actorId ?? null,
      actorType: actor.actorType,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      before: toJsonField(entry.before),
      after: toJsonField(entry.after),
      ip: actor.ip ?? null,
    },
  });
}
