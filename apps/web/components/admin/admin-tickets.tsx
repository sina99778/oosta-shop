"use client";

import Link from "next/link";
import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { PaginationControls } from "@/components/pagination-controls";
import { QueryError } from "@/components/query-error";
import { useApi } from "@/lib/use-api";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { formatDate } from "@/lib/format";
import type { Locale } from "@/lib/i18n";
import type { AdminTicketList } from "@/lib/types";
import type { Dictionary } from "@/app/[locale]/dictionaries";
import styles from "./admin.module.css";

type Filter = "" | "OPEN" | "ANSWERED" | "CLOSED";

function tone(s: string): "success" | "muted" | "primary" {
  if (s === "ANSWERED") return "success";
  if (s === "OPEN") return "primary";
  return "muted";
}

export function AdminTickets({ locale, dict }: { locale: Locale; dict: Dictionary }) {
  const { token } = useAuth();
  const t = dict.admin.tickets;
  const statusMap = t.status as Record<string, string>;
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<Filter>("OPEN");
  const [search, setSearch] = useState("");

  const query = `?page=${page}&pageSize=50${filter ? `&status=${filter}` : ""}`;
  const { data, loading, error, refetch } = useApi<AdminTicketList>(
    token ? `/admin/tickets${query}` : null,
    token ?? undefined,
  );

  const tabs: { key: Filter; label: string }[] = [
    { key: "OPEN", label: t.open },
    { key: "ANSWERED", label: t.answered },
    { key: "CLOSED", label: t.closed },
    { key: "", label: t.all },
  ];

  const fa = locale === "fa";
  const number = new Intl.NumberFormat(locale);
  const normalize = (value: string) =>
    value.normalize("NFKC").replace(/[يى]/g, "ی").replace(/ك/g, "ک").toLowerCase().trim();
  const term = normalize(search);
  const visibleItems = data?.items.filter((tk) => {
    if (!term) return true;
    return normalize(
      `${tk.subject} ${tk.user?.name ?? ""} ${tk.user?.email ?? ""} ${tk.user?.phone ?? ""} ${tk.guestEmail ?? ""}`,
    ).includes(term);
  });

  return (
    <div className={styles.dashboard}>
      <header className={styles.dashboardHeader}>
        <div>
          <h1>{fa ? "تیکت‌ها" : "Tickets"}</h1>
          {data && (
            <p className={styles.today}>
              {number.format(data.openCount)} {fa ? "تیکت باز" : "open"}
            </p>
          )}
        </div>
        <button type="button" className={styles.quietButton} onClick={refetch} disabled={loading}>
          {fa ? "به‌روزرسانی" : "Refresh"}
        </button>
      </header>
      <div className={styles.orderFilters}>
        <div className={styles.pills} role="group" aria-label={fa ? "وضعیت تیکت" : "Ticket status"}>
          {tabs.map((tab) => (
            <button
              key={tab.key || "all"}
              type="button"
              aria-pressed={filter === tab.key}
              onClick={() => {
                setFilter(tab.key);
                setPage(1);
              }}
            >
              {tab.label}
              {tab.key === "OPEN" && data && data.openCount > 0 && (
                <> ({number.format(data.openCount)})</>
              )}
            </button>
          ))}
        </div>
        <div className={styles.orderSearch}>
          <label className={styles.searchBox}>
            <span className="sr-only">{fa ? "جست‌وجوی تیکت" : "Search tickets"}</span>
            <Input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={fa ? "جست‌وجو در عنوان، نام یا ایمیل..." : "Search subject, name, email..."}
            />
          </label>
        </div>
      </div>

      {loading ? (
        <div className={styles.panel} role="status">
          <Spinner className="size-5" />
          <span className="sr-only">{dict.common.loading}</span>
        </div>
      ) : error ? (
        <QueryError message={dict.common.somethingWrong} onRetry={refetch} />
      ) : !visibleItems || visibleItems.length === 0 ? (
        <p className={styles.panel}>{t.none}</p>
      ) : (
        <ul className={styles.ticketList}>
          {visibleItems.map((tk) => (
            <li key={tk.id} data-status={tk.status}>
              <span className={styles.ticketAvatar} aria-hidden="true">
                {Array.from(tk.user?.name.trim() ?? "")[0] ?? "?"}
              </span>
              <div className={styles.ticketText}>
                <Link href={`/${locale}/admin/tickets/${tk.id}`} className={styles.ticketSubject}>
                  {tk.status === "OPEN" && <span className={styles.ticketDot} aria-hidden="true" />}
                  <span dir="auto">{tk.subject}</span>
                </Link>
                <small>
                  <bdi>{tk.user?.name ?? (fa ? "مهمان" : "Guest")}</bdi> ·{" "}
                  <bdi>{tk.guestEmail ?? tk.user?.email ?? tk.user?.phone ?? "—"}</bdi> ·{" "}
                  <time dateTime={tk.updatedAt}>{formatDate(tk.updatedAt, locale)}</time>
                </small>
              </div>
              <Badge tone={tone(tk.status)}>{statusMap[tk.status] ?? tk.status}</Badge>
              <Link
                href={`/${locale}/admin/tickets/${tk.id}`}
                className={styles.rowButton}
                tabIndex={-1}
                aria-hidden="true"
              >
                {fa ? "باز کردن" : "Open"}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {data && (
        <PaginationControls pagination={data.pagination} onPage={setPage} labels={dict.common} />
      )}
    </div>
  );
}
