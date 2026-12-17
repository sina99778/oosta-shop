import { purchaseTrustSummary, type ProductVariant, type SellerTerms } from "@/lib/product-variant";

export type CartTermsData = {
  label: string;
  durationDays?: number | null;
  variant?: ProductVariant | null;
  sellerTerms?: SellerTerms;
};

export function CartTerms({ plan, fa }: { plan: CartTermsData; fa: boolean }) {
  const summary = purchaseTrustSummary(plan, fa ? "fa" : "en");
  const needsCard =
    /\b(?:card required|needs? card|card needed)\b/i.test(plan.label) &&
    !/\b(?:no|not|without)\s+(?:credit\s+)?card/i.test(plan.label);
  return (
    <div className="mt-1 grid gap-1 text-xs leading-6 text-muted">
      <span>{summary.access}</span>
      <span>{summary.warranty}</span>
      <span>{summary.delivery}</span>
      {plan.variant?.delivery === "MANUAL" && (
        <span>
          {fa ? "تا ۲ ساعت در بازهٔ ۹ تا ۲۱ تهران" : "Up to 2 hours during 09:00–21:00 Tehran time"}
        </span>
      )}
      {plan.variant?.fulfillment === "INVITE" && (
        <span>
          {fa ? "دسترسی به ایمیل دعوت‌نامه لازم است." : "Access to the invite email is required."}
        </span>
      )}
      {plan.variant?.fulfillment === "UPGRADE" && (
        <span>{fa ? "حساب فعال خودتان لازم است." : "An existing account is required."}</span>
      )}
      {needsCard && (
        <span>{fa ? "فعال‌سازی نیاز به کارت دارد." : "Card required to activate."}</span>
      )}
    </div>
  );
}
