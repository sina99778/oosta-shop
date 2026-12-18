import { createHmac } from "node:crypto";
import { Markup, type Context, type Telegraf } from "telegraf";
import { env } from "../config/env";
import { redactText } from "../lib/agent-privacy";
import { prisma } from "../lib/prisma";
import { ticketReplySchema } from "../modules/admin/admin.schemas";
import { replyTicket } from "../modules/admin/admin.service";
import { AppError } from "../utils/httpError";
import { resolveBotActor } from "./actor";
import { deliver } from "./runtime";

const stale = "این نسخه از تیکت دیگر قابل پاسخ نیست. آخرین پیام را از فهرست تیکت‌ها باز کن.";
const inbox = Markup.inlineKeyboard([Markup.button.callback("🎫 تیکت‌های باز", "desk:tickets:0")]);
const title = "تیکت اوستا #";
const footer = /\nref: ([a-z0-9]{20,32}):([\w-]{16})$/;
const options = { protect_content: true, link_preview_options: { is_disabled: true } };
const clip = (value: string, n: number) => {
  const s = redactText(value).replace(
    /(رمز(?: عبور)?|پسورد|گذرواژه|password|token|otp|cvv2?)\s*[:=：]\s*[^\n]+/gi,
    "$1: [پنهان]",
  );
  return s.length > n ? s.slice(0, n - 1).replace(/[\uD800-\uDBFF]$/, "") + "…" : s;
};

// The reference remains usable across restarts without a shared 'current ticket' per chat.
async function read(id: string) {
  const t = await prisma.ticket.findUnique({
    where: { id },
    select: {
      id: true,
      updatedAt: true,
      status: true,
      userId: true,
      orderId: true,
      subject: true,
      messages: {
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 3,
        select: { id: true, isStaff: true, body: true, attachmentSize: true },
      },
    },
  });
  const last = t?.messages[0];
  if (!t || t.status !== "OPEN" || !last || last.isStaff) return;
  const signature = createHmac("sha256", env.JWT_SECRET)
    .update(["tg-ticket-v1", id, t.updatedAt.getTime(), last.id, t.userId].join(":"))
    .digest("base64url")
    .slice(0, 16);
  const ref = id + ":" + signature;
  const heading =
    title +
    id.slice(-8) +
    (t.orderId ? " · سفارش #" + t.orderId.slice(-8) : "") +
    "\n" +
    clip(t.subject.replace(/\s+/g, " "), 150);
  const history = t.messages
    .map(
      (m, i) =>
        (m.isStaff ? "پشتیبانی" : "مشتری") +
        (m.attachmentSize ? " (دارای پیوست)" : "") +
        "\n" +
        clip(m.body, i === 0 ? 2550 : 400),
    )
    .reverse()
    .join("\n\n");
  const text =
    heading +
    "\n\n" +
    history +
    (t.userId
      ? "\n\nبرای ثبت پاسخ در سایت، روی همین پیام ریپلای کن.\nref: " + ref
      : "\n\nمهمان · حساب کاربری برای مشاهده پاسخ ندارد. پیگیری از طریق ایمیل ثبت‌شده در پنل.");
  const buttons = t.userId
    ? Markup.inlineKeyboard([Markup.button.callback("💬 پاسخ به مشتری", "tr:" + ref)])
    : inbox;
  return { t, signature, ref, heading, text, extra: { ...options, ...buttons } };
}

export async function alertTicket(id: string) {
  const chat = env.TELEGRAM_ADMIN_ID;
  if (!chat) return;
  try {
    await deliver("ticket", async (bot) => {
      const actor = await resolveBotActor();
      if (!actor.ok)
        return bot.telegram.sendMessage(chat, "تیکت جدید #" + id.slice(-8) + "\n" + actor.reason);
      const card = await read(id);
      if (card) return bot.telegram.sendMessage(chat, card.text, card.extra);
    });
  } catch {
    console.error("[telegram] ticket alert failed");
  }
}

export function ticketParent(ctx: Context) {
  const m = ctx.message;
  if (!m || !("reply_to_message" in m)) return;
  const parent = m.reply_to_message;
  if (
    parent?.from?.id === ctx.botInfo.id &&
    parent &&
    "text" in parent &&
    parent.text.startsWith(title)
  )
    return parent.text;
}

export function registerTicketDesk(bot: Telegraf) {
  bot.command("tickets", (ctx) =>
    ctx.reply("برای خواندن و پاسخ دادن، یک تیکت باز را انتخاب کن.", inbox),
  );
  bot.action(/^(tv|tr):([a-z0-9]{20,32})(?::([\w-]{16}))?$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const actor = await resolveBotActor();
    if (!actor.ok) return ctx.reply(actor.reason);
    const card = await read(ctx.match[2]!);
    if (!card) return ctx.reply(stale, inbox);
    if (ctx.match[1] === "tv") return ctx.reply(card.text, card.extra);
    if (!card.t.userId || card.signature !== ctx.match[3]) return ctx.reply(stale, inbox);
    return ctx.reply(
      card.heading +
        "\n\nمتن پاسخ را همین‌جا بنویس تا در سایت برای مشتری ثبت شود. برای لغو /cancel را بفرست.\nref: " +
        card.ref,
      {
        ...options,
        reply_markup: { force_reply: true, input_field_placeholder: "پاسخ به مشتری…" },
      },
    );
  });
  bot.on("message", async (ctx, next) => {
    const parent = ticketParent(ctx);
    if (!parent) return next();
    const match = footer.exec(parent);
    if (!match) return ctx.reply(stale, inbox);
    const actor = await resolveBotActor();
    if (!actor.ok) return ctx.reply(actor.reason);
    const m = ctx.message;
    const body = "text" in m ? m.text.trim() : "";
    if (body.startsWith("/") || "forward_origin" in m) return ctx.reply("پاسخی ثبت نشد.", inbox);
    const parsed = ticketReplySchema.safeParse({ body });
    if (!parsed.success)
      return ctx.reply("فقط پاسخ متنی پذیرفته می‌شود. دوباره روی پیام تیکت ریپلای کن.", inbox);
    const card = await read(match[1]!);
    if (!card?.t.userId || card.signature !== match[2]) return ctx.reply(stale, inbox);
    try {
      await replyTicket(card.t.id, actor.actor.actorId, parsed.data, {
        updatedAt: card.t.updatedAt,
        userId: card.t.userId,
      });
    } catch (e) {
      if (e instanceof AppError && e.statusCode === 404) return ctx.reply(stale, inbox);
      throw e;
    }
    await ctx
      .reply("✅ پاسخ در تیکت #" + card.t.id.slice(-8) + " سایت ثبت شد.", inbox)
      .catch(() => {});
  });
}
