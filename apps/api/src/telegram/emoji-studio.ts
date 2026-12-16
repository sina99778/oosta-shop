// Emoji studio (admin): assigns a premium emoji to each emoji the bot uses.
//   one by one  pick an emoji, send its premium version, the next one follows
//   bulk        send one message full of premium emoji; each replaces the emoji
//               it is based on (the emoji Telegram shows without Premium)
// Assignments are stored in site_settings and applied by emoji.ts to every
// outgoing message and inline button.
import type { Context, Telegraf } from "telegraf";
import { message } from "telegraf/filters";
import type { MessageEntity } from "telegraf/types";
import {
  botEmojis,
  clearEmojis,
  emojiState,
  isKnownEmoji,
  setEmojiEnabled,
  setEmojis,
} from "./emoji";
import { errorText } from "./format";
import { isShortcut } from "./menus";
import { cb, esc, nav, show, toast, type Row, type Screen } from "./ui";

const perPage = 20;
const back: [string, string] = ["سیستم", "desk:system"];
const strip = (emoji: string) => emoji.replace(/️/g, "");

// What the next admin message is for, for ten minutes.
let waiting: { slot?: number; until: number } | undefined;
const pending = () => (waiting && waiting.until > Date.now() ? waiting : undefined);
const wait = (slot?: number) => {
  waiting = { slot, until: Date.now() + 600_000 };
};

function home(note?: string): Screen {
  const { enabled, map } = emojiState();
  const done = Object.keys(map).length;
  return {
    text: [
      ...(note ? [note, ""] : []),
      "✨ <b>ایموجی‌های پریمیوم ربات</b>",
      "پریمیوم‌شده: <b>" +
        done.toLocaleString("fa-IR") +
        "</b> از " +
        botEmojis.length.toLocaleString("fa-IR") +
        " · وضعیت: " +
        (enabled ? "روشن" : "خاموش"),
      "",
      "🎯 <b>تک‌به‌تک:</b> ایموجی را انتخاب کن و نسخهٔ پریمیومش را بفرست؛ بعدی خودش می‌آید.",
      "⚡ <b>گروهی:</b> یک پیام پر از ایموجی پریمیوم بفرست؛ هر کدام جای ایموجی پایهٔ خودش می‌نشیند.",
      "",
      "ℹ️ تلگرام فقط وقتی ایموجی پریمیوم را نشان می‌دهد که صاحب ربات (سازندهٔ آن در BotFather) تلگرام پریمیوم داشته باشد. اگر نپذیرد، ربات خودکار همان ایموجی معمولی را می‌فرستد.",
    ].join("\n"),
    rows: [
      [cb("🎯 تک‌به‌تک", "emo:list:0", "primary"), cb("⚡ گروهی", "emo:bulk")],
      [
        cb("👁 پیش‌نمایش", "emo:test"),
        enabled ? cb("⏸ خاموش کردن", "emo:off") : cb("▶ روشن کردن", "emo:on", "success"),
      ],
      ...(done ? [[cb("🗑 حذف همه", "emo:clear", "danger")]] : []),
      nav(back),
    ],
  };
}

function list(page: number): Screen {
  const { map } = emojiState();
  const pages = Math.ceil(botEmojis.length / perPage);
  const current = Math.min(Math.max(0, page), pages - 1);
  const slice = botEmojis.slice(current * perPage, current * perPage + perPage);
  const rows: Row[] = [];
  for (let i = 0; i < slice.length; i += 4)
    rows.push(
      slice.slice(i, i + 4).map((emoji, j) => {
        const index = current * perPage + i + j;
        return cb(
          emoji + (map[emoji] ? " ✓" : ""),
          "emo:s:" + index,
          map[emoji] ? "success" : undefined,
        );
      }),
    );
  const pager: Row = [];
  if (current > 0) pager.push(cb("‹ قبلی", "emo:list:" + (current - 1)));
  if (current < pages - 1) pager.push(cb("بعدی ›", "emo:list:" + (current + 1)));
  return {
    text:
      "🎯 <b>تک‌به‌تک</b> · صفحهٔ " +
      (current + 1).toLocaleString("fa-IR") +
      " از " +
      pages.toLocaleString("fa-IR") +
      "\nایموجی را بزن، بعد نسخهٔ پریمیومش را بفرست. ✓ یعنی پریمیوم شده.",
    rows: [...rows, ...(pager.length ? [pager] : []), [cb("« بازگشت", "emo:home")]],
  };
}

