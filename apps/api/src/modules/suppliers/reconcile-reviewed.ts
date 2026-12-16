// Offline operations only. Never expose a route accepting review decisions.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { readMappings, readVariant, variantKey } from "./variant";
import { catalogs, verifyMappings } from "./suppliers.service";
import type { SupplierId } from "./catalog";

type Decision = {
  planId: string;
  at: string;
  supplier: SupplierId;
  id: string;
  expected: string;
  seen: string | null;
  action: "inactive" | "verified" | "remove" | "replace" | "refresh";
  replacement: string | null;
  approved: string | null;
  days: number | null;
};
const action = "SUPPLIER_REVIEW_20261216";
const key = (supplier: string, id: string) => supplier + ":" + id;
export async function reconcile(tx: Prisma.TransactionClient, rows: Decision[], apply = false) {
  const all = await catalogs(tx);
  const now = new Date();
  const plans = await tx.productPlan.findMany({
    where: { source: "SUPPLIER" },
    select: {
      id: true,
      updatedAt: true,
      isActive: true,
      variant: true,
      durationDays: true,
      supplierMappings: true,
    },
    orderBy: { id: "asc" },
  });
  const used = new Set(
    plans.flatMap((p) =>
      readMappings(p.supplierMappings).map((m) => key(m.supplier, m.externalId)),
    ),
  );
  const targets = new Set(rows.map((r) => r.planId));
  assert.equal(plans.filter((p) => targets.has(p.id)).length, targets.size, "plan missing");
  const changes = [];
  for (const p of plans) {
    if (!targets.has(p.id)) continue;
    const decisions = rows.filter((r) => r.planId === p.id);
    const v = readVariant(p.variant);
    const mappings = readMappings(p.supplierMappings);
    assert(
      Array.isArray(p.supplierMappings) && p.supplierMappings.length === mappings.length,
      "invalid mappings",
    );
    let days = p.durationDays;
    const next = [...mappings];
    const touched = new Set<string>();
    for (const d of decisions) {
      assert.equal(p.updatedAt.toISOString(), d.at, "plan changed " + p.id);
      const id = key(d.supplier, d.id);
      assert(!touched.has(id), "duplicate decision");
      touched.add(id);
      const idx = next.findIndex((m) => key(m.supplier, m.externalId) === id);
      const old = next[idx];
      assert(old && old.fingerprint === d.expected, "mapping changed");
      if (d.action === "inactive") {
        assert(!p.isActive);
        continue;
      }
      assert(p.isActive, "already disabled");
      const cat = all.get(d.supplier);
      assert(
        cat && cat.offers.length && Math.abs(now.getTime() - Date.parse(cat.fetchedAt)) < 60000,
        "stale catalog " + d.supplier,
      );
      const offer = cat.offers.find((x) => x.externalId === d.id);
      assert.equal(offer?.fingerprint ?? null, d.seen, "catalog changed " + p.id);
      if (d.action === "verified") {
        assert(offer && offer.fingerprint === old.fingerprint);
        continue;
      }
      if (d.action === "remove") {
        next.splice(idx, 1);
        continue;
      }
      assert(d.action === "replace" || d.action === "refresh");
      assert(d.replacement && d.approved && v, "invalid replacement");
      const candidate = cat.offers.find((x) => x.externalId === d.replacement);
      assert(
        candidate &&
          candidate.fingerprint === d.approved &&
          !candidate.flags.length &&
          (!old.automaticVerified || candidate.delivery === "AUTOMATIC"),
        "unverified replacement",
      );
      if (d.action === "replace") {
        const target = key(d.supplier, d.replacement);
        assert(!offer && !used.has(target), "duplicate replacement");
        used.add(target);
      } else assert(d.id === d.replacement && offer, "expected same ID");
      assert(old.variantKey === variantKey(v, p.durationDays), "variant changed");
      const [verified] = await verifyMappings(
        [{ supplier: d.supplier, externalId: d.replacement, fingerprint: d.approved }],
        v,
        d.days,
      );
      next[idx] = { ...verified, relistKey: candidate.relistKey };
      days = d.days;
    }
    if (!decisions.some((d) => ["remove", "replace", "refresh"].includes(d.action))) continue;
    if (days !== p.durationDays)
      assert(v && next.every((m) => m.variantKey === variantKey(v, days)), "mixed duration");
    // Keep disabled records for historical references and to block automated re-listing.
    const before = {
      isActive: p.isActive,
      durationDays: p.durationDays,
      supplierMappings: p.supplierMappings,
    };
    const after = {
      isActive: next.length > 0,
      durationDays: days,
      supplierMappings: next.length ? next : mappings,
    };
    changes.push({ id: p.id, updatedAt: p.updatedAt, before, after });
  }
  const planId = { in: changes.map((c) => c.id) };
  const pending = await tx.orderItem.count({
    where: {
      planId,
      OR: [
        { order: { paymentStatus: { in: ["PENDING_REVIEW", "PAID_PENDING_FULFILLMENT"] } } },
        {
          order: { paymentStatus: "PENDING" },
          NOT: {
            supplierFulfillment: { is: { state: "AWAITING_PAYMENT", expiresAt: { lt: now } } },
          },
        },
      ],
    },
  });
  assert(!pending, "pending order");
  assert(
    !(await tx.supplierCheckoutQuote.count({ where: { planId, expiresAt: { gt: now } } })),
    "active quote",
  );
  assert(!(await tx.cartLine.count({ where: { planId, expiresAt: { gt: now } } })), "active cart");
  if (apply && changes.length) {
    for (const c of changes) {
      const result = await tx.productPlan.updateMany({
        where: { id: c.id, source: "SUPPLIER", updatedAt: c.updatedAt, isActive: true },
        data: c.after,
      });
      assert.equal(result.count, 1, "concurrent update");
    }
    await tx.auditLog.createMany({
      data: changes.map((c) => ({
        actorType: "SYSTEM",
        action,
        entityType: "ProductPlan",
        entityId: c.id,
        before: c.before,
        after: c.after,
      })),
    });
  }
  return {
    changed: changes.length,
    disabled: changes.filter((c) => !c.after.isActive).length,
    activeUpdated: changes.filter((c) => c.after.isActive).length,
  };
}

export async function runReview(raw: string, apply = false) {
  assert.equal(
    createHash("sha256").update(raw).digest("hex"),
    "d8b63ca7fe1f130975b2f2378c6c16befabd0049a6b4ce8a07a7f7d561f94dbe",
    "unreviewed manifest",
  );
  const rows: Decision[] = JSON.parse(raw);
  assert.equal(rows.length, 220);
  return prisma.$transaction(
    async (tx) => {
      const done = await tx.auditLog.count({ where: { action } });
      if (done) return { alreadyApplied: done };
      return reconcile(tx, rows, apply);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 },
  );
}
