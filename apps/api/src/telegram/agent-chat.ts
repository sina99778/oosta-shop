// AI agent in the admin chat: free text and captioned photos become instructions.
// Every mutating tool call is held until the admin approves that exact operation.
import { Markup, type Context, type Telegraf, type Telegram } from "telegraf";
import { message } from "telegraf/filters";
import {
  approveAgentAction,
  isAgentEnabled,
  pendingAgentActions,
  runAgent,
  type PendingImage,
} from "../lib/agent";
import { resolveBotActor } from "./actor";
import { errorText } from "./format";
import { mainMenu } from "./menus";

const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const PHOTO_TIMEOUT_MS = 20_000;

// Run the agent for a chat message (optionally with an attached photo) and reply.
async function runAgentForChat(
  telegram: Telegram,
  chatId: number,
  instruction: string,
  image?: { buffer: Buffer; mimeType: string },
): Promise<void> {
  if (!isAgentEnabled()) {
    await telegram.sendMessage(
      chatId,
      "🤖 AI is not configured (set OPENROUTER_API_KEY or GEMINI_API_KEY).",
      mainMenu(),
    );
    return;
  }
  await telegram.sendChatAction(chatId, "typing").catch(() => {});
  const thinking = await telegram.sendMessage(chatId, "🤖 در حال انجام…").catch(() => null);
  try {
    const approvals = new Set<string>();
    const result = await runAgent(instruction, {
      approvals,
      image,
      onStep: (note) => {
        void telegram.sendChatAction(chatId, "typing").catch(() => {});
        console.log(`[agent] tool: ${note}`);
      },
    });
    if (thinking) await telegram.deleteMessage(chatId, thinking.message_id).catch(() => {});
    await telegram.sendMessage(
      chatId,
      approvals.size
        ? "تغییرات پیشنهادی آماده‌اند و فقط پس از تأیید عملیات مشخص توسط شما اجرا می‌شوند."
        : result.slice(0, 3800),
      mainMenu(),
    );
    for (const action of pendingAgentActions(approvals)) {
      const chunks = Array.from(action.description);
      for (let offset = 0; offset < chunks.length; offset += 1800) {
        await telegram.sendMessage(chatId, chunks.slice(offset, offset + 1800).join(""));
      }
      await telegram.sendMessage(
        chatId,
        "فقط عملیات بالا اجرا می‌شود. این دکمه تا ۲ دقیقه و یک بار کار می‌کند.",
        Markup.inlineKeyboard([
          [Markup.button.callback("✅ تأیید همین عملیات", `agent_confirm_${action.id}`)],
        ]),
      );
    }
  } catch (error) {
    await telegram.sendMessage(chatId, `❌ ${errorText(error)}`, mainMenu());
  }
}

async function downloadPhoto(ctx: Context, fileId: string, size?: number): Promise<Buffer> {
  if (size && size > MAX_PHOTO_BYTES) throw new Error("حجم عکس بیشتر از ۱۰ مگابایت است.");
  const link = await ctx.telegram.getFileLink(fileId);
  const res = await fetch(link.href, { signal: AbortSignal.timeout(PHOTO_TIMEOUT_MS) });
  if (!res.ok) throw new Error("دریافت عکس از تلگرام انجام نشد.");
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length > MAX_PHOTO_BYTES) throw new Error("حجم عکس بیشتر از ۱۰ مگابایت است.");
  return buffer;
}

/** Register last: the text handler accepts any non-command text. */
export function registerAgentChat(bot: Telegraf) {
  let lastGenerated: { messageId?: number; image: PendingImage } | undefined;
  let forgetGenerated: ReturnType<typeof setTimeout> | undefined;

  async function sendLastGenerated(ctx: Context) {
    const generated = lastGenerated;
    if (!generated) {
      await ctx.reply("تصویر آماده‌ای برای ارسال وجود ندارد.");
      return;
    }
    try {
      const { buffer, mimeType } = generated.image;
      const sent = await ctx.replyWithDocument(
        { source: buffer, filename: `oosta-image.${mimeType.split("/")[1]}` },
        { caption: "تصویر آماده است. برای استفاده از تصویر، به همین پیام پاسخ دهید." },
      );
      generated.messageId = sent.message_id;
    } catch {
      await ctx.reply("تصویر ساخته شد ولی ارسال نشد. برای ارسال دوباره /lastimage را بفرستید.");
    }
  }

  bot.command("lastimage", sendLastGenerated);
  bot.action(/^agent_confirm_([a-f0-9]{24})$/, async (ctx) => {
    await ctx.answerCbQuery();
    try {
      // Tools that write as a person (ticket replies, payment settings) need the
      // configured active site admin; the others run without one.
      const who = await resolveBotActor();
      const { message: done, image } = await approveAgentAction(
        ctx.match[1],
        who.ok ? who.actor : undefined,
      );
      if (!image) {
        await ctx.reply(done);
        return;
      }
      lastGenerated = { image };
      clearTimeout(forgetGenerated);
      forgetGenerated = setTimeout(
        () => {
          lastGenerated = undefined;
        },
        10 * 60 * 1000,
      ).unref();
      await sendLastGenerated(ctx);
    } catch (error) {
      await ctx.reply(errorText(error));
    }
  });

  // Any plain text message (not a command) is an instruction.
  bot.on(message("text"), async (ctx) => {
    const text = ctx.message.text?.trim() ?? "";
    if (!text || text.startsWith("/")) return;
    const replyTo = ctx.message.reply_to_message?.message_id;
    const image = replyTo && lastGenerated?.messageId === replyTo ? lastGenerated.image : undefined;
    await runAgentForChat(ctx.telegram, ctx.chat.id, text, image);
  });

  // A photo: the caption is the instruction; the image is attached.
  bot.on(message("photo"), async (ctx) => {
    const caption =
      (ctx.message.caption ?? "").trim() || "این عکس را روی مناسب‌ترین/آخرین محصول یا پست بگذار.";
    try {
      const largest = ctx.message.photo[ctx.message.photo.length - 1]!;
      const buffer = await downloadPhoto(ctx, largest.file_id, largest.file_size);
      await runAgentForChat(ctx.telegram, ctx.chat.id, caption, { buffer, mimeType: "image/jpeg" });
    } catch (error) {
      await ctx.reply(`❌ ${errorText(error)}`, mainMenu());
    }
  });
}
