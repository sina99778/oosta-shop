// Emoji studio (admin): assigns a premium emoji to each emoji the bot uses.
//   one by one  pick an emoji, send its premium version, the next one follows
//   bulk        send one message full of premium emoji; each replaces the emoji
//               it is based on (the emoji Telegram shows without Premium)
//   pack        send a pack link (t.me/addemoji/NAME) or any emoji from a pack;
//               the bot reads the whole pack and takes every emoji it uses
// Assignments are stored in site_settings and applied by emoji.ts to every
// outgoing message and inline button.
import type { Context, Telegraf } from "telegraf";
import { message } from "telegraf/filters";
import type { MessageEntity, StickerSet } from "telegraf/types";
import {
  botEmojis,
  clearEmojis,
  emojiState,
  isKnownEmoji,
  setEmojiEnabled,
  setEmojis,
  similarEmoji,
} from "./emoji";
import { errorText } from "./format";
import { isShortcut } from "./menus";
import { cb, esc, nav, show, toast, type Row, type Screen } from "./ui";

const perPage = 20;
const back: [string, string] = ["سیستم", "desk:system"];
const strip = (emoji: string) => emoji.replace(/️/g, "");

// What the next admin message is for, for ten minutes.
let waiting: { slot?: number; pack?: boolean; until: number } | undefined;
const pending = () => (waiting && waiting.until > Date.now() ? waiting : undefined);
const wait = (slot?: number, pack?: boolean) => {
  waiting = { slot, pack, until: Date.now() + 600_000 };
};

const maxPacks = 5;
const packName = /^[A-Za-z0-9_]{1,64}$/;
const packLink =
  /(?:https?:\/\/)?(?:t|telegram)\.me\/(?:addemoji|addstickers)\/([A-Za-z0-9_]{1,64})/gi;
/** Pack names in pack links of a message. */
export function packLinks(text: string): string[] {
  return [...new Set([...text.matchAll(packLink)].map((m) => m[1]!))];
}
/** A message that is nothing but pack links is handled even when the studio is closed. */
const onlyLinks = (text: string) => !text.replace(packLink, "").trim();

