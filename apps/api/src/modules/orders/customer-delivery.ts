import { createHash } from "node:crypto";
import translations from "./delivery-fa.json";

const guides: Record<string, string> = translations;
const header = "راهنمای محصول:\n";
const apiFooter = "\n\nراهنمای کامل استفاده از API در اوستا: https://oostaai.store/fa/p/api-guide";

// Translate labels only. Unknown fields can be passwords, recovery codes or signed URLs.
function privateDetails(notes: string | null) {
  if (!notes) return null;
  return (
    notes
      .split(/\r?\n/)
      .filter(
        (line) =>
          !/^\s*(?:(?:support|contact|notification channel|video tutorial|bot link)\s*[:·-]\s*)(?:https?:\/\/t\.me\/[\w/]+|@\w+bot)\s*$/i.test(
            line,
          ),
      )
      .map((line) =>
        line
          .replace(/^recovery (?:e-?mail|mail)\s*:/i, "ایمیل بازیابی:")
          .replace(/^otp link\s*:/i, "لینک دریافت کد ورود:")
          .replace(/^(?:expiry date|expires on)\s*:/i, "تاریخ انقضا:")
          .replace(/^mail password\s*:/i, "رمز ایمیل:")
          .replace(
            /^(?:do not|don't) change (?:the |your )?password[.!]?$/i,
            "رمز عبور را تغییر ندهید.",
          )
          .replace(/^(?:do not|don't) change (?:the |your )?email[.!]?$/i, "ایمیل را تغییر ندهید."),
      )
      .join("\n") || null
  );
}

// Only the catalog section is public copy. Never put free-form account data in a guide.
// Match the sanitized text saved at purchase, including for previously delivered orders.
export const guidePrefix = "delivery-guide:";
export function guideKey(description: string) {
  return createHash("sha256").update(description.trim()).digest("hex");
}
export function defaultGuide(key: string) {
  return guides[key] ?? null;
}

export function noteKey(notes: string | null) {
  if (!notes) return null;
  const at = notes.startsWith(header) ? 0 : notes.lastIndexOf("\n\n" + header);
  if (at < 0) return null;
  const start = at === 0 ? header.length : at + 2 + header.length;
  return {
    at,
    digest: guideKey(notes.slice(start, notes.endsWith(apiFooter) ? -apiFooter.length : undefined)),
  };
}

export function customerDelivery(notes: string | null, overrides?: Map<string, string>) {
  if (!notes) return { deliveryInstructions: null, deliveryGuide: null };
  const key = noteKey(notes);
  if (!key) return { deliveryInstructions: privateDetails(notes), deliveryGuide: null };
  const { at, digest } = key;
  return {
    deliveryInstructions: privateDetails(notes.slice(0, at)),
    deliveryGuide:
      overrides?.get(digest) ??
      guides[digest] ??
      "راهنمای فارسی این نسخه هنوز آماده نیست. پیش از فعال‌سازی، از پشتیبانی همین سفارش راهنمایی بگیرید.",
  };
}
