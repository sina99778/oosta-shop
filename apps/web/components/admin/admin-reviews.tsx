"use client";

import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { PaginationControls } from "@/components/pagination-controls";
import { QueryError } from "@/components/query-error";
import { useApi } from "@/lib/use-api";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { formatDate } from "@/lib/format";
import type { Locale } from "@/lib/i18n";
import type { AdminReview, AdminReviewList } from "@/lib/types";
import type { Dictionary } from "@/app/[locale]/dictionaries";
import styles from "./admin.module.css";

type Filter = "" | "PENDING" | "APPROVED" | "REJECTED";

// Flags reviews that carry links, handles or phone numbers for a closer look; never auto-rejects.
export function looksPromotional(comment: string | null): boolean {
  if (!comment) return false;
  return /https?:\/\/|www\.|t\.me\/|@[a-z0-9_]{4,}|(?:\+98|0)9\d{9}|[۰-۹]{10,}/i.test(comment);
}

function stars(n: number): string {
  return "★★★★★☆☆☆☆☆".slice(5 - n, 10 - n);
}
function tone(status: string): "success" | "muted" | "danger" {
  if (status === "APPROVED") return "success";
  if (status === "PENDING") return "muted";
  return "danger";
}

export function AdminReviews({ locale, dict }: { locale: Locale; dict: Dictionary }) {
  const { token } = useAuth();
  const fa = locale === "fa";
  const t = dict.admin.reviews;
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<Filter>("PENDING");
  const [reload, setReload] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const query = `?page=${page}&pageSize=50&${filter ? `status=${filter}&` : ""}_r=${reload}`;
  const { data, loading, error, refetch } = useApi<AdminReviewList>(
    token ? `/admin/reviews${query}` : null,
    token ?? undefined,
  );

  const tabs: { key: Filter; label: string }[] = [
    { key: "PENDING", label: t.pending },
    { key: "APPROVED", label: t.approved },
    { key: "REJECTED", label: t.rejected },
    { key: "", label: t.all },
  ];

  async function act(review: AdminReview, action: "approve" | "reject" | "delete") {
    setBusyId(review.id);
    setActionError(null);
    try {
      if (action === "delete") await api.del(`/admin/reviews/${review.id}`, token ?? undefined);
      else await api.post(`/admin/reviews/${review.id}/${action}`, {}, token ?? undefined);
      setReload((n) => n + 1);
    } catch {
      setActionError(dict.common.somethingWrong);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className={styles.dashboard}>
      <header className={styles.dashboardHeader}>
        <div>
          <h1>{fa ? "نظرات" : "Reviews"}</h1>
          <p className={styles.today}>
            {fa
              ? "نظرها پس از تأیید در صفحهٔ محصول نمایش داده می‌شوند."
              : "Reviews appear on the product page once approved."}
          </p>
        </div>
      </header>
      {actionError && (
        <p role="alert" className="text-sm text-danger">
          {actionError}
        </p>
      )}
      <div className={styles.pills} role="group" aria-label={fa ? "وضعیت نظر" : "Review status"}>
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
            {tab.key === "PENDING" && data && data.pendingCount > 0 && (
              <> ({data.pendingCount.toLocaleString(locale)})</>
            )}
          </button>
        ))}
      </div>

      {loading ? (
        <div className={styles.panel} role="status">
          <Spinner className="size-5" />
          <span className="sr-only">{dict.common.loading}</span>
        </div>
      ) : error ? (
        <QueryError message={dict.common.somethingWrong} onRetry={refetch} />
      ) : !data || data.items.length === 0 ? (
        <p className={styles.panel}>{t.none}</p>
      ) : (
        <ul className={styles.reviewList}>
          {data.items.map((r) => (
            <li key={r.id} className={styles.panel}>
              <div className={styles.reviewBody}>
                <p className={styles.reviewTop}>
                  <span className={styles.reviewStars} role="img" aria-label={`${r.rating}/5`}>
                    {stars(r.rating)}
                  </span>
                  <strong dir="auto">{r.product.name}</strong>
                  <Badge tone={tone(r.status)}>
                    {t[r.status.toLowerCase() as "pending" | "approved" | "rejected"]}
                  </Badge>
                  {looksPromotional(r.comment) && (
                    <Badge tone="danger">{fa ? "مشکوک به تبلیغ" : "Possible spam"}</Badge>
                  )}
                </p>
                {r.comment && (
                  <p dir="auto" className={styles.reviewComment}>
                    {r.comment}
                  </p>
                )}
                <p className={styles.reviewMeta}>
                  {t.customer}: <bdi>{r.user.name}</bdi> ·{" "}
                  <bdi>{r.user.email ?? r.user.phone ?? "—"}</bdi> ·{" "}
                  <time dateTime={r.createdAt}>{formatDate(r.createdAt, locale)}</time>
                </p>
              </div>
              <div className={styles.reviewActions}>
                {r.status !== "APPROVED" && (
                  <Button size="sm" onClick={() => act(r, "approve")} disabled={busyId === r.id}>
                    {busyId === r.id ? <Spinner /> : t.approve}
                  </Button>
                )}
                {r.status !== "REJECTED" && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => act(r, "reject")}
                    disabled={busyId === r.id}
                  >
                    {t.reject}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => act(r, "delete")}
                  disabled={busyId === r.id}
                >
                  {t.delete}
                </Button>
              </div>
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
