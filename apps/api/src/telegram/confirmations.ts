// Single-use, short-lived confirmation tokens for callback buttons.
// The token (16 base64url chars) fits Telegram's 64-byte callback_data limit and
// carries no meaning; the pending operation stays on the server.
import { randomBytes } from "node:crypto";

export const tokenPattern = "[A-Za-z0-9_-]{16}";

export function createConfirmations<T>(ttlMs = 120_000, max = 100) {
  const pending = new Map<string, { value: T; expiresAt: number }>();
  return {
    issue(value: T): string {
      const now = Date.now();
      for (const [key, entry] of pending) if (entry.expiresAt <= now) pending.delete(key);
      if (pending.size >= max) pending.delete(pending.keys().next().value!);
      const token = randomBytes(12).toString("base64url");
      pending.set(token, { value, expiresAt: now + ttlMs });
      return token;
    },
    /** Returns the operation once; later calls and expired tokens return undefined. */
    take(token: string): T | undefined {
      const entry = pending.get(token);
      pending.delete(token);
      return entry && entry.expiresAt > Date.now() ? entry.value : undefined;
    },
  };
}

export const expiredText =
  "این تأیید منقضی شده یا قبلاً استفاده شده است. دوباره از ابتدا اقدام کن.";
