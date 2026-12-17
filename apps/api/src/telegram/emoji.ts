// Premium (custom) emoji for every bot message and inline button.
//
// The admin assigns a premium emoji to each emoji the bot uses (emoji studio,
// /emoji). Every outgoing call is rewritten at one place, the Telegram client:
// HTML and plain text get <tg-emoji> around mapped emoji, and inline buttons
// whose label starts with a mapped emoji get it as icon_custom_emoji_id.
// Telegram only shows custom emoji when the bot owner has Telegram Premium (or
// the bot owns a Fragment username). If a rewritten call is rejected, the same
// call is sent unchanged, so nothing breaks; premium emoji pause for a while.
import type { Telegraf, Telegram } from "telegraf";
import { prisma } from "../lib/prisma";

/** Every emoji used in bot text and buttons (without variation selectors). */
export const botEmojis = [
  "✅",
  "⚠",
  "🧾",
  "🌐",
  "❌",
  "📦",
  "🛍",
  "💬",
  "📥",
  "🗂",
  "🏠",
  "🎫",
  "🔄",
  "💳",
  "📝",
  "🔗",
  "👤",
  "💰",
  "🔁",
  "↩",
  "🧠",
  "🔎",
  "🕒",
  "📊",
  "↗",
  "⭐",
  "💱",
  "▫",
  "🤖",
  "👇",
  "📋",
  "⚙",
  "🧭",
  "🛒",
  "🟢",
  "🔒",
  "👋",
  "✖",
  "💾",
  "🎨",
  "📈",
  "📅",
  "🚫",
  "⌛",
  "🩺",
  "🟠",
  "🏦",
  "⚪",
  "✨",
  "🔥",
  "🔸",
  "🇮🇷",
  "🔌",
  "🧪",
  "🏪",
  "🛠",
  "🏷",
  "🌍",
  "📆",
  "🏆",
  "🟡",
  "🔴",
  "📌",
  "🚚",
  "⏸",
  "⛔",
  "🛡",
  "🤝",
  "💵",
  "💶",
  "📨",
  "⏱",
  "✂",
  "▶",
  "🎯",
  "👁",
  "🗑",
  "⚡",
  "ℹ",
  "♻",
  "🪄",
  "🔔",
  "🔕",
] as const;

/**
 * Close substitutes, in order, for when a pack has no version of a bot emoji:
 * a premium 🔍 can stand in for 🔎, a premium 🔧 for ⚙.
 */
export const similarEmoji: Partial<Record<(typeof botEmojis)[number], readonly string[]>> = {
  "✅": ["✔", "☑", "👍", "🟢", "💚"],
  "⚠": ["❗", "‼", "🚨", "⛔", "❕"],
  "🧾": ["📄", "📃", "📑", "📋"],
  "🌐": ["🌍", "🌎", "🌏", "🔗"],
  "❌": ["✖", "❎", "⛔", "🚫"],
  "📦": ["🎁", "🗃", "📫", "📬"],
  "🛍": ["🛒", "🎁", "💼"],
  "💬": ["🗨", "💭", "✉", "📩"],
  "📥": ["📩", "📨", "⬇", "📬"],
  "🗂": ["📁", "📂", "🗃", "📋"],
  "🏠": ["🏡", "🏘", "🏢"],
  "🎫": ["🎟", "🏷", "📃"],
  "🔄": ["🔁", "🔃", "♻"],
  "💳": ["💰", "💵", "🏦"],
  "📝": ["✍", "✏", "🖊", "📄"],
  "🔗": ["📎", "🖇", "🌐"],
  "👤": ["🧑", "👨", "👥", "🙋"],
  "💰": ["💵", "💸", "🤑", "💳"],
  "🔁": ["🔄", "🔃", "♻"],
  "↩": ["⬅", "🔙", "◀", "↪"],
  "🧠": ["💡", "🤖"],
  "🔎": ["🔍", "👀"],
  "🕒": ["🕐", "🕑", "⏰", "⏳", "⏱"],
  "📊": ["📈", "📉"],
  "↗": ["➡", "⬆", "🔝", "🔗"],
  "⭐": ["🌟", "✨", "💫"],
  "💱": ["💸", "💲", "💵", "💰"],
  "▫": ["▪", "◽", "🔹", "⚪"],
  "🤖": ["🧠", "👾"],
  "👇": ["⬇", "👉"],
  "📋": ["📝", "📄", "🗒"],
  "⚙": ["🔧", "🛠", "🔩"],
  "🧭": ["🗺", "📍", "🔭"],
  "🛒": ["🛍", "🧺"],
  "🟢": ["✅", "💚", "🟩"],
  "🔒": ["🔐", "🔑", "🛡"],
  "👋": ["🙋", "✋", "🤝"],
  "✖": ["❌", "❎"],
  "💾": ["🗄", "💿", "📥"],
  "🎨": ["🖌", "🖼", "🌈"],
  "📈": ["📊", "💹", "🚀"],
  "📅": ["📆", "🗓"],
  "🚫": ["⛔", "❌", "🔒"],
  "⌛": ["⏳", "⏰", "🕒"],
  "🩺": ["💊", "🏥", "❤"],
  "🟠": ["🧡", "🟧", "🔶"],
  "🏦": ["🏛", "💳", "💰"],
  "⚪": ["⚫", "🔘", "▫"],
  "✨": ["⭐", "🌟", "💫"],
  "🔥": ["⚡", "💥", "🚀"],
  "🔸": ["🔶", "🔹", "▫"],
  "🔌": ["🔋", "⚡"],
  "🧪": ["🔬", "⚗"],
  "🏪": ["🏬", "🛍", "🏠"],
  "🛠": ["⚙", "🔧", "🔨"],
  "🏷": ["🔖", "🎫", "💲"],
  "🌍": ["🌐", "🌎", "🌏"],
  "📆": ["📅", "🗓"],
  "🏆": ["🥇", "🏅", "👑"],
  "🟡": ["💛", "🟨"],
  "🔴": ["❤", "🟥", "⛔"],
  "📌": ["📍", "📎"],
  "🚚": ["🚛", "🚀", "📦"],
  "⏸": ["⏯", "⏹"],
  "⛔": ["🚫", "❌"],
  "🛡": ["🔐", "🔒"],
  "🤝": ["👍", "🙌"],
  "💵": ["💰", "💸", "💲"],
  "💶": ["💵", "💰", "💸"],
  "📨": ["📩", "✉", "📧"],
  "⏱": ["⏰", "🕒", "⏳"],
  "✂": ["🗑"],
  "▶": ["⏯", "➡", "🎬"],
  "🎯": ["🏹", "📍"],
  "👁": ["👀"],
  "🗑": ["🚮", "❌"],
  "⚡": ["🔥", "💥"],
  ℹ: ["❕", "💡", "❓"],
  "♻": ["🔄", "🔁"],
  "🔔": ["📣", "📢", "🛎"],
  "🔕": ["🔇", "🔔"],
};

