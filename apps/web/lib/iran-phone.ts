import { latinDigits } from "./navigation";

// Mirrors the API's Iranian mobile normalization for inline DigiPay validation.
export function normalizeCellInput(value: string): string | null {
  let normalized = latinDigits(value).replace(/[\s-]/g, "");
  if (normalized.startsWith("+98")) normalized = "0" + normalized.slice(3);
  else if (normalized.startsWith("0098")) normalized = "0" + normalized.slice(4);
  else if (normalized.startsWith("98") && normalized.length === 12)
    normalized = "0" + normalized.slice(2);
  else if (normalized.startsWith("9") && normalized.length === 10) normalized = "0" + normalized;
  return /^09\d{9}$/.test(normalized) ? normalized : null;
}
