"use client";

import Link from "next/link";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/use-api";
import { Badge } from "@/components/ui/badge";
import { invoiceStatusMeta } from "@/lib/invoice-status";
import { formatDate, formatPrice } from "@/lib/format";
import type { Locale } from "@/lib/i18n";
import type { CustomInvoiceDetail } from "@/lib/types";
import styles from "./account.module.css";

// Custom (FX) invoices the admin issued to this account. Shown only when there are any,
// so a customer who lost the invoice link can still reach and pay it.
export function DashboardInvoices({ locale }: { locale: Locale }) {
  const fa = locale === "fa";
  const { token, user } = useAuth();
  const { data, error } = useApi<{ invoices: CustomInvoiceDetail[] }>(
    token && user?.role === "USER" ? "/invoices/my" : null,
    token ?? undefined,
  );
  const invoices = data?.invoices ?? [];
  if (error || invoices.length === 0) return null;

  return (
    <section
      id="account-invoices"
      className={styles.ordersCard}
      aria-labelledby="account-invoices-title"
    >
      <div className={styles.ordersHead}>
        <h2 id="account-invoices-title">{fa ? "فاکتورهای من" : "My invoices"}</h2>
      </div>
      <table className={styles.ordersTable}>
        <caption className="sr-only">{fa ? "فاکتورهای من" : "My invoices"}</caption>
        <thead>
          <tr>
            <th scope="col">{fa ? "شماره" : "Invoice"}</th>
            <th scope="col">{fa ? "عنوان و تاریخ" : "Title & date"}</th>
            <th scope="col">{fa ? "وضعیت" : "Status"}</th>
            <th scope="col">{fa ? "مبلغ" : "Amount"}</th>
            <th scope="col">
              <span className="sr-only">{fa ? "اقدام" : "Action"}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {invoices.map((invoice) => {
            const href = `/${locale}/invoice/${encodeURIComponent(invoice.code)}`;
            const meta = invoiceStatusMeta(invoice.status, fa);
            const tone =
              meta.tone === "success" ? "success" : meta.tone === "danger" ? "danger" : "muted";
            const awaitingPayment = invoice.status === "PENDING";
            return (
              <tr key={invoice.id} data-tone={tone}>
                <td data-label={fa ? "شماره" : "Invoice"}>
                  <Link href={href} className={styles.orderNo}>
                    <bdi dir="ltr">{invoice.code}</bdi>
                  </Link>
                </td>
                <td data-label={fa ? "عنوان و تاریخ" : "Title & date"}>
                  <span className={styles.orderItems}>
                    <bdi>{invoice.title}</bdi>
                  </span>
                  <time dateTime={invoice.createdAt} className={styles.orderDate}>
                    {formatDate(invoice.createdAt, locale)}
                  </time>
                </td>
                <td data-label={fa ? "وضعیت" : "Status"}>
                  <Badge tone={meta.tone}>{meta.label}</Badge>
                </td>
                <td data-label={fa ? "مبلغ" : "Amount"} className={styles.orderAmount}>
                  {formatPrice(invoice.amountIrr, "IRR", locale)}
                </td>
                <td className={styles.orderAction}>
                  <Link href={href} className={awaitingPayment ? styles.payButton : styles.viewButton}>
                    {awaitingPayment ? (fa ? "پرداخت" : "Pay") : fa ? "مشاهده" : "View"}
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
