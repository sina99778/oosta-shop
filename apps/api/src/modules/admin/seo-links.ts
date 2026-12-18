import { createHash } from "node:crypto";
import { z } from "zod";
import { prisma } from "../../lib/prisma";
import { AppError } from "../../utils/httpError";

const prefix = "seo.ref.v1.";
const source = z
  .string()
  .trim()
  .min(10)
  .max(900)
  .url()
  .refine((raw) => {
    if (!URL.canParse(raw)) return false;
    const u = new URL(raw);
    return (
      ["https:", "http:"].includes(u.protocol) &&
      !u.username &&
      !u.password &&
      !u.port &&
      !u.search &&
      !u.hash &&
      /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname) &&
      !/(^|\.)oostaai\.store$/i.test(u.hostname)
    );
  })
  .transform((raw) => new URL(raw).href)
  .pipe(z.string().max(1200));

export const linkSchema = z
  .object({
    source,
    target: z
      .string()
      .regex(
        /^\/(fa|en)(?:\/(?:ai-prices|ai-finder|currency-payment|products(?:\?category=ai-tools|\/[a-z0-9-]+)?|blog(?:\/[a-z0-9-]+)?|p\/[a-z0-9-]+))?$/,
      )
      .max(256),
    status: z.enum(["prospect", "live", "lost", "broken", "archived"]),
    rel: z.enum(["unknown", "plain", "nofollow", "sponsored", "ugc"]),
    cost: z.number().int().min(0).max(1000000000),
    day: z
      .string()
      .date()
      .refine(
        (v) =>
          v <= new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tehran" }).format(new Date()),
      ),
    revision: z.number().int().min(0).max(1000000),
  })
  .strict();
type Entry = z.infer<typeof linkSchema>;
export async function listLinks() {
  const rows = await prisma.siteSetting.findMany({
    where: { key: { startsWith: prefix } },
    orderBy: { updatedAt: "desc" },
    take: 1000,
  });
  return rows.map(({ value }) => JSON.parse(value) as Entry);
}
export async function saveLink(actorId: string, input: Entry) {
  const id = createHash("sha256")
    .update(JSON.stringify([input.source, input.target]))
    .digest("hex");
  const key = prefix + id;
  return prisma.$transaction(async (tx) => {
    const old = await tx.siteSetting.findUnique({ where: { key } });
    const previous = old ? (JSON.parse(old.value) as Entry) : null;
    const conflict = () => new AppError(409, "LINK_CHANGED", "Refresh the list before saving");
    if ((previous?.revision ?? 0) !== input.revision) throw conflict();
    if (previous && previous.day > input.day)
      throw new AppError(400, "LINK_DATE", "Date precedes last observation");
    const next = { ...input, revision: input.revision + 1 };
    const value = JSON.stringify(next);
    if (!old && (await tx.siteSetting.count({ where: { key: { startsWith: prefix } } })) >= 1000)
      throw new AppError(409, "LINK_LIMIT", "Link limit reached");
    const updated = old
      ? await tx.siteSetting.updateMany({ where: { key, value: old.value }, data: { value } })
      : await tx.siteSetting.createMany({ data: [{ key, value }], skipDuplicates: true });
    if (updated.count !== 1) throw conflict();
    await tx.auditLog.create({
      data: {
        actorType: "ADMIN",
        actorId,
        action: "SEO_LINK",
        entityType: "SEO_LINK",
        entityId: id,
        after: next,
        ...(previous ? { before: previous } : {}),
      },
    });
    return next;
  });
}
