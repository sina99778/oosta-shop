import { latinDigits } from "./navigation";

export function parseMoney(raw: string, toman = false): number {
  const value = latinDigits(raw.trim()).replace(/٫/g, ".");
  // Reject malformed grouping instead of silently shifting the decimal point.
  if (
    !/^(?:\d+|[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d{0,2}(?:٬\d{3})+)(?:\.\d{1,2})?$/.test(value) ||
    (toman && value.includes("."))
  )
    return NaN;
  const amount = Number(value.replace(/[,٬]/g, ""));
  return amount > 0 && amount <= (toman ? 500_000_000 : 100_000) ? amount : NaN;
}
