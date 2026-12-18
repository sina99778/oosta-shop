// Customer Telegram linking, "my orders" ownership and Telegram notifications.
// Runs only through `npm run test:isolated` (disposable database, synthetic users,
// a fake Telegram client: nothing is sent to Telegram).
import assert from "node:assert/strict";
import { inject } from "light-my-request";
import { Telegram } from "telegraf";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { signAccessToken } from "../src/lib/jwt";
import { createApiKey, replyTicket } from "../src/modules/admin/admin.service";
import {
  consumeLinkToken,
  createLinkToken,
  linkedAccount,
  recentOrders,
  setTelegramBotUsername,
} from "../src/modules/auth/telegram-link";
import { sendCustomerNotifications } from "../src/telegram/customer-notify";

let ip = 1;
const nextIp = () => `198.18.7.${ip++}`;

async function main() {
  assert.equal(process.env.ISOLATED_REGRESSION_DB, "1", "Use the isolated test runner");
  const app = createApp();
  const user = (name: string, role: "USER" | "ADMIN" = "USER") =>
    prisma.user.create({
      data: { name, email: `${name}-tg@example.invalid`, passwordHash: "x", role },
    });
  const [alice, bob, carol, dave, admin] = await Promise.all([
    user("alice"),
    user("bob"),
    user("carol"),
    user("dave"),
    user("tgadmin", "ADMIN"),
  ]);
  const bearer = (u: { id: string; role: "USER" | "ADMIN" }) => ({
    authorization: "Bearer " + signAccessToken({ sub: u.id, role: u.role }),
  });
  const call = (
    method: "GET" | "POST" | "PATCH" | "DELETE",
    url: string,
    headers = {},
    payload?: unknown,
  ) =>
    inject(app, {
      method,
      url,
      remoteAddress: nextIp(),
      headers: { "content-type": "application/json", ...headers },
      ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
    });

  // Denied: no session, an API key, an admin account.
  assert.equal((await call("GET", "/auth/telegram")).statusCode, 401);
  assert.equal((await call("POST", "/auth/telegram/link")).statusCode, 401);
  const key = await createApiKey(alice.id, "telegram-link-regression");
  const viaKey = await call("POST", "/auth/telegram/link", { "x-api-key": key.key });
  assert.equal(viaKey.statusCode, 403, viaKey.body);
  assert.equal((await call("GET", "/auth/telegram", bearer(admin))).statusCode, 403);

  // Status is private and says when the bot is not running.
  const before = await call("GET", "/auth/telegram", bearer(alice));
  assert.equal(before.statusCode, 200, before.body);
  assert.equal(before.headers["cache-control"], "private, no-store");
  assert.deepEqual(before.json(), { available: false, link: null });
  assert.equal((await call("POST", "/auth/telegram/link", bearer(alice))).statusCode, 503);

  setTelegramBotUsername(() => "oosta_test_bot");
  const issued = await call("POST", "/auth/telegram/link", bearer(alice));
  assert.equal(issued.statusCode, 200, issued.body);
  const url = new URL(issued.json().url);
  assert.equal(url.origin + url.pathname, "https://t.me/oosta_test_bot");
  const token = url.searchParams.get("start")!.replace(/^link_/, "");
  assert.match(token, /^[A-Za-z0-9_-]{32}$/);
  const stored = await prisma.telegramLinkToken.findUnique({ where: { userId: alice.id } });
  assert(stored && stored.tokenHash !== token, "only the hash is stored");

  // A newer code replaces the older one; codes are single use.
  const second = await createLinkToken(alice.id);
  assert.deepEqual(await consumeLinkToken(token, 1001, "alice_tg"), { ok: false });
  assert.deepEqual(await consumeLinkToken(second.token, 1001, "alice_tg"), {
    ok: true,
    name: "alice",
  });
  assert.deepEqual(await consumeLinkToken(second.token, 1009), { ok: false });
  assert.equal((await linkedAccount(1001))?.userId, alice.id);
  const status = (await call("GET", "/auth/telegram", bearer(alice))).json();
  assert.equal(status.link.username, "alice_tg");
  assert.equal(status.link.notify, true);

  // Expired, malformed, suspended and admin codes fail the same way.
  const expired = await createLinkToken(dave.id);
  await prisma.telegramLinkToken.update({
    where: { userId: dave.id },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  assert.deepEqual(await consumeLinkToken(expired.token, 1004), { ok: false });
  for (const bad of ["", "x".repeat(31), "../../" + "a".repeat(26), "a".repeat(33)])
    assert.deepEqual(await consumeLinkToken(bad, 1004), { ok: false });
  const carolCode = await createLinkToken(carol.id);
  await prisma.user.update({ where: { id: carol.id }, data: { suspendedAt: new Date() } });
  assert.deepEqual(await consumeLinkToken(carolCode.token, 1003), { ok: false });
  const adminCode = await createLinkToken(admin.id);
  assert.deepEqual(await consumeLinkToken(adminCode.token, 1005), { ok: false });
  assert.equal(
    await prisma.telegramLink.count({ where: { chatId: { in: [1003n, 1004n, 1005n] } } }),
    0,
  );

  // A chat moves to the account that links it last; the old account loses it.
  const bobCode = await createLinkToken(bob.id);
  assert.equal((await consumeLinkToken(bobCode.token, 1001)).ok, true);
  assert.equal((await linkedAccount(1001))?.userId, bob.id);
  assert.equal(await prisma.telegramLink.count({ where: { userId: alice.id } }), 0);
  const aliceAgain = await createLinkToken(alice.id);
  assert.equal((await consumeLinkToken(aliceAgain.token, 1002, "bad name!")).ok, true);
  assert.equal(
    (await prisma.telegramLink.findUnique({ where: { userId: alice.id } }))?.username,
    null,
  );

  // A suspended account linked earlier is no longer served.
  await prisma.telegramLink.create({ data: { userId: carol.id, chatId: 1003n } });
  assert.equal(await linkedAccount(1003), null);

  // "My orders" only returns the account's own orders.
  const category = await prisma.category.create({ data: { name: "TG", slug: "tg-link-test" } });
  const product = await prisma.product.create({
    data: {
      name: "TG product",
      slug: "tg-link-product",
      description: "synthetic",
      type: "ACCOUNT",
      categoryId: category.id,
    },
  });
  const plan = await prisma.productPlan.create({
    data: { productId: product.id, label: "1 Month", price: 1000 },
    select: { id: true, productId: true },
  });
  const order = (userId: string) =>
    prisma.order.create({
      data: {
        userId,
        totalAmount: 1000,
        items: {
          create: [
            { productId: plan.productId, planId: plan.id, unitPrice: 1000, lineTotal: 1000 },
          ],
        },
      },
    });
  const aliceOrder = await order(alice.id);
  const bobOrder = await order(bob.id);
  const aliceOrders = await recentOrders(alice.id);
  assert.deepEqual(
    aliceOrders.map((o) => o.id),
    [aliceOrder.id],
  );
  assert(!(await recentOrders(bob.id)).some((o) => o.id === aliceOrder.id));
  assert.equal((await recentOrders(bob.id))[0]!.id, bobOrder.id);

  // Telegram copies of site notifications.
  const sent: { chatId: number; text: string; extra: Record<string, unknown> }[] = [];
  let failWith: number | undefined;
  const telegram = {
    async sendMessage(chatId: number, text: string, extra: Record<string, unknown>) {
      if (failWith) throw Object.assign(new Error("telegram"), { code: failWith });
      sent.push({ chatId, text, extra });
      return {};
    },
  } as unknown as Telegram;
  const note = (userId: string, key: string, data: { href?: string; createdAt?: Date } = {}) =>
    prisma.userNotification.create({
      data: {
        userId,
        kind: "ORDER_DELIVERED",
        key,
        locale: "fa",
        title: "سفارشت تحویل شد <b>",
        body: "جزئیات در سایت",
        href: data.href ?? `/fa/dashboard/orders/${aliceOrder.id}`,
        ...(data.createdAt ? { createdAt: data.createdAt } : {}),
      },
    });
  const old = await note(alice.id, "old", { createdAt: new Date(Date.now() - 60_000) });
  const fresh = await note(alice.id, "fresh");
  const unsafe = await note(alice.id, "unsafe", { href: "javascript:alert(1)" });
  await note(dave.id, "unlinked");
  await prisma.telegramLink.update({ where: { userId: bob.id }, data: { notify: false } });
  await note(bob.id, "muted");
  await note(carol.id, "suspended");
  assert.equal(await sendCustomerNotifications(telegram), 2);
  assert.deepEqual(
    sent.map((s) => s.chatId),
    [1002, 1002],
  );
  assert.match(sent[0]!.text, /سفارشت تحویل شد &lt;b&gt;/, "escaped");
  assert.ok(
    sent[0]!.text.includes("TG product") && sent[0]!.text.includes(aliceOrder.id.slice(-8)),
  );
  const button = JSON.stringify(sent[0]!.extra);
  assert.match(button, new RegExp(`/fa/dashboard/orders/${aliceOrder.id}`));
  assert.match(button, /utm_campaign=bot-notify/);
  assert.doesNotMatch(JSON.stringify(sent[1]!.extra), /javascript|inline_keyboard/);
  for (const id of [old.id, fresh.id, unsafe.id])
    assert((await prisma.userNotification.findUnique({ where: { id } }))?.telegramAt, "claimed");
  assert.equal(await sendCustomerNotifications(telegram), 0, "sent once");
  assert.equal(sent.length, 2);
  assert.equal(
    await prisma.userNotification.count({
      where: { telegramAt: { not: null }, userId: { in: [bob.id, carol.id, dave.id] } },
    }),
    0,
  );

  // A customer who blocked the bot is not sent anything more.
  await note(alice.id, "blocked");
  failWith = 403;
  assert.equal(await sendCustomerNotifications(telegram), 0);
  assert.equal(
    (await prisma.telegramLink.findUnique({ where: { userId: alice.id } }))?.notify,
    false,
  );
  failWith = undefined;

  // Support replies become a notification for the ticket owner (guest tickets do not).
  const ticket = await prisma.ticket.create({ data: { userId: alice.id, subject: "کمک <x>" } });
  await replyTicket(ticket.id, admin.id, { body: "پاسخ" });
  const reply = await prisma.userNotification.findFirst({
    where: { userId: alice.id, kind: "TICKET_REPLY" },
  });
  assert.equal(reply?.href, `/fa/support/${ticket.id}`);
  assert.equal(reply?.body, "پاسخ");
  await prisma.telegramLink.update({ where: { userId: alice.id }, data: { notify: true } });
  await replyTicket(ticket.id, admin.id, { body: "رمز حساب شما SECRET-2345 است." });
  await note(alice.id, "foreign", { href: "/fa/dashboard/orders/" + bobOrder.id });
  assert.equal(await sendCustomerNotifications(telegram), 3);
  assert.ok(sent.slice(2).some((message) => message.text.endsWith("\nپاسخ")));
  assert.ok(sent.slice(2).some((message) => message.text.includes("حریم خصوصی")));
  assert.doesNotMatch(JSON.stringify(sent.slice(2)), /SECRET|2345|کمک|TG product/);
  assert.ok(!JSON.stringify(sent.slice(2)).includes(bobOrder.id));
  await prisma.telegramLink.update({ where: { userId: alice.id }, data: { notify: false } });
  const guest = await prisma.ticket.create({
    data: { guestEmail: "guest-tg@example.invalid", subject: "guest" },
  });
  const count = await prisma.userNotification.count();
  await replyTicket(guest.id, admin.id, { body: "پاسخ" });
  assert.equal(await prisma.userNotification.count(), count);

  // Notifications toggle and unlink from the dashboard.
  assert.equal(
    (await call("PATCH", "/auth/telegram", bearer(alice), { notify: "yes" })).statusCode,
    400,
  );
  assert.equal(
    (await call("PATCH", "/auth/telegram", bearer(alice), { notify: true, chatId: 1 })).statusCode,
    400,
  );
  const on = await call("PATCH", "/auth/telegram", bearer(alice), { notify: true });
  assert.equal(on.statusCode, 200, on.body);
  assert.equal(
    (await prisma.telegramLink.findUnique({ where: { userId: alice.id } }))?.notify,
    true,
  );
  assert.equal((await call("DELETE", "/auth/telegram", bearer(alice))).statusCode, 204);
  assert.equal(await linkedAccount(1002), null);
  assert.equal(
    (await call("PATCH", "/auth/telegram", bearer(alice), { notify: true })).statusCode,
    404,
  );
  await checkDesk(admin.id, alice.id, bob.id);
  // Bob's link is untouched by Alice's unlink.
  assert.equal((await linkedAccount(1001))?.userId, bob.id);

  console.log(
    "PASS: Telegram linking is single-use and owner-only, orders and notifications go to the linked account only",
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

async function checkDesk(adminId: string, owner: string, foreign: string) {
  const { env } = await import("../src/config/env");
  const { startBot, stopBot, telegramBot } = await import("../src/bot");
  const { createTicket, addMyMessage, getMyTicket } =
    await import("../src/modules/tickets/tickets.service");
  const chat = 919101;
  Object.assign(env, { TELEGRAM_ADMIN_ID: chat, TELEGRAM_BOT_TOKEN: "1003:SYNTHETIC" });
  process.env.SUPPLIER_TELEGRAM_ADMIN_USER_ID = adminId;
  type DeskMessage = {
    text: string;
    chat_id: number;
    callback?: string;
    reply_markup?: { force_reply?: boolean; inline_keyboard?: { callback_data: string }[][] };
  };
  const sent: DeskMessage[] = [];
  const original = Telegram.prototype.callApi;
  Telegram.prototype.callApi = (async (method: string, data: unknown) => {
    if (method === "sendMessage") sent.push(data as DeskMessage);
    return true;
  }) as typeof original;
  try {
    startBot(undefined, undefined, { polling: false });
    const bot = telegramBot()!;
    const me = { id: 1003, is_bot: true, first_name: "bot", username: "test_bot" };
    bot.botInfo = me as never;
    const { id } = await createTicket(owner, {
      subject: "بررسی تحویل",
      body: "زمان تحویل چه موقع است؟ test@example.invalid رمز: TOPSECRET",
      attachment: null,
    });
    const card = async (part: string) => {
      for (let i = 0; i < 60; i++) {
        const msg = sent.find((x) => x.text?.includes(part) && x.chat_id === chat);
        if (msg) return msg;
        await new Promise((r) => setTimeout(r, 25));
      }
      assert.fail("missing native ticket card: " + part);
    };
    const old = await card("زمان تحویل");
    assert.doesNotMatch(old.text, /example.invalid|TOPSECRET/);
    const action = old.reply_markup!.inline_keyboard![0]![0]!.callback_data;
    assert.match(action, /^tr:/);
    let seq = 1;
    const reply = (
      msg: Pick<DeskMessage, "text" | "callback">,
      from = chat,
      text = "سفارش بررسی شد",
    ) => {
      const room = { id: from, type: "private" };
      const author = { id: from, is_bot: false, first_name: "A" };
      const parent = { message_id: 7, date: 1, chat: room, from: me, text: msg.text };
      const update = msg.callback
        ? {
            callback_query: {
              id: "a",
              from: author,
              chat_instance: "1",
              data: msg.callback,
              message: parent,
            },
          }
        : {
            message: {
              message_id: ++seq,
              date: 2,
              chat: room,
              from: author,
              text,
              reply_to_message: parent,
            },
          };
      return bot.handleUpdate({ update_id: ++seq, ...update } as never);
    };
    await reply({ callback: action, text: old.text });
    const prompt = sent.find((x) => x.reply_markup?.force_reply);
    assert.ok(prompt);
    await addMyMessage(owner, id, "لطفاً پیگیری کنید");
    const fresh = await card("لطفاً پیگیری");
    await reply(prompt);
    await reply(fresh, chat + 1);
    process.env.SUPPLIER_TELEGRAM_ADMIN_USER_ID = foreign;
    await reply(fresh);
    process.env.SUPPLIER_TELEGRAM_ADMIN_USER_ID = adminId;
    await reply(fresh, chat, "/start");
    assert.equal((await getMyTicket(owner, id)).status, "OPEN");
    await reply({
      callback: fresh.reply_markup!.inline_keyboard![0]![0]!.callback_data,
      text: fresh.text,
    });
    const current = sent.filter((x) => x.reply_markup?.force_reply).at(-1);
    assert.ok(current && current !== prompt);
    await Promise.all([reply(current), reply(fresh)]);
    await reply(fresh);
    const ticket = await getMyTicket(owner, id);
    assert.equal(ticket.status, "ANSWERED");
    assert.equal(ticket.messages.length, 3);
    assert.equal(ticket.messages[2]?.body, "سفارش بررسی شد");
    assert.equal(
      await prisma.ticketMessage.count({
        where: { ticketId: id, isStaff: true, authorId: adminId },
      }),
      1,
    );
    assert.equal(
      await prisma.userNotification.count({ where: { userId: owner, href: "/fa/support/" + id } }),
      1,
    );
    await assert.rejects(getMyTicket(foreign, id));
    console.log(
      "PASS: native Telegram ticket reply, stale prompt, actor, ownership, replay and notification",
    );
  } finally {
    await stopBot();
    Telegram.prototype.callApi = original;
  }
}
