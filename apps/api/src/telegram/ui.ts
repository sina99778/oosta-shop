// Screen rendering for the admin chat. A tapped button replaces the message it
// sits on (one message per conversation thread) instead of stacking new ones;
// commands and typed shortcuts open a fresh message. Text is HTML.
import { Markup, type Context } from "telegraf";
import type { InlineKeyboardButton } from "telegraf/types";

export type Row = InlineKeyboardButton[];
export type Screen = { text: string; rows: Row[] };

const LIMIT = 4000;

/** Escapes text for Telegram HTML. */
export const esc = (value: string | number) =>
  String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Bot API 9.4 button colors: primary (blue), success (green), danger (red).
// Older Telegram apps ignore the field and show the default style.
export type ButtonStyle = "primary" | "success" | "danger";
export function styled<T extends object>(button: T, style?: ButtonStyle): T {
  return style ? ({ ...button, style } as T) : button;
}

export const cb = (label: string, data: string, style?: ButtonStyle) =>
  styled(Markup.button.callback(label, data), style);
export const homeButton = cb("🏠 منو", "desk:home");

/** Bottom navigation: optional back target, then home. */
export function nav(back?: [label: string, data: string], extra: Row = []): Row {
  return [...extra, ...(back ? [cb("« " + back[0], back[1])] : []), homeButton];
}

/** Lays buttons out two per row. */
export function pairs<T>(buttons: T[]): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < buttons.length; i += 2) rows.push(buttons.slice(i, i + 2));
  return rows;
}

function extra(rows: Row[]) {
  return {
    parse_mode: "HTML" as const,
    link_preview_options: { is_disabled: true },
    ...Markup.inlineKeyboard(rows),
  };
}

const clip = (text: string) => (text.length > LIMIT ? text.slice(0, LIMIT) + "\n…" : text);

/**
 * Shows a screen. From a button on a text message, the message is edited in
 * place; otherwise (command, typed text, photo card) a new message is sent.
 */
export async function show(ctx: Context, screen: Screen, fresh = false): Promise<void> {
  const text = clip(screen.text);
  const message = ctx.callbackQuery?.message;
  if (!fresh && message && "text" in message) {
    try {
      await ctx.editMessageText(text, extra(screen.rows));
      return;
    } catch (error) {
      // Same content (e.g. refresh with nothing new) is not an error.
      if (/not modified/i.test(String((error as { description?: string }).description ?? error)))
        return;
    }
  }
  await ctx.reply(text, extra(screen.rows));
}

/** Short status line for a tapped button, ignoring stale callback errors. */
export const toast = (ctx: Context, text?: string, alert = false) =>
  ctx.callbackQuery
    ? ctx
        .answerCbQuery(text?.slice(0, 190), alert ? { show_alert: true } : undefined)
        .catch(() => {})
    : Promise.resolve();

/** A full-width error screen with a way back. */
export const failure = (text: string, back?: [string, string]): Screen => ({
  text: "⚠️ " + esc(text),
  rows: [nav(back)],
});
