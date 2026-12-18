// Shared Persian formatting for bot messages.
import { AppError } from "../utils/httpError";

export const fmtAmount = (n: number) => new Intl.NumberFormat("fa-IR").format(Math.round(n));

export const tehranDateTime = new Intl.DateTimeFormat("fa-IR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Asia/Tehran",
});

/** IRR amounts are shown in toman; other currencies as-is. */
export function displayMoney(amount: number, currency: string) {
  return {
    amount: amount / (currency === "IRR" ? 10 : 1),
    currency: ["IRR", "IRT"].includes(currency) ? "تومان" : currency,
  };
}

/** Single line, no bidi overrides, bounded length. */
export const oneLine = (value: string, max = 85) =>
  value
    .replace(/[\s‪-‮⁦-⁩]+/g, " ")
    .trim()
    .slice(0, max);

// "IR" -> 🇮🇷 (regional-indicator pair); unknown country -> 🌐.
export function countryFlag(cc: string): string {
  if (!/^[A-Z]{2}$/.test(cc)) return "🌐";
  return String.fromCodePoint(...[...cc].map((c) => 127397 + c.charCodeAt(0)));
}

// Bot API URLs embed the token (".../bot<id>:<secret>/method"); network errors quote them.
const tokenPattern = /bot\d+:[\w-]+|\b\d{6,}:[\w-]{20,}\b/gi;
export const redactSecrets = (text: string) => text.replace(tokenPattern, "bot[redacted]");

/**
 * Text safe to show in the admin chat. Application errors keep their message;
 * database, network and Telegram errors are replaced by a generic note (they can
 * contain queries, internal hosts or the bot token) and only their type is logged.
 */
export function errorText(error: unknown): string {
  const name = (error as { name?: unknown } | null)?.name;
  if (error instanceof AppError) return redactSecrets(error.message).slice(0, 500);
  if (
    typeof name === "string" &&
    (/^Prisma/.test(name) ||
      ["FetchError", "TelegramError", "TypeError", "AbortError"].includes(name))
  ) {
    console.error("[telegram] action failed: " + name);
    return "خطای داخلی رخ داد. کمی بعد دوباره تلاش کن یا از پنل سایت اقدام کن.";
  }
  return redactSecrets(error instanceof Error ? error.message : String(error)).slice(0, 500);
}
