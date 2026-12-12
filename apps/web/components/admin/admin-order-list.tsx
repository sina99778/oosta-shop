import Link from "next/link";
import { formatDate, formatPrice } from "@/lib/format";
import type { Locale } from "@/lib/i18n";
import type { AdminStats } from "@/lib/types";
import styles from "./admin.module.css";

type AdminOrderRow = AdminStats["recentOrders"][number] & { paymentProvider?: string | null };

function providerLabel(provider: string | null | undefined, fa: boolean): string {
  if (provider === "SNAPPPAY") return fa ? "اسنپ‌پی" : "Snapp! Pay";
  if (provider === "ZARINPAL") return fa ? "زرین‌پال" : "Zarinpal";
  if (provider === "PAYSTAR") return fa ? "پی‌استار" : "PayStar";
  if (provider === "DIGIPAY") return fa ? "دیجی‌پی" : "DigiPay";
  if (provider === "WALLET") return fa ? "کیف پول" : "Wallet";
  if (provider === "CARD_TO_CARD") return fa ? "کارت‌به‌کارت" : "Card transfer";
  if (provider === "MANUAL") return fa ? "دستی" : "Manual";
  return "—";
}

export function orderTone(status: string): "paid" | "attention" | "failed" | "neutral" {
  if (status === "PAID") return "paid";
  if (status === "PENDING_REVIEW" || status === "PAID_PENDING_FULFILLMENT") return "attention";
  if (status === "FAILED" || status === "REJECTED") return "failed";
  return "neutral";
}

/**
 * Orders table (Figma "Admin / سفارش‌ها"). `contacts` adds the customer's contact,
 * date and payment method for the full orders page; the overview keeps it short.
 */
export function AdminOrderList({
  orders,
  locale,
  statuses,
  contacts = false,
}: {
  orders: AdminOrderRow[];
  locale: Locale;
  statuses: Record<string, string>;
  contacts?: boolean;
}) {
  const fa = locale === "fa";
  const head = fa
    ? {
        order: "سفارش",
        customer: "مشتری",
        date: "تاریخ",
        payment: "پرداخت",
        status: "وضعیت",
        total: contacts ? "مجموع" : "مبلغ",
        action: "اقدام",
      }
    : {
        order: "Order",
        customer: "Customer",
        date: "Date",
        payment: "Payment",
        status: "Status",
        total: contacts ? "Total" : "Amount",
        action: "Action",
      };
  return (
    <table className={styles.ordersTable} data-mode={contacts ? "full" : "compact"}>
      <thead>
        <tr>
          <th scope="col">{head.order}</th>
          <th scope="col">{head.customer}</th>
          {contacts && <th scope="col">{head.date}</th>}
          {contacts && <th scope="col">{head.payment}</th>}
          <th scope="col">{head.status}</th>
          <th scope="col">{head.total}</th>
          <th scope="col">
            <span className="sr-only">{head.action}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {orders.map((order) => {
          const href = `/${locale}/admin/orders/${order.id}`;
          const contact = contacts ? (order.user.email ?? order.user.phone) : null;
          const status = order.paymentStatus;
          const amount =
            fa && order.currency === "IRT"
              ? formatPrice(order.totalAmount * 10, "IRR", locale)
              : formatPrice(order.totalAmount, order.currency, locale);
          return (
            <tr key={order.id}>
              <td data-label={head.order}>
                <Link href={href} className={styles.orderId}>
                  <bdi>#{order.id.slice(-8)}</bdi>
                </Link>
              </td>
              <td data-label={head.customer}>
                <strong className={styles.customerName} dir="auto">
                  {order.user.name}
                </strong>
                {contact && (
                  <small className={styles.customerContact}>
                    <bdi>{contact}</bdi>
                  </small>
                )}
              </td>
              {contacts && (
                <td data-label={head.date} className={styles.orderDate}>
                  <time dateTime={order.createdAt}>{formatDate(order.createdAt, locale)}</time>
                </td>
              )}
              {contacts && (
                <td data-label={head.payment}>{providerLabel(order.paymentProvider, fa)}</td>
              )}
              <td data-label={head.status}>
                <span className={styles.statusPill} data-tone={orderTone(status)}>
                  <span aria-hidden="true" />
                  {statuses[status] ?? status}
                </span>
              </td>
              <td data-label={head.total} className={styles.orderAmount}>
                {amount}
              </td>
              <td className={styles.orderAction}>
                <Link href={href} className={styles.rowButton}>
                  {contacts ? (fa ? "مدیریت" : "Manage") : fa ? "مشاهده" : "View"}
                  <span className="sr-only">
                    {" "}
                    <bdi>#{order.id.slice(-8)}</bdi>
                  </span>
                </Link>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