const KEY = "telegram.emoji";
const idPattern = /^\d{1,25}$/;
const strip = (emoji: string) => emoji.replace(/️/g, "");
const known = new Set<string>(botEmojis);

let map = new Map<string, string>();
let enabled = true;
let pausedUntil = 0;
let pattern: RegExp | null = null;

function rebuild() {
  const keys = [...map.keys()].sort((a, b) => b.length - a.length);
  pattern = keys.length
    ? new RegExp(
        "(?:" +
          keys
            .map((k) =>
              [...k].map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\uFE0F?"),
            )
            .join("|") +
          ")\\uFE0F?",
        "gu",
      )
    : null;
}

export type EmojiState = { enabled: boolean; map: Record<string, string> };

/** Current assignments, for the studio. */
export function emojiState(): EmojiState {
  return { enabled, map: Object.fromEntries(map) };
}

export function isKnownEmoji(emoji: string) {
  return known.has(strip(emoji));
}

function apply(state: Partial<EmojiState>) {
  const next = new Map<string, string>();
  for (const [emoji, id] of Object.entries(state.map ?? {}))
    if (known.has(strip(emoji)) && typeof id === "string" && idPattern.test(id))
      next.set(strip(emoji), id);
  map = next;
  enabled = state.enabled !== false;
  rebuild();
}

export type EmojiStore = {
  load(): Promise<string | undefined>;
  save(value: string): Promise<void>;
};
let store: EmojiStore = {
  async load() {
    return (await prisma.siteSetting.findUnique({ where: { key: KEY } }))?.value;
  },
  async save(value) {
    await prisma.siteSetting.upsert({
      where: { key: KEY },
      create: { key: KEY, value },
      update: { value },
    });
  },
};
/** Tests use an in-memory store instead of the database. */
export function useEmojiStore(next: EmojiStore) {
  store = next;
}

/** Loads assignments; a database error keeps plain emoji. */
export async function loadEmojis(): Promise<void> {
  try {
    const value = await store.load();
    apply(value ? (JSON.parse(value) as Partial<EmojiState>) : {});
  } catch {
    apply({});
  }
}

async function persist(state: EmojiState) {
  const value = JSON.stringify(state);
  await store.save(value);
  apply(state);
  pausedUntil = 0;
}

/** Assigns (or with null removes) premium emoji. Unknown emoji or bad ids are ignored. */
export async function setEmojis(changes: Record<string, string | null>) {
  const next = emojiState();
  for (const [emoji, id] of Object.entries(changes)) {
    const base = strip(emoji);
    if (!known.has(base)) continue;
    if (id === null) delete next.map[base];
    else if (idPattern.test(id)) next.map[base] = id;
  }
  await persist(next);
}

export async function setEmojiEnabled(on: boolean) {
  await persist({ ...emojiState(), enabled: on });
}

export async function clearEmojis() {
  await persist({ enabled, map: {} });
}