function slot(index: number, note?: string): Screen {
  const emoji = botEmojis[index]!;
  const id = emojiState().map[emoji];
  return {
    text: [
      ...(note ? [note, ""] : []),
      "ایموجی " +
        (index + 1).toLocaleString("fa-IR") +
        " از " +
        botEmojis.length.toLocaleString("fa-IR") +
        ": <b>" +
        emoji +
        "</b>",
      id
        ? "الان پریمیوم است. برای عوض کردن، ایموجی پریمیوم دیگری بفرست."
        : "نسخهٔ پریمیوم این ایموجی را بفرست.",
    ].join("\n"),
    rows: [
      [
        ...(index > 0 ? [cb("‹ قبلی", "emo:s:" + (index - 1))] : []),
        ...(index < botEmojis.length - 1 ? [cb("رد شدن ›", "emo:s:" + (index + 1))] : []),
      ],
      ...(id ? [[cb("🗑 برگشت به ایموجی معمولی", "emo:d:" + index, "danger")]] : []),
      [
        cb("« فهرست", "emo:list:" + Math.floor(index / perPage)),
        cb("✨ ایموجی پریمیوم", "emo:home"),
      ],
    ],
  };
}

const bulk: Screen = {
  text: "⚡ <b>گروهی</b>\nیک پیام با ایموجی‌های پریمیوم بفرست (هر تعداد). هر ایموجی پریمیوم جای ایموجی پایهٔ خودش در ربات می‌نشیند؛ مثلاً یک 🛍 پریمیوم جای 🛍 ربات.",
  rows: [[cb("« بازگشت", "emo:home")]],
};

/** Premium emoji in a message: [base emoji, custom emoji id]. */
function customEmoji(text: string, entities: MessageEntity[] = []) {
  return entities.flatMap((entity) =>
    entity.type === "custom_emoji"
      ? [
          [
            strip(text.slice(entity.offset, entity.offset + entity.length)),
            entity.custom_emoji_id,
          ] as const,
        ]
      : [],
  );
}

/** Tells the admin when Telegram dropped the premium emoji (owner without Premium). */
async function confirmShown(ctx: Context, sent: unknown) {
  const entities = (sent as { entities?: MessageEntity[] } | undefined)?.entities ?? [];
  if (!emojiState().enabled || entities.some((e) => e.type === "custom_emoji")) return;
  await ctx.reply(
    "⚠️ ذخیره شد، ولی تلگرام ایموجی پریمیوم را در پیام ربات نشان نداد. صاحب ربات باید تلگرام پریمیوم داشته باشد.",
  );
}

