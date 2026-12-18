// Isolated DB regressions for admin user management: wallet ledger, manual credit/debit,
// idempotency, concurrency, session revocation, internal notes, tickets and audit trail.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { inject } from "light-my-request";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { signAccessToken } from "../src/lib/jwt";

async function main() {
  const app = createApp();
  const stamp = Date.now();
  const [customer, admin, otherAdmin] = await Promise.all([
    prisma.user.create({
      data: {
        name: "Managed Customer",
        email: `managed-${stamp}@example.invalid`,
        phone: "09000000001",
        passwordHash: "unused",
        role: "USER",
      },
    }),
    prisma.user.create({
      data: {
        name: "Ledger Admin",
        email: `ledger-admin-${stamp}@example.invalid`,
        passwordHash: "unused",
        role: "ADMIN",
      },
    }),
    prisma.user.create({
      data: {
        name: "Protected Admin",
        email: `protected-admin-${stamp}@example.invalid`,
        passwordHash: "unused",
        role: "ADMIN",
      },
    }),
  ]);
  const adminHeaders = {
    authorization: "Bearer " + signAccessToken({ sub: admin.id, role: "ADMIN" }),
    "user-agent": "SyntheticAdmin",
  };
  const customerHeaders = {
    authorization: "Bearer " + signAccessToken({ sub: customer.id, role: "USER" }),
    "user-agent": "SyntheticCustomer",
  };
  const base = `/admin/users/${customer.id}`;
  const adjust = (payload: Record<string, unknown>, headers = adminHeaders, id = customer.id) =>
    inject(app, {
      method: "POST",
      url: `/admin/users/${id}/wallet/adjust`,
      headers,
      payload,
    });
  const balance = async () =>
    Number(
      (await prisma.user.findUniqueOrThrow({ where: { id: customer.id } })).walletBalanceIrr,
    );

  // 1. Customers cannot reach any admin user-management action.
  const denied = await adjust(
    { direction: "credit", amountToman: 1000, reason: "self credit", idempotencyKey: randomUUID() },
    customerHeaders,
  );
  assert.equal(denied.statusCode, 403, denied.body);
  for (const url of [`${base}/wallet`, `${base}/sessions`, `${base}/tickets`, `${base}/activity`]) {
    const res = await inject(app, { method: "GET", url, headers: customerHeaders });
    assert.equal(res.statusCode, 403, `${url} ${res.body}`);
  }
  const anon = await inject(app, { method: "GET", url: `${base}/wallet` });
  assert.equal(anon.statusCode, 401, anon.body);
  assert.equal(await balance(), 0);

  // 2. Validation: reason is required, amount must be a positive whole toman, key must be a UUID.
  for (const payload of [
    { direction: "credit", amountToman: 1000, idempotencyKey: randomUUID() },
    { direction: "credit", amountToman: 1000, reason: "ab", idempotencyKey: randomUUID() },
    { direction: "credit", amountToman: 0, reason: "zero amount", idempotencyKey: randomUUID() },
    { direction: "credit", amountToman: -5, reason: "negative", idempotencyKey: randomUUID() },
    { direction: "credit", amountToman: 10.5, reason: "fraction", idempotencyKey: randomUUID() },
    { direction: "credit", amountToman: 600_000_000, reason: "over cap", idempotencyKey: randomUUID() },
    { direction: "steal", amountToman: 1000, reason: "bad direction", idempotencyKey: randomUUID() },
    { direction: "credit", amountToman: 1000, reason: "bad key", idempotencyKey: "nope" },
  ]) {
    const res = await adjust(payload);
    assert.equal(res.statusCode, 400, `${JSON.stringify(payload)} ${res.body}`);
  }
  assert.equal(await balance(), 0);

  // 3. Credit writes the balance, a ledger row with the acting admin, and an audit log.
  const creditKey = randomUUID();
  const credit = await adjust({
    direction: "credit",
    amountToman: 50_000,
    reason: "جبران تأخیر تحویل",
    idempotencyKey: creditKey,
  });
  assert.equal(credit.statusCode, 200, credit.body);
  assert.equal(credit.json().walletBalanceIrr, 500_000);
  assert.equal(credit.json().replayed, false);
  assert.equal(await balance(), 500_000);
  const creditRow = await prisma.walletTransaction.findFirstOrThrow({
    where: { userId: customer.id, idempotencyKey: creditKey },
  });
  assert.equal(creditRow.type, "ADMIN_CREDIT");
  assert.equal(Number(creditRow.amountIrr), 500_000);
  assert.equal(Number(creditRow.balanceAfterIrr), 500_000);
  assert.equal(creditRow.actorId, admin.id);
  assert.equal(creditRow.note, "جبران تأخیر تحویل");
  assert(
    await prisma.auditLog.findFirst({
      where: { action: "wallet.adjust", entityId: customer.id, actorId: admin.id },
    }),
  );

  // 4. A replayed request (double click / retry) does not move money twice.
  const replay = await adjust({
    direction: "credit",
    amountToman: 50_000,
    reason: "جبران تأخیر تحویل",
    idempotencyKey: creditKey,
  });
  assert.equal(replay.statusCode, 200, replay.body);
  assert.equal(replay.json().replayed, true);
  assert.equal(await balance(), 500_000);
  assert.equal(
    await prisma.walletTransaction.count({ where: { userId: customer.id } }),
    1,
  );
  // Reusing a key for a different request is refused.
  const keyReuse = await adjust({
    direction: "debit",
    amountToman: 10_000,
    reason: "different request",
    idempotencyKey: creditKey,
  });
  assert.equal(keyReuse.statusCode, 409, keyReuse.body);
  assert.equal(keyReuse.json().error.code, "IDEMPOTENCY_KEY_REUSED");
  assert.equal(await balance(), 500_000);

  // 5. Debits can never take the wallet below zero.
  const overdraw = await adjust({
    direction: "debit",
    amountToman: 50_001,
    reason: "too much",
    idempotencyKey: randomUUID(),
  });
  assert.equal(overdraw.statusCode, 409, overdraw.body);
  assert.equal(overdraw.json().error.code, "INSUFFICIENT_WALLET");
  assert.equal(await balance(), 500_000);

  const debit = await adjust({
    direction: "debit",
    amountToman: 20_000,
    reason: "اصلاح شارژ اشتباه",
    idempotencyKey: randomUUID(),
  });
  assert.equal(debit.statusCode, 200, debit.body);
  assert.equal(await balance(), 300_000);

  // 6. Concurrent debits are serialized: 30,000 toman covers exactly three 10,000 debits.
  const results = await Promise.all(
    Array.from({ length: 5 }, () =>
      adjust({
        direction: "debit",
        amountToman: 10_000,
        reason: "parallel debit",
        idempotencyKey: randomUUID(),
      }),
    ),
  );
  assert.equal(results.filter((r) => r.statusCode === 200).length, 3);
  assert.equal(results.filter((r) => r.statusCode === 409).length, 2);
  assert.equal(await balance(), 0);
  const ledger = await prisma.walletTransaction.findMany({
    where: { userId: customer.id },
    orderBy: { createdAt: "asc" },
  });
  assert.equal(ledger.length, 5);
  assert(ledger.every((row) => Number(row.balanceAfterIrr) >= 0));

  // 7. Administrator accounts and unknown users are protected.
  const onAdmin = await adjust(
    { direction: "credit", amountToman: 1000, reason: "admin wallet", idempotencyKey: randomUUID() },
    adminHeaders,
    otherAdmin.id,
  );
  assert.equal(onAdmin.statusCode, 409, onAdmin.body);
  assert.equal(onAdmin.json().error.code, "PROTECTED_ACCOUNT");
  const unknown = await adjust(
    { direction: "credit", amountToman: 1000, reason: "nobody", idempotencyKey: randomUUID() },
    adminHeaders,
    "doesnotexist000",
  );
  assert.equal(unknown.statusCode, 404, unknown.body);

  // 8. The ledger endpoint lists newest first with the acting admin's name.
  const wallet = await inject(app, { method: "GET", url: `${base}/wallet`, headers: adminHeaders });
  assert.equal(wallet.statusCode, 200, wallet.body);
  assert.match(String(wallet.headers["cache-control"]), /no-store/);
  const walletBody = wallet.json();
  assert.equal(walletBody.walletBalanceIrr, 0);
  assert.equal(walletBody.total, 5);
  assert.equal(walletBody.items[walletBody.items.length - 1].type, "ADMIN_CREDIT");
  assert.equal(walletBody.items[walletBody.items.length - 1].actor.name, "Ledger Admin");
  assert.equal(walletBody.items[walletBody.items.length - 1].amountIrr, 500_000);

  // 9. Internal notes are admin-only, stored, cleared and audited.
  const note = await inject(app, {
    method: "PATCH",
    url: `${base}/note`,
    headers: adminHeaders,
    payload: { note: "مشتری VIP؛ قبل از تعلیق تماس گرفته شود." },
  });
  assert.equal(note.statusCode, 200, note.body);
  const deniedNote = await inject(app, {
    method: "PATCH",
    url: `${base}/note`,
    headers: customerHeaders,
    payload: { note: "self note" },
  });
  assert.equal(deniedNote.statusCode, 403, deniedNote.body);
  const tooLong = await inject(app, {
    method: "PATCH",
    url: `${base}/note`,
    headers: adminHeaders,
    payload: { note: "x".repeat(2001) },
  });
  assert.equal(tooLong.statusCode, 400, tooLong.body);
  const detail = await inject(app, { method: "GET", url: base, headers: adminHeaders });
  assert.equal(detail.statusCode, 200, detail.body);
  assert.equal(detail.json().user.adminNote, "مشتری VIP؛ قبل از تعلیق تماس گرفته شود.");
  assert.equal(detail.json().user.walletBalanceIrr, 0);
  // The customer's own profile never exposes the internal note.
  const me = await inject(app, { method: "GET", url: "/auth/me", headers: customerHeaders });
  assert.equal(me.statusCode, 200, me.body);
  assert.equal(JSON.stringify(me.json()).includes("VIP"), false);
  assert(
    await prisma.auditLog.findFirst({
      where: { action: "user.note.update", entityId: customer.id, actorId: admin.id },
    }),
  );

  // 10. Sessions: list active ones, revoke everything, old tokens stop working.
  const session = await prisma.userSession.create({
    data: {
      userId: customer.id,
      userAgent: "Synthetic Browser",
      ipPrefix: "203.0.113.0/24",
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });
  await prisma.userSession.create({
    data: {
      userId: customer.id,
      userAgent: "Old Browser",
      expiresAt: new Date(Date.now() + 86_400_000),
      revokedAt: new Date(),
    },
  });
  const sessionHeaders = {
    authorization:
      "Bearer " + signAccessToken({ sub: customer.id, role: "USER", sid: session.id }),
    "user-agent": "Synthetic Browser",
  };
  assert.equal(
    (await inject(app, { method: "GET", url: "/auth/me", headers: sessionHeaders })).statusCode,
    200,
  );
  const sessions = await inject(app, { method: "GET", url: `${base}/sessions`, headers: adminHeaders });
  assert.equal(sessions.statusCode, 200, sessions.body);
  assert.equal(sessions.json().items.length, 1);
  assert.equal(sessions.json().items[0].userAgent, "Synthetic Browser");
  const revoke = await inject(app, {
    method: "POST",
    url: `${base}/sessions/revoke-all`,
    headers: adminHeaders,
    payload: { confirm: true },
  });
  assert.equal(revoke.statusCode, 200, revoke.body);
  assert.equal(revoke.json().revoked, 1);
  assert.equal(
    (await inject(app, { method: "GET", url: "/auth/me", headers: sessionHeaders })).statusCode,
    401,
  );
  assert.equal(
    (await inject(app, { method: "GET", url: "/auth/me", headers: customerHeaders })).statusCode,
    401,
  );
  const afterRevoke = await inject(app, {
    method: "GET",
    url: `${base}/sessions`,
    headers: adminHeaders,
  });
  assert.equal(afterRevoke.json().items.length, 0);
  const revokeAdmin = await inject(app, {
    method: "POST",
    url: `/admin/users/${otherAdmin.id}/sessions/revoke-all`,
    headers: adminHeaders,
    payload: { confirm: true },
  });
  assert.equal(revokeAdmin.statusCode, 409, revokeAdmin.body);
  assert(
    await prisma.auditLog.findFirst({
      where: { action: "user.sessions.revoke_all", entityId: customer.id, actorId: admin.id },
    }),
  );

  // 11. The user's tickets are listed for the admin.
  await prisma.ticket.create({
    data: { userId: customer.id, subject: "اکانت کار نمی‌کند" },
  });
  const tickets = await inject(app, { method: "GET", url: `${base}/tickets`, headers: adminHeaders });
  assert.equal(tickets.statusCode, 200, tickets.body);
  assert.equal(tickets.json().items.length, 1);
  assert.equal(tickets.json().items[0].subject, "اکانت کار نمی‌کند");

  // 12. Activity shows the admin actions taken on this user, newest first.
  const activity = await inject(app, {
    method: "GET",
    url: `${base}/activity`,
    headers: adminHeaders,
  });
  assert.equal(activity.statusCode, 200, activity.body);
  const actions = (activity.json().items as { action: string; actor: { name: string } | null }[]).map(
    (item) => item.action,
  );
  assert.equal(actions[0], "user.sessions.revoke_all");
  assert(actions.includes("wallet.adjust"));
  assert(actions.includes("user.note.update"));
  assert.equal(activity.json().items[0].actor.name, "Ledger Admin");

  console.log(
    "PASS: admin user management — wallet ledger, credit/debit limits, idempotency, concurrency, sessions, notes, tickets, activity",
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
