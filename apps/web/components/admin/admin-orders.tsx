"use client";

import Link from "next/link";
import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/use-api";
import { QueryError } from "@/components/query-error";
import { Spinner } from "@/components/ui/spinner";
import { Input } from "@/components/ui/input";
import { PaginationControls } from "@/components/pagination-controls";
import { downloadCsv } from "@/lib/csv-export";
import type { Locale } from "@/lib/i18n";
import type { AdminStats, Paginated } from "@/lib/types";
import type { Dictionary } from "@/app/[locale]/dictionaries";
import { AdminOrderList } from "./admin-order-list";
import { ManualSupplierJobs } from "./manual-supplier-jobs";
import styles from "./admin.module.css";

// Figma shows the five everyday filters as pills; rarer states stay one tap away.
const pillStatuses = ["", "PENDING_REVIEW", "PAID_PENDING_FULFILLMENT", "PAID", "FAILED"];
const otherStatuses = ["PENDING", "REJECTED", "REFUNDED", "EXPIRED"];
const providerOptions = [
  ["SNAPPPAY", "اسنپ‌پی", "Snapp! Pay"],
  ["ZARINPAL", "زرین‌پال", "Zarinpal"],
  ["PAYSTAR", "پی‌استار", "PayStar"],
  ["DIGIPAY", "دیجی‌پی", "DigiPay"],
  ["WALLET", "کیف پول", "Wallet"],
  ["CARD_TO_CARD", "کارت‌به‌کارت", "Card transfer"],
  ["MANUAL", "دستی", "Manual"],
] as const;

