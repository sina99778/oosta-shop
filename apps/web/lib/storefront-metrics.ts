import { assetUrl } from "./api";

type Step =
  | "product_viewed"
  | "plan_selected"
  | "quote_received"
  | "plan_login_started"
  | "plan_restored"
  | "add_to_cart"
  | "cart_viewed"
  | "payment_method_selected";

export function trackStorefrontStep(step: Step) {
  void fetch(assetUrl("/track"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "omit",
    referrerPolicy: "no-referrer",
    body: JSON.stringify({ step }),
    keepalive: true,
  }).catch(() => {});
}

export function trackGaAddToCart(slug: string, valueIrr?: number) {
  try {
    if (typeof window === "undefined") return;
    const gtag = (window as { gtag?: (...args: unknown[]) => void }).gtag;
    if (typeof gtag !== "function") return;
    gtag("event", "add_to_cart", {
      currency: "IRR",
      ...(valueIrr && Number.isFinite(valueIrr) && valueIrr > 0
        ? { value: Math.round(valueIrr) }
        : {}),
      items: [{ item_id: slug }],
    });
  } catch {
    /* Optional analytics must not interrupt checkout. */
  }
}

const returnKey = "oosta-plan-return";

// Called only after login/signup succeeds. The selection stays in this tab.
export function rememberPlanReturn(destination: string) {
  try {
    sessionStorage.removeItem(returnKey);
    const url = new URL(destination, window.location.origin);
    const plan = url.searchParams.get("plan");
    if (
      url.origin === window.location.origin &&
      /^\/(fa|en)\/products\/[^/]+$/.test(url.pathname) &&
      plan
    ) {
      sessionStorage.setItem(returnKey, JSON.stringify([url.pathname, plan]));
    }
  } catch {
    /* Storage may be disabled. */
  }
}

export function consumePlanReturn(locale: string, slug: string, plan: string | null) {
  try {
    const marker = sessionStorage.getItem(returnKey);
    if (!marker) return;
    sessionStorage.removeItem(returnKey);
    if (
      plan &&
      marker === JSON.stringify([`/${locale}/products/${encodeURIComponent(slug)}`, plan])
    ) {
      trackStorefrontStep("plan_restored");
    }
  } catch {
    /* Optional analytics must not interrupt checkout. */
  }
}