const active = () => enabled && pattern !== null && Date.now() >= pausedUntil;

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function wrapText(segment: string) {
  return segment.replace(pattern!, (match) => {
    const id = map.get(strip(match));
    return id ? `<tg-emoji emoji-id="${id}">${match}</tg-emoji>` : match;
  });
}

/** Wraps mapped emoji in HTML text, outside tags, code blocks and existing tg-emoji. */
export function premiumHtml(html: string): string {
  if (!pattern) return html;
  let raw = 0;
  return html
    .split(/(<[^>]*>)/)
    .map((part) => {
      if (part.startsWith("<")) {
        const tag = part.toLowerCase();
        if (/^<(?:code|pre|tg-emoji)\b/.test(tag)) raw++;
        else if (/^<\/(?:code|pre|tg-emoji)>/.test(tag)) raw = Math.max(0, raw - 1);
        return part;
      }
      return raw ? part : wrapText(part);
    })
    .join("");
}

type Button = { text?: string; icon_custom_emoji_id?: string; [key: string]: unknown };

function premiumButton(button: Button): Button {
  if (!button.text || button.icon_custom_emoji_id || !pattern) return button;
  const head = /^\S+/u.exec(button.text)?.[0];
  if (!head) return button;
  const id = map.get(strip(head));
  const rest = button.text.slice(head.length).trim();
  if (!id || !rest) return button;
  return { ...button, text: rest, icon_custom_emoji_id: id };
}

const textMethods = new Set(["sendMessage", "editMessageText"]);
const captionMethods = new Set([
  "sendPhoto",
  "sendDocument",
  "sendVideo",
  "sendAnimation",
  "editMessageCaption",
]);
const markupMethods = new Set([...textMethods, ...captionMethods, "editMessageReplyMarkup"]);

/** The rewritten payload, or undefined when nothing changes. */
export function premiumPayload(
  method: string,
  payload: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!payload || !active() || !markupMethods.has(method)) return undefined;
  let next: Record<string, unknown> | undefined;
  const field = textMethods.has(method) ? "text" : captionMethods.has(method) ? "caption" : null;
  const entitiesField = field === "text" ? "entities" : "caption_entities";
  const value = field ? payload[field] : undefined;
  if (field && typeof value === "string" && !payload[entitiesField]) {
    const mode = payload.parse_mode;
    if (mode === "HTML") {
      const html = premiumHtml(value);
      if (html !== value) next = { ...payload, [field]: html };
    } else if (mode === undefined) {
      const html = premiumHtml(escape(value));
      if (html !== escape(value)) next = { ...payload, [field]: html, parse_mode: "HTML" };
    }
  }
  const markup = payload.reply_markup as { inline_keyboard?: Button[][] } | undefined;
  // Reply keyboards are left alone: their label is the text the client sends back.
  if (markup && Array.isArray(markup.inline_keyboard)) {
    let changed = false;
    const inline_keyboard = markup.inline_keyboard.map((row) =>
      row.map((button) => {
        const out = premiumButton(button);
        if (out !== button) changed = true;
        return out;
      }),
    );
    if (changed) next = { ...(next ?? payload), reply_markup: { ...markup, inline_keyboard } };
  }
  return next;
}

// Errors that also happen without premium emoji; never a reason to pause them.
const unrelated =
  /not modified|message to edit not found|query is too old|chat not found|blocked|deactivated/i;

/** Routes every call through premiumPayload, with the unchanged call as fallback. */
export function installPremiumEmoji(telegram: Telegram): void {
  const marked = telegram as Telegram & { premiumEmoji?: boolean };
  if (marked.premiumEmoji) return;
  marked.premiumEmoji = true;
  telegram.callApi = async function (method, payload, options) {
    // Resolved at call time, so tests can stub Telegram.prototype.callApi.
    const base = Object.getPrototypeOf(telegram).callApi as Telegram["callApi"];
    const call = (body: typeof payload) => base.call(telegram, method, body, options);
    const rewritten = premiumPayload(method, payload as Record<string, unknown>);
    if (!rewritten) return call(payload);
    try {
      return await call(rewritten as typeof payload);
    } catch (error) {
      const description = String((error as { description?: string }).description ?? error);
      if ((error as { code?: number }).code !== 400 || unrelated.test(description)) throw error;
      const result = await call(payload);
      pausedUntil = Date.now() + 10 * 60_000;
      console.error("[telegram] premium emoji rejected; sending plain emoji for 10 minutes");
      return result;
    }
  } as Telegram["callApi"];
}

/**
 * Telegraf builds a fresh Telegram client for every update (ctx.telegram), so
 * the bot's own client and each update's client are both wrapped. Register
 * before any other middleware.
 */
export function installPremiumEmojiBot(bot: Telegraf): void {
  installPremiumEmoji(bot.telegram);
  bot.use((ctx, next) => {
    installPremiumEmoji(ctx.telegram);
    return next();
  });
}

/** Test hook: clear the pause set by a rejected call. */
export function resumePremiumEmoji() {
  pausedUntil = 0;
}
