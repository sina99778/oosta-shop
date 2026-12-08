import Link from "next/link";
import type { Locale } from "@/lib/i18n";
import type { PaymentConfig } from "@/lib/types";
import styles from "./home.module.css";

export type TrustPayment = Pick<PaymentConfig, "online" | "digipay" | "cardToCard"> | null;

// Shared by both home variants. Every line restates the published warranty/refund policy
// (lib/site-policies.ts); the installment line follows the live DigiPay switch.
export function TrustIcon({ kind }: { kind: string }) {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      focusable="false"
    >
      {kind === "pay" && (
        <>
          <rect x="2.5" y="5.5" width="19" height="13" rx="2.5" />
          <path d="M2.5 10h19M6.5 15h3" />
        </>
      )}
      {kind === "installments" && (
        <>
          <rect x="3" y="4.5" width="18" height="16" rx="2.5" />
          <path d="M3 9.5h18M8 2.75v3.5M16 2.75v3.5M7.5 14h2M11 14h2M14.5 14h2M7.5 17h2" />
        </>
      )}
      {kind === "deliver" && (
        <>
          <path d="M12 3 3.5 7.5v9L12 21l8.5-4.5v-9L12 3Z" />
          <path d="m3.5 7.5 8.5 4.5 8.5-4.5M12 12v9" />
        </>
      )}
      {kind === "shield" && (
        <>
          <path d="M12 2.75 4.5 5.75v5.5c0 4.8 3.2 8.95 7.5 10.25 4.3-1.3 7.5-5.45 7.5-10.25v-5.5L12 2.75Z" />
          <path d="m9 12.2 2.1 2.1 4.2-4.3" />
        </>
      )}
      {kind === "refund" && (
        <>
          <path d="M3.5 12a8.5 8.5 0 1 0 2.5-6" />
          <path d="M3.5 3.5V8H8" />
          <path d="M12 8v4l2.5 2" />
        </>
      )}
    </svg>
  );
}

export type TrustItem = { icon: string; title: string; body: string };

/** Payment, delivery and refund promises shared by the home pages and the product page. */
export function trustItems(locale: Locale, payment: TrustPayment): TrustItem[] {
  const fa = locale === "fa";
  const installments = Boolean(payment?.digipay);
  return (
    fa
      ? [
          {
            icon: "pay",
            title: "پرداخت امن",
            body: "پرداخت از طریق امن‌ترین درگاه‌های مجاز بانکی.",
          },
          installments && {
            icon: "installments",
            title: "پرداخت قسطی",
            body: "خرید اقساطی با درگاه دیجی‌پی؛ اسنپ‌پی هم به‌زودی اضافه می‌شود.",
          },
          {
            icon: "deliver",
            title: "تحویل در حساب کاربری",
            body: "تحویل خودکار پس از تأیید پرداخت؛ تحویل دستی حداکثر ۲ ساعت در ساعات کاری.",
          },
          {
            icon: "shield",
            title: "ضمانت ورود اوستا",
            body: "هر پلن دست‌کم سلامت تحویل و اولین ورود را پوشش می‌دهد.",
          },
          {
            icon: "refund",
            title: "بازگشت وجه",
            body: "اگر تحویل ممکن نشود، مبلغ تا ۷۲ ساعت کاری پس از تأیید تیکت برمی‌گردد.",
          },
        ]
      : [
          {
            icon: "pay",
            title: "Secure payment",
            body: "Pay through the most secure licensed payment gateways.",
          },
          installments && {
            icon: "installments",
            title: "Pay in instalments",
            body: "Instalment checkout with DigiPay; SnapPay is coming soon.",
          },
          {
            icon: "deliver",
            title: "Delivered to your account",
            body: "Automatic delivery after payment approval; manual delivery within 2 hours during working hours.",
          },
          {
            icon: "shield",
            title: "Oosta sign-in guarantee",
            body: "Every plan covers at least working delivery and the first sign-in.",
          },
          {
            icon: "refund",
            title: "Refunds",
            body: "If delivery is not possible, you are refunded within 72 business hours of ticket review.",
          },
        ]
  ).filter((item): item is TrustItem => item !== false);
}

export function HomeTrust({ locale, payment }: { locale: Locale; payment: TrustPayment }) {
  const fa = locale === "fa";
  const base = `/${locale}`;
  const trust = trustItems(locale, payment);

  return (
    <section className={styles.trust} aria-labelledby="trust-title">
      <div className={styles.wrap}>
        <h2 id="trust-title" className="sr-only">
          {fa ? "چرا از اوستا بخرم؟" : "Why buy from Oosta?"}
        </h2>
        <ul className={styles.trustList}>
          {trust.map((item) => (
            <li key={item.icon}>
              <span className={styles.trustIcon} aria-hidden="true">
                <TrustIcon kind={item.icon} />
              </span>
              <span>
                <strong>{item.title}</strong>
                <small>{item.body}</small>
              </span>
            </li>
          ))}
        </ul>
        <Link prefetch={false} href={`${base}/p/return-policy`} className={styles.trustLink}>
          {fa ? "شرایط کامل ضمانت و بازگشت وجه" : "Full warranty and refund terms"}
          <span aria-hidden="true">{fa ? "←" : "→"}</span>
        </Link>
      </div>
    </section>
  );
}