export function AdminOrders({ locale, dict }: { locale: Locale; dict: Dictionary }) {
  const { token } = useAuth();
  const fa = locale === "fa";
  const [status, setStatus] = useState("");
  const [provider, setProvider] = useState("");
  const [page, setPage] = useState(1);
  const [input, setInput] = useState("");
  const [search, setSearch] = useState<{ kind: "q" | "customer"; value: string } | null>(null);
  const [invalid, setInvalid] = useState(false);
  const query = new URLSearchParams({ page: String(page), pageSize: "50" });
  if (status) query.set("status", status);
  if (provider) query.set("provider", provider);
  if (search) query.set(search.kind, search.value);
  const { data, loading, error, refetch } = useApi<
    Paginated<AdminStats["recentOrders"][number] & { paymentProvider?: string | null }>
  >(token ? `/admin/orders?${query.toString()}` : null, token ?? undefined);
  const copy = dict.dashboard.status as Record<string, string>;
  const number = new Intl.NumberFormat(locale);

  function exportCsv() {
    if (!data?.items.length) return;
    downloadCsv(
      "oosta-orders.csv",
      ["OrderID", "Customer", "Email", "Phone", "Provider", "Status", "TotalAmount", "Currency", "CreatedAt"],
      data.items.map((o) => [
        o.id,
        o.user.name,
        o.user.email ?? "",
        o.user.phone ?? "",
        o.paymentProvider ?? "",
        o.paymentStatus,
        o.totalAmount,
        o.currency,
        o.createdAt,
      ]),
    );
  }

  return (
    <div className={styles.dashboard}>
      <header className={styles.dashboardHeader}>
        <div>
          <h1>{dict.admin.orders}</h1>
          {data && (
            <p className={styles.today}>
              {number.format(data.pagination.total)}{" "}
              {fa ? "سفارش در این فیلتر" : "orders in this view"}
            </p>
          )}
        </div>
        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.quietButton}
            disabled={!data?.items.length}
            onClick={exportCsv}
          >
            {fa ? "خروجی CSV" : "Export CSV"}
          </button>
          <Link href={`/${locale}/admin/receipts`} className={styles.secondaryLink}>
            {fa ? "صف رسیدها" : "Receipt queue"}
          </Link>
        </div>
      </header>
      <div className={styles.orderFilters}>
        <div className={styles.pills} role="group" aria-label={fa ? "وضعیت سفارش" : "Order status"}>
          {pillStatuses.map((value) => (
            <button
              key={value || "all"}
              type="button"
              aria-pressed={status === value}
              onClick={() => {
                setStatus(value);
                setPage(1);
              }}
            >
              {value ? (copy[value] ?? value) : dict.common.all}
            </button>
          ))}
          <label className={styles.moreStatus}>
            <span className="sr-only">{fa ? "سایر وضعیت‌ها" : "Other statuses"}</span>
            <select
              value={otherStatuses.includes(status) ? status : ""}
              data-active={otherStatuses.includes(status) || undefined}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
            >
              <option value="">{fa ? "سایر وضعیت‌ها" : "Other statuses"}</option>
              {otherStatuses.map((value) => (
                <option key={value} value={value}>
                  {copy[value] ?? value}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.moreStatus}>
            <span className="sr-only">{fa ? "روش پرداخت" : "Payment provider"}</span>
            <select
              value={provider}
              data-active={provider ? true : undefined}
              onChange={(event) => {
                setProvider(event.target.value);
                setPage(1);
              }}
            >
              <option value="">{fa ? "همه درگاه‌ها" : "All providers"}</option>
              {providerOptions.map(([key, faLabel, enLabel]) => (
                <option key={key} value={key}>
                  {fa ? faLabel : enLabel}
                </option>
              ))}
            </select>
          </label>
        </div>
        <form
          className={styles.orderSearch}
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            const raw = input.trim();
            if (!raw) {
              setInvalid(false);
              setSearch(null);
              setPage(1);
              return;
            }
            const stripped = raw.replace(/^#/, "");
            if (stripped.length < 2) {
              setInvalid(true);
              return;
            }
            setInvalid(false);
            if (raw.startsWith("#") || (/^[a-z0-9-]{8,100}$/i.test(stripped) && /[a-z]/i.test(stripped))) {
              setSearch({ kind: "q", value: stripped.toLowerCase() });
            } else {
              setSearch({ kind: "customer", value: raw });
            }
            setPage(1);
          }}
        >
          <label className={styles.searchBox}>
            <span className="sr-only">
              {fa ? "شماره سفارش، Transaction ID یا مشتری" : "Order ID, Transaction ID, or customer"}
            </span>
            <svg
              aria-hidden="true"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <Input
              type="search"
              maxLength={101}
              value={input}
              placeholder={
                fa
                  ? "شماره سفارش، Transaction ID، ایمیل، موبایل یا نام"
                  : "Order ID, Transaction ID, email, phone, or name"
              }
              aria-invalid={invalid}
              aria-describedby={invalid ? "order-search-error" : undefined}
              onChange={(event) => {
                setInput(event.target.value);
                setInvalid(false);
                if (!event.target.value) {
                  setSearch(null);
                  setPage(1);
                }
              }}
            />
          </label>
          <button type="submit" className={styles.quietButton}>
            {fa ? "جست‌وجو" : "Search"}
          </button>
        </form>
      </div>
      {invalid && (
        <p id="order-search-error" role="alert" className="text-sm text-danger">
          {fa
            ? "حداقل ۲ نویسه یا شماره سفارش کامل وارد کن."
            : "Enter at least 2 characters or an order ID."}
        </p>
      )}
      <section className={`${styles.panel} ${styles.tablePanel}`} aria-live="polite">
        {loading ? (
          <div role="status" className={styles.empty}>
            <Spinner className="size-5" />
            <span className="sr-only">{dict.common.loading}</span>
          </div>
        ) : error ? (
          <QueryError message={dict.common.somethingWrong} onRetry={refetch} />
        ) : !data?.items.length ? (
          data && data.pagination.page > 1 ? (
            <button
              type="button"
              className={`${styles.quietButton} mt-4`}
              onClick={() => setPage(1)}
            >
              {fa ? "بازگشت به صفحهٔ اول" : "Return to first page"}
            </button>
          ) : (
            <p className={styles.empty}>
              {search
                ? fa
                  ? "سفارشی با این شماره پیدا نشد."
                  : "No matching orders."
                : dict.admin.noOrders}
            </p>
          )
        ) : (
          <>
            <AdminOrderList orders={data.items} locale={locale} statuses={copy} contacts />
            <PaginationControls
              pagination={data.pagination}
              onPage={setPage}
              labels={dict.common}
            />
          </>
        )}
      </section>
      <ManualSupplierJobs locale={locale} />
    </div>
  );
}
