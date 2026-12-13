"use client";

import Link from "next/link";
import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/use-api";
import { formatDate, formatPrice } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { QueryError } from "@/components/query-error";
import { PaginationControls } from "@/components/pagination-controls";
import type { Locale } from "@/lib/i18n";
import type { Dictionary } from "@/app/[locale]/dictionaries";
import type { AdminRefundReport } from "@/lib/types";
import styles from "./admin.module.css";

const RANGES = [
  { days: 7, fa: "۷ روز", en: "7 days" },
  { days: 30, fa: "۳۰ روز", en: "30 days" },
  { days: 90, fa: "۹۰ روز", en: "90 days" },
  { days: 0, fa: "همه", en: "All" },
] as const;

const DESTINATIONS = [
  { value: "", fa: "همه", en: "All" },
  { value: "WALLET", fa: "کیف پول", en: "Wallet" },
  { value: "CARD", fa: "کارت بانکی", en: "Bank card" },
  { value: "GATEWAY", fa: "اسنپ‌پی", en: "SnappPay" },
] as const;

export function AdminRefunds({ locale, dict }: { locale: Locale; dict: Dictionary }) {
  const fa = locale === "fa";
  const { token } = useAuth();
  const [days, setDays] = useState<number>(30);
  const [destination, setDestination] = useState("");
  const [page, setPage] = useState(1);
  // Day-aligned start so the query string (and the cached request) stays stable within a day.
  const [from] = useState(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return start.getTime();
  });

  const query = new URLSearchParams({ page: String(page) });
  if (days) query.set("from", new Date(from - (days - 1) * 86400000).toISOString());
  if (destination) query.set("destination", destination);

  const { data, loading, error, refetch } = useApi<AdminRefundReport>(
    token ? `/admin/refunds?${query}` : null,
    token ?? undefined,
  );
  const money = (value: number) => formatPrice(value, "IRR", locale);

  return (
    <div className={styles.dashboard}>
      <header className={styles.dashboardHeader}>
        <div>
          <h1>{fa ? "بازپرداخت‌ها" : "Refunds"}</h1>
          <p className={styles.today}>
            {fa
              ? "همهٔ بازپرداخت‌های ثبت‌شده توسط مدیران، به کیف پول یا کارت بانکی، با دلیل و نام ثبت‌کننده."
              : "Every refund recorded by admins, to wallets or bank cards, with reason and actor."}
          </p>
        </div>
        <button type="button" className={styles.quietButton} onClick={refetch} disabled={loading}>
          {fa ? "به‌روزرسانی" : "Refresh"}
        </button>
      </header>

      <div className={styles.orderFilters}>
        <div className={styles.pills} role="group" aria-label={fa ? "بازهٔ زمانی" : "Period"}>
          {RANGES.map((range) => (
            <button
              key={range.days}
              type="button"
              aria-pressed={days === range.days}
              onClick={() => {
                setDays(range.days);
                setPage(1);
              }}
            >
              {fa ? range.fa : range.en}
            </button>
          ))}
        </div>
        <div className={styles.pills} role="group" aria-label={fa ? "مقصد" : "Destination"}>
          {DESTINATIONS.map((option) => (
            <button
              key={option.value || "all"}
              type="button"
              aria-pressed={destination === option.value}
              onClick={() => {
                setDestination(option.value);
                setPage(1);
              }}
            >
              {fa ? option.fa : option.en}
            </button>
          ))}
        </div>
      </div>

      {loading && !data ? (
        <div className={styles.panel} role="status">
          <Spinner className="size-5" />
        </div>
      ) : error || !data ? (
        <QueryError
          message={fa ? "خطا در بارگذاری بازپرداخت‌ها." : "Failed to load refunds."}
          onRetry={refetch}
        />
      ) : (
        <>
          <dl className={styles.metrics}>
            <div className={styles.metric}>
              <dt>{fa ? "جمع بازپرداخت" : "Total refunded"}</dt>
              <dd>{money(data.totals.walletIrr + data.totals.cardIrr + data.totals.gatewayIrr)}</dd>
              <small>
                {fa ? `${data.pagination.total.toLocaleString("fa-IR")} مورد` : `${data.pagination.total} refunds`}
              </small>
            </div>
            <div className={styles.metric}>
              <dt>{fa ? "به کیف پول" : "To wallets"}</dt>
              <dd>{money(data.totals.walletIrr)}</dd>
            </div>
            <div className={styles.metric}>
              <dt>{fa ? "کارت به کارت" : "Bank transfers"}</dt>
              <dd>{money(data.totals.cardIrr)}</dd>
            </div>
            <div className={styles.metric}>
              <dt>{fa ? "برگشت از اسنپ‌پی" : "Through SnappPay"}</dt>
              <dd>{money(data.totals.gatewayIrr)}</dd>
            </div>
          </dl>

          <div className={`${styles.panel} ${styles.tablePanel}`}>
            {data.items.length === 0 ? (
              <p className={styles.empty}>
                {fa ? "در این بازه بازپرداختی ثبت نشده." : "No refunds in this period."}
              </p>
            ) : (
              <div style={{ overflowX: "auto", margin: 0 }}>
                <table className={styles.ordersTable}>
                  <thead>
                    <tr>
                      <th scope="col">{fa ? "تاریخ" : "Date"}</th>
                      <th scope="col">{fa ? "مشتری" : "Customer"}</th>
                      <th scope="col">{fa ? "سفارش" : "Order"}</th>
                      <th scope="col">{fa ? "مبلغ" : "Amount"}</th>
                      <th scope="col">{fa ? "مقصد" : "Destination"}</th>
                      <th scope="col">{fa ? "دلیل و ثبت‌کننده" : "Reason & admin"}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((row) => (
                      <tr key={row.id}>
                        <td className={styles.orderDate}>{formatDate(row.createdAt, locale)}</td>
                        <td>
                          <Link href={`/${locale}/admin/users/${row.user.id}`} className={styles.customerName}>
                            {row.user.name}
                          </Link>
                          <small className={styles.customerContact} dir="ltr">
                            {row.user.phone ?? row.user.email ?? ""}
                          </small>
                        </td>
                        <td>
                          <Link href={`/${locale}/admin/orders/${row.order.id}`} className={styles.orderId} dir="ltr">
                            #{row.order.id.slice(-8)}
                          </Link>
                          <small className={styles.customerContact}>
                            {row.itemCount === 0
                              ? fa
                                ? `کاهش مبلغ · سفارش ${money(row.order.totalAmount)}`
                                : `Price reduction · order ${money(row.order.totalAmount)}`
                              : fa
                                ? `${row.itemCount.toLocaleString("fa-IR")} قلم از ${money(row.order.totalAmount)}`
                                : `${row.itemCount} line(s) of ${money(row.order.totalAmount)}`}
                          </small>
                        </td>
                        <td>
                          <strong>{money(row.amountIrr)}</strong>
                        </td>
                        <td>
                          <Badge
                            tone={
                              row.destination === "WALLET"
                                ? "success"
                                : row.destination === "GATEWAY"
                                  ? "default"
                                  : "primary"
                            }
                          >
                            {row.destination === "WALLET"
                              ? fa
                                ? "کیف پول"
                                : "Wallet"
                              : row.destination === "GATEWAY"
                                ? fa
                                  ? "اسنپ‌پی"
                                  : "SnappPay"
                                : fa
                                  ? "کارت"
                                  : "Card"}
                          </Badge>
                          {row.reference && (
                            <small className={styles.customerContact} dir="ltr">
                              {row.reference}
                            </small>
                          )}
                        </td>
                        <td>
                          <span dir="auto">{row.reason}</span>
                          {row.actor?.name && <small className={styles.customerContact}>{row.actor.name}</small>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {data.pagination.totalPages > 1 && (
              <div style={{ margin: "12px 16px" }}>
                <PaginationControls pagination={data.pagination} onPage={setPage} labels={dict.common} />
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
