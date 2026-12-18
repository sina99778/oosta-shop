"use client";

import Link from "next/link";
import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/use-api";
import { QueryError } from "@/components/query-error";
import { Spinner } from "@/components/ui/spinner";
import { formatPrice } from "@/lib/format";
import type { Locale } from "@/lib/i18n";
import type { AdminStats } from "@/lib/types";
import type { Dictionary } from "@/app/[locale]/dictionaries";
import { BluStatusCard } from "./blu-status-card";
import { AdminOrderList } from "./admin-order-list";
import styles from "./admin.module.css";

const PROVIDER_LABELS: Record<string, [string, string]> = {
  SNAPPPAY: ["اسنپ‌پی", "Snapp! Pay"],
  ZARINPAL: ["زرین‌پال", "Zarinpal"],
  PAYSTAR: ["پی‌استار", "PayStar"],
  DIGIPAY: ["دیجی‌پی", "DigiPay"],
  WALLET: ["کیف پول", "Wallet"],
  CARD_TO_CARD: ["کارت‌به‌کارت", "Card transfer"],
  MANUAL: ["تست / دستی", "Manual"],
  STRIPE: ["استرایپ", "Stripe"],
};

function SalesChart({
  data,
  locale,
  noData,
  dayCount,
}: {
  data: AdminStats;
  locale: Locale;
  noData: string;
  dayCount: 7 | 14;
}) {
  const fa = locale === "fa";
  const timeZone = "Asia/Tehran";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(new Date());
  const fields = Object.fromEntries(parts.map(({ type, value }) => [type, Number(value)]));
  const end = new Date(Date.UTC(fields.year, fields.month - 1, fields.day));
  const byDay = new Map(data.salesByDay.map((day) => [day.day, day]));
  const number = new Intl.NumberFormat(fa ? "fa-IR" : "en-US");
  const date = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone });
  const shortDate = new Intl.DateTimeFormat(locale, { day: "numeric", timeZone });
  const days = Array.from({ length: dayCount }, (_, index) => {
    const at = new Date(end);
    at.setUTCDate(end.getUTCDate() - (dayCount - 1) + index);
    const entry = byDay.get(at.toISOString().slice(0, 10));
    return { at, count: entry?.count ?? 0, revenue: entry?.revenue ?? 0 };
  });
  const maxRevenue = Math.max(1, ...days.map((day) => day.revenue));
  const revenue = days.reduce((total, day) => total + day.revenue, 0);
  const count = days.reduce((total, day) => total + day.count, 0);

  return (
    <>
      <div className={styles.chartTotal}>
        <strong>{formatPrice(revenue, data.currency, locale)}</strong>
        <span>
          {count
            ? fa
              ? `${number.format(count)} سفارش تحویل‌شده`
              : `${number.format(count)} delivered orders`
            : noData}
        </span>
      </div>
      <div className={styles.chart} aria-hidden="true">
        <div className={`${styles.bars} ${dayCount === 14 ? styles.bars14 : ""}`}>
          {days.map(({ at, count, revenue }) => (
            <div
              className={styles.barSlot}
              key={at.toISOString()}
              title={`${date.format(at)} · ${formatPrice(revenue, data.currency, locale)} · ${number.format(count)}`}
            >
              <span
                className={styles.bar}
                data-empty={revenue <= 0}
                data-today={at.getTime() === end.getTime()}
                style={{ height: `${Math.max(1, (revenue / maxRevenue) * 100)}%` }}
              />
            </div>
          ))}
        </div>
        <div className={`${styles.axis} ${dayCount === 14 ? styles.axis14 : ""}`}>
          {days.map(({ at }, index) => (
            <span key={at.toISOString()}>
              {index === dayCount - 1
                ? fa
                  ? "امروز"
                  : "Today"
                : dayCount === 14
                  ? shortDate.format(at)
                  : date.format(at)}
            </span>
          ))}
        </div>
      </div>
      <details className={styles.chartDetails}>
        <summary>{fa ? "جزئیات فروش روزانه" : "Daily sales details"}</summary>
        <table className={styles.dailyTable}>
          <thead>
            <tr>
              <th scope="col">{fa ? "روز" : "Day"}</th>
              <th scope="col">{fa ? "سفارش" : "Orders"}</th>
              <th scope="col">{fa ? "مبلغ" : "Revenue"}</th>
            </tr>
          </thead>
          <tbody>
            {days.map(({ at, count, revenue }) => (
              <tr key={at.toISOString()}>
                <td>{date.format(at)}</td>
                <td>{number.format(count)}</td>
                <td>{formatPrice(revenue, data.currency, locale)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </>
  );
}

export function AdminDashboard({ locale, dict }: { locale: Locale; dict: Dictionary }) {
  const { token } = useAuth();
  const [chartDays, setChartDays] = useState<7 | 14>(7);
  const t = dict.admin.dash;
  const fa = locale === "fa";
  const base = `/${locale}/admin`;
  const number = new Intl.NumberFormat(fa ? "fa-IR" : "en-US");
  const statusMap = dict.dashboard.status as Record<string, string>;
  const { data, loading, error, refetch } = useApi<AdminStats>(
    token ? "/admin/stats" : null,
    token ?? undefined,
  );

  const stats = data
    ? [
        { label: t.revenue30, value: formatPrice(data.revenue30, data.currency, locale) },
        {
          label: t.paidOrders,
          value: number.format(data.paidOrders),
          note: fa
            ? `از ${number.format(data.totalOrders)} سفارش`
            : `of ${number.format(data.totalOrders)} orders`,
        },
        { label: t.customers, value: number.format(data.customers) },
        { label: t.revenue, value: formatPrice(data.revenueTotal, data.currency, locale) },
      ]
    : [];

  const queues = data?.actionQueues;
  const maxGatewayRev = Math.max(
    1,
    ...(data?.paymentBreakdown30?.map((row) => row.revenueIrr) ?? [1]),
  );

  return (
    <div className={styles.dashboard}>
      <header className={styles.dashboardHeader}>
        <div>
          <h1>{fa ? "نمای کلی فروشگاه" : "Store overview"}</h1>
          <p className={styles.today}>
            {fa ? "امروز: " : "Today: "}
            {new Intl.DateTimeFormat(fa ? "fa-IR" : "en-US", {
              dateStyle: "long",
              timeZone: "Asia/Tehran",
            }).format(new Date())}
          </p>
        </div>
        <div className={styles.headerActions}>
          <Link href={base + "/products/new"} className={styles.primaryLink}>
            <span aria-hidden="true">+</span>
            {fa ? "افزودن محصول" : "Add product"}
          </Link>
          <Link href={base + "/invoices"} className={styles.secondaryLink}>
            {fa ? "فاکتور ارزی" : "Custom invoice"}
          </Link>
          <Link href={base + "/receipts"} className={styles.secondaryLink}>
            {fa ? "باز کردن صف رسیدها" : "Open receipt queue"}
          </Link>
        </div>
      </header>

      {loading ? (
        <div className={styles.panel} role="status">
          <Spinner className="size-5" /> <span className="sr-only">{dict.common.loading}</span>
        </div>
      ) : error || !data ? (
        <section className={styles.panel}>
          <QueryError message={dict.common.somethingWrong} onRetry={refetch} />
        </section>
      ) : (
        <>
          <div className={styles.paymentStrip}>
            <Link
              className={styles.queueLink}
              data-attention={data.pendingReview > 0}
              href={base + "/receipts"}
            >
              <b>{number.format(data.pendingReview)}</b>
              <span>
                <strong>
                  {fa ? "سفارش در انتظار بررسی رسید" : "Orders awaiting receipt review"}
                </strong>
                <small>
                  {fa ? "باز کردن صف رسیدها" : "Open receipt queue"}{" "}
                  <span aria-hidden="true">↗</span>
                </small>
              </span>
            </Link>
            <BluStatusCard locale={locale} copy={dict.admin.bluStatus} token={token} />
          </div>

          {queues && (
            <div className={styles.actionGrid} aria-label={fa ? "صف کارهای فوری" : "Urgent queues"}>
              <Link
                href={base + "/tickets"}
                className={styles.actionTile}
                data-urgent={queues.ticketsOpen > 0}
              >
                <div>
                  <strong>{fa ? "تیکت‌های باز" : "Open tickets"}</strong>
                  <small>{fa ? "در انتظار پاسخ پشتیبانی" : "Awaiting support reply"}</small>
                </div>
                <b>{number.format(queues.ticketsOpen)}</b>
              </Link>
              <Link
                href={base + "/invoices"}
                className={styles.actionTile}
                data-urgent={queues.invoicesAction > 0}
              >
                <div>
                  <strong>{fa ? "فاکتورهای ارزی" : "Custom invoices"}</strong>
                  <small>{fa ? "نیازمند بررسی رسید یا پرداخت ارزی" : "Review or FX execution"}</small>
                </div>
                <b>{number.format(queues.invoicesAction)}</b>
              </Link>
              <Link
                href={base + "/resellers"}
                className={styles.actionTile}
                data-urgent={queues.topupsPending > 0}
              >
                <div>
                  <strong>{fa ? "شارژ کیف پول همکار" : "Reseller top-ups"}</strong>
                  <small>{fa ? "رسیدهای شارژ در انتظار تأیید" : "Top-up receipts pending"}</small>
                </div>
                <b>{number.format(queues.topupsPending)}</b>
              </Link>
              <Link
                href={base + "/reviews"}
                className={styles.actionTile}
                data-urgent={queues.reviewsPending > 0}
              >
                <div>
                  <strong>{fa ? "نظرات مشتریان" : "Customer reviews"}</strong>
                  <small>{fa ? "در انتظار تأیید انتشار" : "Pending moderation"}</small>
                </div>
                <b>{number.format(queues.reviewsPending)}</b>
              </Link>
            </div>
          )}

          <dl className={styles.metrics}>
            {stats.map(({ label, value, note }) => (
              <div className={styles.metric} key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
                {note && <small>{note}</small>}
              </div>
            ))}
          </dl>

          <div className={styles.dashboardBody}>
            <section className={styles.panel}>
              <header className={styles.panelHeader}>
                <div>
                  <h2>{chartDays === 7 ? (fa ? "فروش هفتگی" : "Weekly sales") : fa ? "فروش ۱۴ روزه" : "14-day sales"}</h2>
                  <p>
                    {fa
                      ? `${number.format(chartDays)} روز اخیر · مبلغ سفارش‌های تحویل‌شده`
                      : `Last ${chartDays} days · revenue from delivered orders`}
                  </p>
                </div>
                <div className={styles.rangeTabs} role="group" aria-label={fa ? "بازه نمودار" : "Chart range"}>
                  <button
                    type="button"
                    aria-pressed={chartDays === 7}
                    onClick={() => setChartDays(7)}
                  >
                    {fa ? "۷ روز" : "7d"}
                  </button>
                  <button
                    type="button"
                    aria-pressed={chartDays === 14}
                    onClick={() => setChartDays(14)}
                  >
                    {fa ? "۱۴ روز" : "14d"}
                  </button>
                </div>
              </header>
              <SalesChart data={data} locale={locale} noData={t.noData} dayCount={chartDays} />
            </section>

            <section className={styles.panel}>
              <header className={styles.panelHeader}>
                <h2>{t.recentOrders}</h2>
                <Link href={base + "/orders"} className={styles.inlineLink}>
                  {fa ? "همه سفارش‌ها" : "All orders"} <span aria-hidden="true">↗</span>
                </Link>
              </header>
              {!data.recentOrders.length ? (
                <p className={styles.empty}>{t.noData}</p>
              ) : (
                <AdminOrderList orders={data.recentOrders} locale={locale} statuses={statusMap} />
              )}
            </section>

            <div className={styles.inventoryGrid}>
              {data.paymentBreakdown30 && data.paymentBreakdown30.length > 0 && (
                <section className={styles.panel}>
                  <header className={styles.panelHeader}>
                    <div>
                      <h2>{fa ? "سهم درگاه‌ها (۳۰ روز)" : "Gateways (30d)"}</h2>
                      <p>{fa ? "تفکیک سفارش‌های پرداخت‌شده" : "Paid orders by payment method"}</p>
                    </div>
                  </header>
                  <ul className={styles.gatewayList}>
                    {data.paymentBreakdown30.map((row) => {
                      const label = PROVIDER_LABELS[row.provider]
                        ? PROVIDER_LABELS[row.provider][fa ? 0 : 1]
                        : row.provider;
                      return (
                        <li className={styles.gatewayItem} key={row.provider}>
                          <div className={styles.gatewayHead}>
                            <strong>{label}</strong>
                            <small>
                              {formatPrice(row.revenueIrr, "IRR", locale)} ·{" "}
                              {number.format(row.count)} {fa ? "سفارش" : "orders"}
                            </small>
                          </div>
                          <div className={styles.gatewayBar} aria-hidden="true">
                            <span
                              style={{
                                width: `${Math.max(4, Math.round((row.revenueIrr / maxGatewayRev) * 100))}%`,
                              }}
                            />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}

              <section className={styles.panel}>
                <header className={styles.panelHeader}>
                  <div>
                    <h2>{fa ? "موجودی داخلی کم" : "Low internal inventory"}</h2>
                    <p>{fa ? "تعداد ثبت‌شده در انبار سایت" : "Units held by the store"}</p>
                  </div>
                </header>
                {!data.lowStock.length ? (
                  <p className={styles.empty}>{t.noData}</p>
                ) : (
                  <ul className={styles.productList}>
                    {data.lowStock.map((product) => (
                      <li key={product.id}>
                        <Link href={base + "/products/" + product.id}>
                          <span dir="auto">{product.name}</span>
                          <span
                            className={styles.stockCount}
                            data-level={product.stock <= 2 ? "low" : "warn"}
                          >
                            {number.format(product.stock)} {fa ? "عدد" : "left"}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section className={styles.panel}>
                <header className={styles.panelHeader}>
                  <h2>{t.topProducts}</h2>
                </header>
                {!data.topProducts.length ? (
                  <p className={styles.empty}>{t.noData}</p>
                ) : (
                  <ul className={styles.productList}>
                    {data.topProducts.map((product) => (
                      <li key={product.id}>
                        <Link href={base + "/products/" + product.id} className={styles.topProduct}>
                          <span dir="auto">{product.name}</span>
                          <small>
                            {number.format(product.unitsSold)} {t.unitsSold}
                          </small>
                          <span className={styles.topBar} aria-hidden="true">
                            <span
                              style={{
                                width: `${Math.max(
                                  6,
                                  Math.round(
                                    (product.unitsSold /
                                      Math.max(
                                        ...data.topProducts.map((item) => item.unitsSold),
                                        1,
                                      )) *
                                      100,
                                  ),
                                )}%`,
                              }}
                            />
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
