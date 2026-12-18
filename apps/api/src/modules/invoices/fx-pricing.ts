import { AppError } from "../../utils/httpError";

export type SupportedForeignCurrency = "USD" | "EUR";
export type CurrencyFeeTier = "UNDER_20" | "20_TO_100" | "OVER_100";

export type CurrencyPaymentCalculation = {
  currency: SupportedForeignCurrency;
  amount: number;
  rateIrr: number;
  rateToman: number;
  tier: CurrencyFeeTier;
  feeType: "FLAT" | "PERCENT";
  feeValue: number;
  feeForeign: number;
  totalForeign: number;
  baseIrr: number;
  baseToman: number;
  feeIrr: number;
  feeToman: number;
  totalIrr: number;
  totalToman: number;
};

/**
 * Computes tiered service fee and Toman/IRR payable total for foreign-currency payments:
 * - amount < 20: flat 1.5 (USD/EUR)
 * - 20 <= amount <= 100: 10%
 * - amount > 100: 8%
 */
export function calculateCurrencyPayment(
  currency: SupportedForeignCurrency,
  amount: number,
  rateIrr: number,
): CurrencyPaymentCalculation {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new AppError(400, "INVALID_FX_AMOUNT", "Foreign currency amount must be positive");
  }
  if (!Number.isFinite(rateIrr) || rateIrr <= 0) {
    throw new AppError(400, "INVALID_FX_RATE", "Exchange rate must be positive");
  }

  let tier: CurrencyFeeTier;
  let feeType: "FLAT" | "PERCENT";
  let feeValue: number;
  let feeForeign: number;

  if (amount < 20) {
    tier = "UNDER_20";
    feeType = "FLAT";
    feeValue = 1.5;
    feeForeign = 1.5;
  } else if (amount <= 100) {
    tier = "20_TO_100";
    feeType = "PERCENT";
    feeValue = 10;
    feeForeign = amount * 0.1;
  } else {
    tier = "OVER_100";
    feeType = "PERCENT";
    feeValue = 8;
    feeForeign = amount * 0.08;
  }

  const roundedFeeForeign = Math.round(feeForeign * 100) / 100;
  const totalForeign = Math.round((amount + roundedFeeForeign) * 100) / 100;
  // Round IRR values to whole Toman (multiples of 10) so all IRR/IRT gateways accept them cleanly.
  const baseIrr = Math.max(10, Math.round((amount * rateIrr) / 10) * 10);
  const feeIrr = Math.max(10, Math.round((roundedFeeForeign * rateIrr) / 10) * 10);
  const totalIrr = baseIrr + feeIrr;

  return {
    currency,
    amount,
    rateIrr,
    rateToman: Math.round(rateIrr / 10),
    tier,
    feeType,
    feeValue,
    feeForeign: roundedFeeForeign,
    totalForeign,
    baseIrr,
    baseToman: baseIrr / 10,
    feeIrr,
    feeToman: feeIrr / 10,
    totalIrr,
    totalToman: totalIrr / 10,
  };
}
