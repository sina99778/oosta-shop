// Shared Persian formatting for bot messages.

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

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
