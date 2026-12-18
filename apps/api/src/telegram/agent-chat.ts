// AI agent in the admin chat: free text and captioned photos become instructions.
// Every mutating tool call is held until the admin approves that exact operation.
import { Markup, type Context, type Telegraf, type Telegram } from "telegraf";
import { message } from "telegraf/filters";
import {
  approveAgentAction,
  discardAgentAction,
  isAgentEnabled,
  pendingAgentActions,
  runAgent,
  toolLabel,
  type PendingImage,
} from "../lib/agent";
import { resolveBotActor } from "./actor";
import { errorText } from "./format";
import { mainMenu } from "./menus";
import { cb, esc, toast } from "./ui";

const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const PHOTO_TIMEOUT_MS = 20_000;

// The model writes light Markdown; Telegram gets escaped HTML with the common
// marks converted (bold, inline code, headings, bullets).
export function markdownToHtml(text: string): string {
  return esc(text)
    .replace(/^#{1,6}\s+(.+)$/gm, "<b>$1</b>")
    .replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>")
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/^\s*[-*]\s+/gm, "• ");
}

const footer = "<i>فقط همین عملیات اجرا می‌شود. دکمه تا ۲ دقیقه و یک بار کار می‌کند.</i>";

// Run the agent for a chat message (optionally with an attached photo). One
// status message is edited with progress and then replaced by the answer.
async function runAgentForChat(
  telegram: Telegram,
  chatId: number,
  instruction: string,
  image?: { buffer: Buffer; mimeType: string },
): Promise<void> {
  if (!isAgentEnabled()) {
    await telegram.sendMessage(
      chatId,
      "🤖 دستیار هوش مصنوعی تنظیم نشده است (OPENROUTER_API_KEY یا GEMINI_API_KEY).",
      mainMenu(),
    );
    return;
  }
  await telegram.sendChatAction(chatId, "typing").catch(() => {});
  const status = await telegram.sendMessage(chatId, "🤖 در حال کار…").catch(() => null);
  const steps: string[] = [];
  let lastEdit = 0;
  const html = { parse_mode: "HTML" as const, link_preview_options: { is_disabled: true } };
  const finish = async (text: string, extra: object = mainMenu()) => {
    const body = text.slice(0, 4000);
    if (status) {
      try {
        await telegram.editMessageText(chatId, status.message_id, undefined, body, {
          ...html,
          ...extra,
        });
        return;
      } catch {
        await telegram.deleteMessage(chatId, status.message_id).catch(() => {});
      }
    }
    await telegram.sendMessage(chatId, body, { ...html, ...extra });
  };
  try {
    const approvals = new Set<string>();
    const result = await runAgent(instruction, {
      approvals,
      image,
      onStep: (note) => {
        console.log(`[agent] tool: ${note}`);
        void telegram.sendChatAction(chatId, "typing").catch(() => {});
        const label = toolLabel(note);
        if (steps.at(-1) !== label) steps.push(label);
        // Progress edits are throttled to stay inside Telegram's edit limits.
        if (!status || Date.now() - lastEdit < 1500) return;
        lastEdit = Date.now();
        void telegram
          .editMessageText(
            chatId,
            status.message_id,
            undefined,
            "🤖 در حال کار…\n" +
              steps
                .slice(-5)
                .map((step) => "• " + step)
                .join("\n"),
          )
          .catch(() => {});
      },
    });
    const actions = pendingAgentActions(approvals);
    await finish(
      markdownToHtml(result) +
        (actions.length
          ? "\n\n👇 " +
            actions.length.toLocaleString("fa-IR") +
            " عملیات منتظر تأیید توست. تا تأیید نکنی چیزی تغییر نمی‌کند."
          : ""),
    );
    for (const action of actions) {
      await telegram.sendMessage(
        chatId,
        ("🔸 <b>نیاز به تأیید</b>\n\n" + esc(action.description)).slice(0, 3800) + "\n\n" + footer,
        {
          ...html,
          ...Markup.inlineKeyboard([
            [
              cb("✅ تأیید", `agent_confirm_${action.id}`, "success"),
              cb("✖️ رد", `agent_reject_${action.id}`, "danger"),
            ],
          ]),
        },
      );
    }
  } catch (error) {
    await finish("⚠️ " + esc(errorText(error)));
  }
}

// Replaces the approval message's footer with the outcome.
async function settle(ctx: Context, outcome: string) {
  const message = ctx.callbackQuery?.message;
  const text = message && "text" in message ? message.text : "";
  const body = text.replace(/\n*فقط همین عملیات اجرا می‌شود[^\n]*$/, "");
  await ctx
    .editMessageText(esc(body) + "\n\n" + outcome, { parse_mode: "HTML" })
    .catch(() => ctx.reply(outcome, { parse_mode: "HTML" }));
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
    await toast(ctx, "در حال اجرا…");
    await ctx.editMessageReplyMarkup(undefined).catch(() => {});
    try {
      // Tools that write as a person (ticket replies, payment settings) need the
      // configured active site admin; the others run without one.
      const who = await resolveBotActor();
      const { message: done, image } = await approveAgentAction(
        ctx.match[1],
        who.ok ? who.actor : undefined,
      );
      await settle(ctx, esc(done));
      if (!image) return;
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
      await settle(ctx, "⚠️ " + esc(errorText(error)));
    }
  });

  bot.action(/^agent_reject_([a-f0-9]{24})$/, async (ctx) => {
    discardAgentAction(ctx.match[1]);
    await toast(ctx, "رد شد");
    await ctx.editMessageReplyMarkup(undefined).catch(() => {});
    await settle(ctx, "✖️ رد شد. چیزی تغییر نکرد.");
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
      await ctx.reply(`⚠️ ${errorText(error)}`, mainMenu());
    }
  });
}