export function registerEmojiStudio(bot: Telegraf) {
  const open = async (ctx: Context) => {
    waiting = undefined;
    await show(ctx, home());
  };
  bot.command("emoji", open);
  bot.action("emo:home", async (ctx) => {
    await toast(ctx);
    await open(ctx);
  });
  bot.action(/^emo:list:(\d{1,2})$/, async (ctx) => {
    await toast(ctx);
    waiting = undefined;
    await show(ctx, list(Number(ctx.match[1])));
  });
  bot.action(/^emo:s:(\d{1,3})$/, async (ctx) => {
    const index = Number(ctx.match[1]);
    if (index >= botEmojis.length) return toast(ctx, "این ایموجی وجود ندارد.");
    await toast(ctx);
    wait(index);
    await show(ctx, slot(index));
  });
  bot.action("emo:bulk", async (ctx) => {
    await toast(ctx);
    wait();
    await show(ctx, bulk);
  });
  const change = (data: string, run: () => Promise<unknown>, screen: () => Screen, done: string) =>
    bot.action(data, async (ctx) => {
      try {
        await run();
        await toast(ctx, done);
        await show(ctx, screen());
      } catch (error) {
        await toast(ctx, errorText(error), true);
      }
    });
  change(
    "emo:on",
    () => setEmojiEnabled(true),
    () => home(),
    "روشن شد",
  );
  change(
    "emo:off",
    () => setEmojiEnabled(false),
    () => home(),
    "خاموش شد",
  );
  change(
    "emo:clearok",
    () => clearEmojis(),
    () => home("🗑 همهٔ ایموجی‌ها به حالت معمولی برگشتند."),
    "حذف شد",
  );
  bot.action("emo:clear", async (ctx) => {
    await toast(ctx);
    await show(ctx, {
      text: "🗑 همهٔ ایموجی‌های پریمیوم حذف شوند و ربات به ایموجی‌های معمولی برگردد؟",
      rows: [[cb("✅ بله، حذف همه", "emo:clearok", "danger"), cb("↩ انصراف", "emo:home")]],
    });
  });
  bot.action(/^emo:d:(\d{1,3})$/, async (ctx) => {
    const index = Number(ctx.match[1]);
    const emoji = botEmojis[index];
    if (!emoji) return toast(ctx);
    try {
      await setEmojis({ [emoji]: null });
      await toast(ctx, "برگشت به معمولی");
      wait(index);
      await show(ctx, slot(index));
    } catch (error) {
      await toast(ctx, errorText(error), true);
    }
  });
  bot.action("emo:test", async (ctx) => {
    await toast(ctx);
    const { map, enabled } = emojiState();
    const used = botEmojis.filter((e) => map[e]);
    if (!used.length) return show(ctx, home("هنوز ایموجی پریمیومی تنظیم نشده."));
    const sent = await ctx.reply(
      "👁 <b>پیش‌نمایش</b>\n" +
        used.join(" ") +
        (enabled ? "" : "\n\n(الان خاموش است؛ ایموجی‌ها معمولی دیده می‌شوند.)"),
      { parse_mode: "HTML" },
    );
    await confirmShown(ctx, sent);
  });

  // Premium emoji sent while the studio waits for them. Other text passes on.
  bot.on(message("text"), async (ctx, next) => {
    const state = pending();
    const found = customEmoji(ctx.message.text, ctx.message.entities);
    if (!state || ctx.message.text.startsWith("/") || isShortcut(ctx.message.text)) {
      if (state && !found.length) waiting = undefined;
      return next();
    }
    if (!found.length) {
      await ctx.reply(
        "ایموجی پریمیومی در پیام نبود. ایموجی را از بخش ایموجی‌های پریمیوم کیبورد تلگرام بفرست، یا با /menu خارج شو.",
      );
      return;
    }
    try {
      if (state.slot !== undefined) {
        const emoji = botEmojis[state.slot]!;
        await setEmojis({ [emoji]: found[0]![1] });
        const nextSlot = state.slot + 1 < botEmojis.length ? state.slot + 1 : undefined;
        const note = "✅ " + emoji + " پریمیوم شد.";
        if (nextSlot === undefined) {
          waiting = undefined;
          const sent = await ctx.reply(note + "\nهمهٔ ایموجی‌ها مرور شدند.", {
            parse_mode: "HTML",
          });
          await confirmShown(ctx, sent);
          return;
        }
        wait(nextSlot);
        const screen = slot(nextSlot, note);
        const sent = await ctx.reply(screen.text, {
          parse_mode: "HTML",
          reply_markup: { inline_keyboard: screen.rows },
        });
        await confirmShown(ctx, sent);
        return;
      }
      const matched = found.filter(([base]) => isKnownEmoji(base));
      const skipped = found.filter(([base]) => !isKnownEmoji(base)).map(([base]) => base);
      await setEmojis(Object.fromEntries(matched));
      const screen = home(
        "✅ " +
          matched.length.toLocaleString("fa-IR") +
          " ایموجی پریمیوم شد" +
          (matched.length ? ": " + [...new Set(matched.map(([base]) => base))].join(" ") : ".") +
          (skipped.length
            ? "\nدر ربات استفاده نمی‌شوند: " + esc([...new Set(skipped)].join(" "))
            : ""),
      );
      wait();
      const sent = await ctx.reply(screen.text, {
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: screen.rows },
      });
      if (matched.length) await confirmShown(ctx, sent);
    } catch (error) {
      await ctx.reply("⚠️ ذخیره نشد: " + errorText(error));
    }
  });
}