// Emoji a pack had for bot emoji that already had a premium version, kept
// until the admin chooses to replace them too.
let lastConflicts: Record<string, string> = {};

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
      "📦 <b>از پک:</b> لینک پک ایموجی (t.me/addemoji/…) یا یک ایموجی از پک را بفرست؛ ربات همهٔ پک را می‌خواند و ایموجی‌های خودش را برمی‌دارد.",
      "🎯 <b>تک‌به‌تک:</b> ایموجی را انتخاب کن و نسخهٔ پریمیومش را بفرست؛ بعدی خودش می‌آید.",
      "⚡ <b>گروهی:</b> یک پیام پر از ایموجی پریمیوم بفرست؛ هر کدام جای ایموجی پایهٔ خودش می‌نشیند.",
      "",
      "ℹ️ تلگرام فقط وقتی ایموجی پریمیوم را نشان می‌دهد که صاحب ربات (سازندهٔ آن در BotFather) تلگرام پریمیوم داشته باشد. اگر نپذیرد، ربات خودکار همان ایموجی معمولی را می‌فرستد.",
    ].join("\n"),
    rows: [
      [cb("📦 از پک ایموجی", "emo:pack", "primary")],
      [cb("🎯 تک‌به‌تک", "emo:list:0"), cb("⚡ گروهی", "emo:bulk")],
      [
        cb("👁 پیش‌نمایش", "emo:test"),
        enabled ? cb("⏸ خاموش کردن", "emo:off") : cb("▶ روشن کردن", "emo:on", "success"),
      ],
      ...(done && done < botEmojis.length
        ? [[cb("🪄 پر کردن بقیه با ایموجی‌های مشابه", "emo:fill")]]
        : []),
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

const packScreen: Screen = {
  text: [
    "📦 <b>از پک ایموجی</b>",
    "یکی از این‌ها را بفرست (چند پک هم با هم می‌شود):",
    "• لینک پک، مثل <code>https://t.me/addemoji/NAME</code>",
    "• یک ایموجی از هر پک؛ ربات خودش پکش را پیدا می‌کند.",
    "",
    "ربات همهٔ ایموجی‌های پک را می‌خواند و هر کدام را جای ایموجی پایهٔ خودش در ربات می‌گذارد. ایموجی‌هایی که از قبل پریمیوم شده‌اند عوض نمی‌شوند مگر خودت بخواهی.",
  ].join("\n"),
  rows: [[cb("« بازگشت", "emo:home")]],
};

type Telegram = Context["telegram"];
type PackResult = { title: string; size: number } | { name: string; error: string };

/** Pack names of premium emoji, looked up by their ids. */
async function packsOf(telegram: Telegram, ids: string[]): Promise<string[]> {
  const stickers = await telegram.getCustomEmojiStickers([...new Set(ids)].slice(0, 200));
  return [...new Set(stickers.flatMap((s) => (s.set_name ? [s.set_name] : [])))];
}

/** Reads packs: base emoji -> premium id for every emoji in them (first one wins). */
async function readPacks(telegram: Telegram, names: string[]) {
  const found = new Map<string, string>();
  const results: PackResult[] = [];
  for (const name of names.slice(0, maxPacks)) {
    if (!packName.test(name)) continue;
    let set: StickerSet;
    try {
      set = await telegram.getStickerSet(name);
    } catch {
      results.push({ name, error: "پیدا نشد" });
      continue;
    }
    if (set.sticker_type !== "custom_emoji") {
      results.push({ name, error: "پک استیکر است، نه پک ایموجی" });
      continue;
    }
    for (const sticker of set.stickers) {
      const base = sticker.emoji ? strip(sticker.emoji) : "";
      if (sticker.custom_emoji_id && base && !found.has(base))
        found.set(base, sticker.custom_emoji_id);
    }
    results.push({ title: set.title, size: set.stickers.length });
  }
  return { found, results, extra: Math.max(0, names.length - maxPacks) };
}

/**
 * A bot emoji without a premium version takes the closest substitute
 * (similarEmoji order), from the packs or from a bot emoji already premium.
 * Adds them to changes and returns which emoji were filled.
 */
function closeMatches(
  found: Map<string, string>,
  assigned: Record<string, string>,
  changes: Record<string, string>,
) {
  const close: string[] = [];
  for (const emoji of botEmojis) {
    if (assigned[emoji]) continue;
    const alternatives = similarEmoji[emoji] ?? [];
    const pick = alternatives.map((a) => found.get(a) ?? assigned[a]).find(Boolean);
    if (pick) {
      changes[emoji] = assigned[emoji] = pick;
      close.push(emoji);
    }
  }
  return close;
}

/** Imports packs: fills bot emoji without a premium version, keeps the rest for "replace". */
async function importPacks(telegram: Telegram, names: string[]) {
  const { found, results, extra } = await readPacks(telegram, names);
  const { map } = emojiState();
  const changes: Record<string, string> = {};
  const added: string[] = [];
  const kept: Record<string, string> = {};
  for (const [base, id] of found) {
    if (!isKnownEmoji(base)) continue;
    if (!map[base]) {
      added.push(base);
      changes[base] = id;
    } else if (map[base] !== id) kept[base] = id;
  }
  const close = closeMatches(found, { ...map, ...changes }, changes);
  if (Object.keys(changes).length) await setEmojis(changes);
  lastConflicts = kept;
  const lines = results.map((r) =>
    "title" in r
      ? "📦 " + esc(r.title) + " · " + r.size.toLocaleString("fa-IR") + " ایموجی"
      : "⚠️ <code>" + esc(r.name) + "</code>: " + r.error,
  );
  if (extra)
    lines.push("فقط " + maxPacks.toLocaleString("fa-IR") + " پک اول خوانده شد؛ بقیه را جدا بفرست.");
  const keptCount = Object.keys(kept).length;
  lines.push(
    "✅ " +
      added.length.toLocaleString("fa-IR") +
      " ایموجی ربات پریمیوم شد" +
      (added.length ? ": " + added.join(" ") : "."),
  );
  if (close.length)
    lines.push(
      "🪄 " +
        close.length.toLocaleString("fa-IR") +
        " ایموجی که در پک نبود با نزدیک‌ترین ایموجی پریمیوم پر شد: " +
        close.join(" "),
    );
  if (keptCount)
    lines.push(
      "↩ " +
        keptCount.toLocaleString("fa-IR") +
        " ایموجی از قبل پریمیوم بودند و دست نخوردند: " +
        Object.keys(kept).join(" "),
    );
  const missing = botEmojis.filter((e) => !emojiState().map[e]);
  if (missing.length)
    lines.push(
      "▫ هنوز " +
        missing.length.toLocaleString("fa-IR") +
        " ایموجی ربات معمولی است: " +
        missing.join(" ") +
        "\nپک دیگری بفرست یا با «تک‌به‌تک» کاملش کن.",
    );
  return { text: lines.join("\n"), added: added.length + close.length, kept: keptCount };
}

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
  const packReply = async (ctx: Context, names: string[]) => {
    try {
      const result = await importPacks(ctx.telegram, names);
      wait(undefined, true);
      const screen = home(result.text);
      const rows = result.kept
        ? [[cb("♻ جایگزینی آن‌ها هم با این پک", "emo:pr")], ...screen.rows]
        : screen.rows;
      const sent = await ctx.reply(screen.text, {
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: rows },
      });
      if (result.added) await confirmShown(ctx, sent);
    } catch (error) {
      await ctx.reply("⚠️ پک خوانده نشد: " + errorText(error));
    }
  };
  bot.command("emoji", async (ctx) => {
    const names = packLinks(ctx.payload ?? "");
    if (names.length) return packReply(ctx, names);
    await open(ctx);
  });
  bot.action("emo:pack", async (ctx) => {
    await toast(ctx);
    wait(undefined, true);
    await show(ctx, packScreen);
  });
  bot.action("emo:fill", async (ctx) => {
    const changes: Record<string, string> = {};
    const close = closeMatches(new Map(), { ...emojiState().map }, changes);
    if (!close.length) return toast(ctx, "ایموجی مشابهی برای بقیه پیدا نشد.");
    try {
      await setEmojis(changes);
      await toast(ctx, "پر شد");
      const missing = botEmojis.filter((e) => !emojiState().map[e]);
      await show(
        ctx,
        home(
          "🪄 " +
            close.length.toLocaleString("fa-IR") +
            " ایموجی با نزدیک‌ترین ایموجی پریمیوم پر شد: " +
            close.join(" ") +
            (missing.length ? "\nهنوز معمولی: " + missing.join(" ") : ""),
        ),
      );
    } catch (error) {
      await toast(ctx, errorText(error), true);
    }
  });
  bot.action("emo:pr", async (ctx) => {
    const changes = lastConflicts;
    if (!Object.keys(changes).length) return toast(ctx, "چیزی برای جایگزینی نمانده.");
    try {
      await setEmojis(changes);
      lastConflicts = {};
      await toast(ctx, "جایگزین شد");
      await show(
        ctx,
        home("♻ " + Object.keys(changes).join(" ") + " با ایموجی‌های پک جایگزین شدند."),
      );
    } catch (error) {
      await toast(ctx, errorText(error), true);
    }
  });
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
    const text = ctx.message.text;
    // A pack link is read whenever it is sent; inside the studio it may come with other text.
    const links = text.startsWith("/") ? [] : packLinks(text);
    if (links.length && (state || onlyLinks(text))) return packReply(ctx, links);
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
    if (state.pack) {
      try {
        const names = await packsOf(
          ctx.telegram,
          found.map(([, id]) => id),
        );
        if (!names.length) {
          await ctx.reply("این ایموجی‌ها پک عمومی ندارند. لینک پک را بفرست.");
          return;
        }
        return packReply(ctx, names);
      } catch (error) {
        await ctx.reply("⚠️ پک پیدا نشد: " + errorText(error));
        return;
      }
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
