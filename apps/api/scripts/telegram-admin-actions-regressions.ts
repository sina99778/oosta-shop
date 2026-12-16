// Telegram admin actions that change money or payment settings: the site admin
// account behind the bot must be configured and still an active ADMIN, every
// change needs a second, single-use confirmation, and the audit log names that
// admin. Synthetic users, stubbed Telegram and AI APIs, disposable database.
import assert from "node:assert/strict";
import { Telegram } from "telegraf";
import { startBot, telegramBot } from "../src/bot";
import { env } from "../src/config/env";
import { getGatewayConfig, patchGatewayConfig } from "../src/lib/gatewayConfig";
import { prisma } from "../src/lib/prisma";
import { uploadReceipt } from "../src/modules/orders/orders.service";

type Sent = { method: string; payload: Record<string, unknown> };

async function main() {
  assert.equal(process.env.ISOLATED_REGRESSION_DB, "1");
  const admin = 917000005;
  const originalCallApi = Telegram.prototype.callApi;
  const originalFetch = globalThis.fetch;
  const sent: Sent[] = [];
  Telegram.prototype.callApi = (async (method: string, payload: Record<string, unknown>) => {
    sent.push({ method, payload });
    return { message_id: sent.length, date: 1, chat: { id: admin, type: "private" } };
  }) as typeof originalCallApi;
  const priorActor = process.env.SUPPLIER_TELEGRAM_ADMIN_USER_ID;
  // Later isolated suites share this database: restore the gateway rows we toggle.
  const priorCardSetting = await prisma.siteSetting.findUnique({ where: { key: "pay.cardEnabled" } });
  try {
    env.TELEGRAM_BOT_TOKEN = "1005:SYNTHETIC";
    env.TELEGRAM_ADMIN_ID = admin;
    env.BACKUP_INTERVAL_HOURS = 0;
    startBot(undefined, undefined, { polling: false });
    const bot = telegramBot();
    assert(bot);
    bot.botInfo = {
      id: 1005,
      is_bot: true,
      first_name: "Fixture",
      username: "fixture_actions_bot",
      can_join_groups: false,
      can_read_all_group_messages: false,
      supports_inline_queries: false,
    };
    let seq = 0;
    const chat = (id: number) => ({ id, type: "private" as const, first_name: "Fixture" });
    const tap = (data: string, sender = admin) =>
      bot.handleUpdate({
        update_id: ++seq,
        callback_query: {
          id: String(seq),
          chat_instance: "fixture",
          data,
          from: { id: sender, is_bot: false, first_name: "Fixture" },
          message: { message_id: seq, date: 1, chat: chat(sender) } as never,
        },
      });
    const say = (text: string) =>
      bot.handleUpdate({
        update_id: ++seq,
        message: {
          message_id: seq,
          date: 1,
          from: { id: admin, is_bot: false, first_name: "Fixture" },
          chat: chat(admin),
          text,
        },
      });
    const replies = () => sent.filter((s) => s.method === "sendMessage");
    // What the admin last saw: a message, an edited message/caption or a toast.
    const outputs = () =>
      sent.filter(
        (s) =>
          ["sendMessage", "editMessageText", "editMessageCaption"].includes(s.method) ||
          (s.method === "answerCallbackQuery" && s.payload.text),
      );
    const lastText = () =>
      String(outputs().at(-1)?.payload.text ?? outputs().at(-1)?.payload.caption ?? "");
    const buttons = () =>
      (
        (sent.filter((s) => s.payload.reply_markup).at(-1)?.payload.reply_markup as {
          inline_keyboard?: { callback_data?: string }[][];
        }) ?? {}
      ).inline_keyboard
        ?.flat()
        .map((b) => b.callback_data ?? "") ?? [];
    const confirmButton = (prefix: string) => {
      const data = buttons().find((b) => b.startsWith(prefix));
      assert(data, "expected a " + prefix + " button, got " + JSON.stringify(buttons()));
      return data;
    };
    const audits = (action: string, entityId?: string) =>
      prisma.auditLog.findMany({ where: { action, ...(entityId ? { entityId } : {}) } });

    // Fixtures. The decoy admin is created first: the old ticket reply used the first admin.
    const decoy = await prisma.user.create({
      data: { name: "Decoy admin", passwordHash: "unused", role: "ADMIN" },
    });
    const siteAdmin = await prisma.user.create({
      data: { name: "Bot admin", passwordHash: "unused", role: "ADMIN" },
    });
    const notAdmin = await prisma.user.create({ data: { name: "Plain", passwordHash: "unused" } });
    const buyer = await prisma.user.create({ data: { name: "Buyer", passwordHash: "unused" } });
    const category = await prisma.category.create({
      data: { name: "Actions fixture", slug: "actions-fixture" },
    });
    const product = await prisma.product.create({
      data: {
        name: "Actions fixture",
        slug: "actions-fixture",
        description: "Synthetic",
        type: "LICENSE",
        categoryId: category.id,
      },
    });
    const plan = await prisma.productPlan.create({
      data: { productId: product.id, label: "P", price: 100 },
    });
    await prisma.inventoryItem.createMany({
      data: Array.from({ length: 4 }, (_, i) => ({
        productId: product.id,
        planId: plan.id,
        type: "LICENSE" as const,
        licenseKey: "SYNTHETIC-ACTIONS-" + i,
      })),
    });
    const receiptFor = async () => {
      const order = await prisma.order.create({
        data: {
          userId: buyer.id,
          totalAmount: 100,
          paymentProvider: "CARD_TO_CARD",
          items: {
            create: { productId: product.id, planId: plan.id, quantity: 1, unitPrice: 100, lineTotal: 100 },
          },
        },
      });
      const { receiptId } = await uploadReceipt(buyer.id, order.id, {
        buffer: Buffer.from("89504e470d0a1a0a", "hex"),
        mimetype: "image/png",
      });
      // The admin alert is sent fire-and-forget; wait for it like a real admin waits for
      // the card, otherwise it can land after the next tap and become the "last" call.
      const alerted = () =>
        sent.some((s) => JSON.stringify(s.payload.reply_markup ?? "").includes("rcp_ok_" + receiptId));
      for (let waited = 0; !alerted(); waited += 10) {
        assert(waited < 5000, "receipt alert was not sent for " + receiptId);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      return { orderId: order.id, receiptId };
    };
    const receiptStatus = async (id: string) =>
      (await prisma.receipt.findUniqueOrThrow({ where: { id } })).status;

    // 1) Without a configured site admin, the bot must not review receipts as "system".
    const first = await receiptFor();
    delete process.env.SUPPLIER_TELEGRAM_ADMIN_USER_ID;
    await tap("rcp_ok_" + first.receiptId);
    assert.equal(await receiptStatus(first.receiptId), "PENDING", "unconfigured actor must not approve");
    assert.match(lastText(), /SUPPLIER_TELEGRAM_ADMIN_USER_ID/);
    assert.equal((await audits("receipt.approve", first.receiptId)).length, 0);

    // 2) A configured account that is not an admin is refused the same way.
    process.env.SUPPLIER_TELEGRAM_ADMIN_USER_ID = notAdmin.id;
    await tap("rcp_ok_" + first.receiptId);
    assert.equal(await receiptStatus(first.receiptId), "PENDING");
    assert.doesNotMatch(lastText(), new RegExp(notAdmin.id));

    // 3) With a valid admin the first tap only asks for confirmation.
    process.env.SUPPLIER_TELEGRAM_ADMIN_USER_ID = siteAdmin.id;
    await tap("rcp_ok_" + first.receiptId);
    assert.equal(await receiptStatus(first.receiptId), "PENDING", "first tap must only ask");
    // The receipt card's own buttons turn into the final confirmation.
    assert.equal(sent.at(-1)?.method, "editMessageReplyMarkup");
    assert.match(lastText(), /تأیید نهایی/);
    const approve = confirmButton("rcpc_");
    assert(approve.length <= 64);
    // Customers cannot use a confirmation token.
    const beforeCustomer = replies().length;
    await tap(approve, admin + 1);
    assert.equal(await receiptStatus(first.receiptId), "PENDING");
    assert.equal(replies().length, beforeCustomer, "customer tap sends no message");
    const toast = sent.filter((s) => s.method === "answerCallbackQuery").at(-1);
    assert.match(String(toast?.payload.text), /فقط برای مدیر/);
    await tap(approve);
    assert.equal(await receiptStatus(first.receiptId), "APPROVED");
    const [approvedAudit, ...extra] = await audits("receipt.approve", first.receiptId);
    assert.equal(extra.length, 0);
    assert.equal(approvedAudit?.actorId, siteAdmin.id);
    assert.equal(approvedAudit?.actorType, "ADMIN");
    // The outcome is written on the card itself.
    const card = sent.filter((s) => s.method === "editMessageText").at(-1);
    assert.match(String(card?.payload.text), /تأیید شد/);
    // A replayed confirmation does nothing.
    await tap(approve);
    assert.match(lastText(), /منقضی|استفاده شده/);
    assert.equal((await audits("receipt.approve", first.receiptId)).length, 1);

    // 4) Cancel leaves the receipt pending; reject needs its own confirmation.
    const second = await receiptFor();
    await tap("rcp_no_" + second.receiptId);
    await tap(confirmButton("rcpx_"));
    assert.equal(await receiptStatus(second.receiptId), "PENDING");
    assert(buttons().includes("rcp_ok_" + second.receiptId), "cancel restores the card buttons");
    await tap("rcp_no_" + second.receiptId);
    await tap(confirmButton("rcpc_"));
    assert.equal(await receiptStatus(second.receiptId), "REJECTED");
    assert.equal((await audits("receipt.reject", second.receiptId))[0]?.actorId, siteAdmin.id);

    // 5) Losing the admin role between tap and confirmation blocks the action.
    const third = await receiptFor();
    await tap("rcp_ok_" + third.receiptId);
    const pendingConfirm = confirmButton("rcpc_");
    await prisma.user.update({ where: { id: siteAdmin.id }, data: { role: "USER" } });
    await tap(pendingConfirm);
    assert.equal(await receiptStatus(third.receiptId), "PENDING");
    await prisma.user.update({ where: { id: siteAdmin.id }, data: { role: "ADMIN" } });

    // 6) Gateway toggles ask first, are audited with the admin, and refuse stale confirmations.
    const cardBefore = (await getGatewayConfig()).cardEnabled;
    await tap("gw_card");
    assert.equal((await getGatewayConfig()).cardEnabled, cardBefore, "first tap must only ask");
    await tap(confirmButton("gwc_"));
    assert.equal((await getGatewayConfig()).cardEnabled, !cardBefore);
    const gatewayAudits = await prisma.auditLog.findMany({
      where: { action: "payment_settings.update", actorId: siteAdmin.id },
    });
    assert.equal(gatewayAudits.length, 1, "one confirmed change, one audit row");
    const [gatewayAudit] = gatewayAudits;
    assert.equal(gatewayAudit?.actorType, "ADMIN");
    assert.deepEqual((gatewayAudit?.after as { changed?: string[] }).changed, ["cardEnabled"]);
    assert.doesNotMatch(JSON.stringify(gatewayAudit), /paystarSignKey"\s*:\s*"[^"]/);
    await tap("gw_card");
    const stale = confirmButton("gwc_");
    await patchGatewayConfig({ cardEnabled: cardBefore });
    await tap(stale);
    assert.equal((await getGatewayConfig()).cardEnabled, cardBefore, "stale confirmation must not flip back");
    assert.match(lastText(), /تغییر کرده/);
    // Panel/API changes are audited with their actor too.
    await patchGatewayConfig({ cardEnabled: !cardBefore }, { actorId: decoy.id, actorType: "ADMIN" });
    assert((await audits("payment_settings.update")).some((row) => row.actorId === decoy.id));

    // 7) AI ticket replies are written as the configured bot admin, not the first admin found.
    const ticket = await prisma.ticket.create({
      data: {
        userId: buyer.id,
        subject: "Fixture",
        messages: { create: { authorId: buyer.id, body: "Synthetic question" } },
      },
    });
    env.OPENROUTER_API_KEY = "fixture-openrouter";
    globalThis.fetch = async (_input, init) => {
      const request = JSON.parse(String(init?.body));
      return Response.json({
        choices: [
          {
            message:
              request.messages.at(-1).role === "tool"
                ? { content: "Waiting for approval" }
                : {
                    tool_calls: [
                      {
                        id: "fixture",
                        type: "function",
                        function: {
                          name: "reply_ticket",
                          arguments: JSON.stringify({ id: ticket.id, body: "Synthetic answer" }),
                        },
                      },
                    ],
                  },
          },
        ],
      });
    };
    await say("Answer the fixture ticket");
    await tap(confirmButton("agent_confirm_"));
    const answer = await prisma.ticketMessage.findFirstOrThrow({
      where: { ticketId: ticket.id, isStaff: true },
    });
    assert.equal(answer.authorId, siteAdmin.id);
    console.log(
      "PASS: Telegram receipt and gateway actions require a configured active admin, single-use confirmation and admin-attributed audit",
    );
  } finally {
    if (priorCardSetting)
      await prisma.siteSetting.upsert({
        where: { key: priorCardSetting.key },
        create: { key: priorCardSetting.key, value: priorCardSetting.value },
        update: { value: priorCardSetting.value },
      });
    else await prisma.siteSetting.deleteMany({ where: { key: "pay.cardEnabled" } });
    globalThis.fetch = originalFetch;
    Telegram.prototype.callApi = originalCallApi;
    if (priorActor === undefined) delete process.env.SUPPLIER_TELEGRAM_ADMIN_USER_ID;
    else process.env.SUPPLIER_TELEGRAM_ADMIN_USER_ID = priorActor;
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
