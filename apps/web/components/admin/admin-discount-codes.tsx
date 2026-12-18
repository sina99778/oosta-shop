"use client";

import { useMemo, useState, type FormEvent } from "react";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/use-api";
import { api } from "@/lib/api";
import { apiErrorMessage } from "@/lib/api-error-message";
import { latinDigits } from "@/lib/navigation";
import { formatDate } from "@/lib/format";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { QueryError } from "@/components/query-error";
import type { Locale } from "@/lib/i18n";
import type { AdminDiscountCode } from "@/lib/types";
import styles from "./admin.module.css";

type StatusFilter = "ALL" | "ACTIVE" | "PAUSED" | "EXPIRED" | "EXHAUSTED";

function codeState(row: AdminDiscountCode): Exclude<StatusFilter, "ALL"> {
  if (!row.isActive) return "PAUSED";
  if (row.expiresAt && Date.parse(row.expiresAt) <= Date.now()) return "EXPIRED";
  if (row.maxUses !== null && row.usedCount >= row.maxUses) return "EXHAUSTED";
  return "ACTIVE";
}

function stateBadge(state: Exclude<StatusFilter, "ALL">, fa: boolean) {
  switch (state) {
    case "ACTIVE":
      return { tone: "success" as const, label: fa ? "فعال" : "Active" };
    case "PAUSED":
      return { tone: "muted" as const, label: fa ? "غیرفعال" : "Paused" };
    case "EXPIRED":
      return { tone: "danger" as const, label: fa ? "منقضی‌شده" : "Expired" };
    case "EXHAUSTED":
      return { tone: "danger" as const, label: fa ? "تکمیل ظرفیت" : "Exhausted" };
  }
}

function toDatetimeLocalValue(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function AdminDiscountCodes({ locale }: { locale: Locale }) {
  const fa = locale === "fa";
  const num = new Intl.NumberFormat(fa ? "fa-IR" : "en-US");
  const { token } = useAuth();
  const { data, loading, error, refetch } = useApi<{ discountCodes: AdminDiscountCode[] }>(
    token ? "/admin/discount-codes" : null,
    token ?? undefined,
  );

  const [filter, setFilter] = useState<StatusFilter>("ALL");
  const [search, setSearch] = useState("");
  const [feedback, setFeedback] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Create form state
  const [code, setCode] = useState("");
  const [percent, setPercent] = useState("10");
  const [maxUses, setMaxUses] = useState("");
  const [perUserLimit, setPerUserLimit] = useState("1");
  const [expiresAt, setExpiresAt] = useState("");
  const [note, setNote] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [creating, setCreating] = useState(false);

  // Edit row state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editPercent, setEditPercent] = useState("");
  const [editMaxUses, setEditMaxUses] = useState("");
  const [editPerUserLimit, setEditPerUserLimit] = useState("");
  const [editExpiresAt, setEditExpiresAt] = useState("");
  const [editNote, setEditNote] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const rows = useMemo(() => data?.discountCodes ?? [], [data]);
  const counts = useMemo(() => {
    const active = rows.filter((r) => codeState(r) === "ACTIVE").length;
    const redemptions = rows.reduce((sum, r) => sum + r.usedCount, 0);
    return { total: rows.length, active, redemptions };
  }, [rows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (filter !== "ALL" && codeState(row) !== filter) return false;
      if (!q) return true;
      return (
        row.code.toLowerCase().includes(q) ||
        (row.note?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [rows, filter, search]);

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    if (!token) return;
    setFeedback(null);
    const cleanCode = latinDigits(code).trim().toUpperCase();
    const pct = Number(latinDigits(percent));
    const perUser = Number(latinDigits(perUserLimit) || "1");
    const maxVal = maxUses.trim() ? Number(latinDigits(maxUses)) : null;
    if (!/^[A-Z0-9_-]{3,40}$/.test(cleanCode)) {
      setFeedback({
        tone: "err",
        text: fa
          ? "کد تخفیف باید ۳ تا ۴۰ کاراکتر انگلیسی، عدد، خط تیره یا زیرخط باشد."
          : "Code must be 3-40 alphanumeric, dash, or underscore characters.",
      });
      return;
    }
    let isoExpiry: string | null = null;
    if (expiresAt.trim()) {
      const parsed = new Date(expiresAt);
      if (Number.isNaN(parsed.getTime())) {
        setFeedback({ tone: "err", text: fa ? "تاریخ انقضا معتبر نیست." : "Invalid expiry date." });
        return;
      }
      isoExpiry = parsed.toISOString();
    }

    setCreating(true);
    try {
      await api.post(
        "/admin/discount-codes",
        {
          code: cleanCode,
          percent: pct,
          maxUses: maxVal,
          perUserLimit: perUser,
          expiresAt: isoExpiry,
          isActive,
          note: note.trim() || null,
        },
        token,
      );
      setCode("");
      setMaxUses("");
      setExpiresAt("");
      setNote("");
      setFeedback({
        tone: "ok",
        text: fa ? `کد ${cleanCode} با موفقیت ثبت شد.` : `Discount code ${cleanCode} created.`,
      });
      refetch();
    } catch (err) {
      setFeedback({
        tone: "err",
        text: apiErrorMessage(
          err,
          locale,
          fa ? "ثبت کد تخفیف انجام نشد." : "Failed to create discount code.",
        ),
      });
    } finally {
      setCreating(false);
    }
  }

  async function toggleActive(row: AdminDiscountCode) {
    if (!token) return;
    setBusyId(row.id);
    setFeedback(null);
    try {
      await api.patch(
        `/admin/discount-codes/${row.id}`,
        { isActive: !row.isActive },
        token,
      );
      refetch();
    } catch (err) {
      setFeedback({
        tone: "err",
        text: apiErrorMessage(err, locale, fa ? "تغییر وضعیت انجام نشد." : "Update failed."),
      });
    } finally {
      setBusyId(null);
    }
  }

  function startEdit(row: AdminDiscountCode) {
    setEditingId(row.id);
    setEditPercent(String(row.percent));
    setEditMaxUses(row.maxUses === null ? "" : String(row.maxUses));
    setEditPerUserLimit(String(row.perUserLimit));
    setEditExpiresAt(toDatetimeLocalValue(row.expiresAt));
    setEditNote(row.note ?? "");
  }

  async function saveEdit(row: AdminDiscountCode) {
    if (!token) return;
    setBusyId(row.id);
    setFeedback(null);
    try {
      let isoExpiry: string | null = null;
      if (editExpiresAt.trim()) {
        const parsed = new Date(editExpiresAt);
        if (Number.isNaN(parsed.getTime())) {
          throw new Error("INVALID_DATE");
        }
        isoExpiry = parsed.toISOString();
      }
      await api.patch(
        `/admin/discount-codes/${row.id}`,
        {
          percent: Number(latinDigits(editPercent)),
          maxUses: editMaxUses.trim() ? Number(latinDigits(editMaxUses)) : null,
          perUserLimit: Number(latinDigits(editPerUserLimit) || "1"),
          expiresAt: isoExpiry,
          note: editNote.trim() || null,
        },
        token,
      );
      setEditingId(null);
      setFeedback({
        tone: "ok",
        text: fa ? `کد ${row.code} به‌روزرسانی شد.` : `Updated ${row.code}.`,
      });
      refetch();
    } catch (err) {
      setFeedback({
        tone: "err",
        text: apiErrorMessage(err, locale, fa ? "ذخیره تغییرات انجام نشد." : "Update failed."),
      });
    } finally {
      setBusyId(null);
    }
  }

  async function removeCode(row: AdminDiscountCode) {
    if (!token) return;
    if (
      !window.confirm(
        fa
          ? `کد تخفیف «${row.code}» حذف شود؟ این عمل در لاگ حسابرسی ثبت می‌شود.`
          : `Delete discount code "${row.code}"?`,
      )
    ) {
      return;
    }
    setBusyId(row.id);
    setFeedback(null);
    try {
      await api.del(`/admin/discount-codes/${row.id}`, token);
      setFeedback({
        tone: "ok",
        text: fa ? `کد ${row.code} حذف شد.` : `Deleted ${row.code}.`,
      });
      refetch();
    } catch (err) {
      setFeedback({
        tone: "err",
        text: apiErrorMessage(err, locale, fa ? "حذف انجام نشد." : "Delete failed."),
      });
    } finally {
      setBusyId(null);
    }
  }

  async function copyCode(row: AdminDiscountCode) {
    try {
      await navigator.clipboard.writeText(row.code);
      setCopiedId(row.id);
      setTimeout(() => setCopiedId((prev) => (prev === row.id ? null : prev)), 1800);
    } catch {
      // Ignore clipboard failures in restricted browsers.
    }
  }

  return (
    <div className={styles.dashboard}>
      <header className={styles.dashboardHeader}>
        <div>
          <h1>{fa ? "مدیریت کدهای تخفیف" : "Discount codes"}</h1>
          <p className={styles.today}>
            {fa
              ? "تعریف کدهای کمپین با سقف مصرف کل، محدودیت هر کاربر، تاریخ انقضا و ثبت خودکار در لاگ حسابرسی."
              : "Create database-backed promo codes with usage caps, per-user limits, expiry dates, and audit trails."}
          </p>
        </div>
        <button type="button" className={styles.quietButton} onClick={refetch} disabled={loading}>
          {fa ? "به‌روزرسانی" : "Refresh"}
        </button>
      </header>

      <dl className={styles.metrics}>
        <div className={styles.metric}>
          <dt>{fa ? "کدهای فعال" : "Active codes"}</dt>
          <dd>{num.format(counts.active)}</dd>
        </div>
        <div className={styles.metric}>
          <dt>{fa ? "کل کدهای ثبت‌شده" : "Total codes"}</dt>
          <dd>{num.format(counts.total)}</dd>
        </div>
        <div className={styles.metric}>
          <dt>{fa ? "کل دفعات استفاده" : "Total redemptions"}</dt>
          <dd>{num.format(counts.redemptions)}</dd>
        </div>
        <div className={styles.metric}>
          <dt>{fa ? "سقف مجاز تخفیف" : "Max discount cap"}</dt>
          <dd>{num.format(90)}%</dd>
        </div>
      </dl>

      {feedback && (
        <div
          role={feedback.tone === "err" ? "alert" : "status"}
          className={`rounded-xl border px-4 py-3 text-sm font-medium ${
            feedback.tone === "err"
              ? "border-danger/40 bg-danger/10 text-danger"
              : "border-success/40 bg-success/10 text-success"
          }`}
        >
          {feedback.text}
        </div>
      )}

      <Card className="p-5 grid gap-4">
        <div>
          <h2 className="text-base font-extrabold">
            {fa ? "ساخت کد تخفیف جدید" : "Create discount code"}
          </h2>
          <p className="text-xs text-muted mt-1">
            {fa
              ? "در صورت خالی گذاشتن سقف کل، محدودیت تعداد کل نخواهد داشت؛ اما محدودیت هر کاربر اعمال می‌شود."
              : "Leave total cap empty for unlimited global uses while keeping per-user limits active."}
          </p>
        </div>
        <form onSubmit={(e) => void handleCreate(e)} className="grid gap-3 md:grid-cols-3 lg:grid-cols-6 items-end">
          <div>
            <label className="block text-xs text-muted mb-1" htmlFor="dc-code">
              {fa ? "کد تخفیف (انگلیسی)" : "Code"}
            </label>
            <Input
              id="dc-code"
              dir="ltr"
              placeholder="OOSTA15"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              required
            />
          </div>
          <div>
            <label className="block text-xs text-muted mb-1" htmlFor="dc-percent">
              {fa ? "درصد تخفیف (۱ تا ۹۰)" : "Percent (1-90)"}
            </label>
            <Input
              id="dc-percent"
              dir="ltr"
              type="number"
              min={1}
              max={90}
              value={percent}
              onChange={(e) => setPercent(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="block text-xs text-muted mb-1" htmlFor="dc-max">
              {fa ? "سقف کل استفاده (اختیاری)" : "Total cap (optional)"}
            </label>
            <Input
              id="dc-max"
              dir="ltr"
              type="number"
              min={1}
              placeholder={fa ? "نامحدود" : "Unlimited"}
              value={maxUses}
              onChange={(e) => setMaxUses(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-xs text-muted mb-1" htmlFor="dc-per-user">
              {fa ? "سقف هر کاربر" : "Per-user limit"}
            </label>
            <Input
              id="dc-per-user"
              dir="ltr"
              type="number"
              min={1}
              max={100}
              value={perUserLimit}
              onChange={(e) => setPerUserLimit(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="block text-xs text-muted mb-1" htmlFor="dc-exp">
              {fa ? "تاریخ انقضا (اختیاری)" : "Expires at (optional)"}
            </label>
            <Input
              id="dc-exp"
              dir="ltr"
              type="datetime-local"
              value={expiresAt}
              onChange={(e) => setExpiresAt(e.target.value)}
            />
          </div>
          <div>
            <Button type="submit" disabled={creating} className="w-full">
              {creating ? (fa ? "در حال ثبت..." : "Creating...") : fa ? "ساخت کد" : "Create code"}
            </Button>
          </div>
          <div className="md:col-span-2 lg:col-span-4">
            <label className="block text-xs text-muted mb-1" htmlFor="dc-note">
              {fa ? "یادداشت داخلی (اختیاری)" : "Internal note (optional)"}
            </label>
            <Input
              id="dc-note"
              placeholder={fa ? "مثلاً: کمپین یلدا یا مشتریان ویژه" : "e.g., Holiday campaign"}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          <label className="flex items-center gap-2 text-xs font-semibold md:col-span-1 lg:col-span-2 min-h-[44px] cursor-pointer">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            {fa ? "بلافاصله فعال باشد" : "Activate immediately"}
          </label>
        </form>
      </Card>

      <div className={styles.orderFilters}>
        <div className={styles.pills} role="group" aria-label={fa ? "فیلتر وضعیت" : "Status filter"}>
          {(
            [
              ["ALL", fa ? "همه" : "All"],
              ["ACTIVE", fa ? "فعال" : "Active"],
              ["PAUSED", fa ? "غیرفعال" : "Paused"],
              ["EXPIRED", fa ? "منقضی" : "Expired"],
              ["EXHAUSTED", fa ? "تکمیل ظرفیت" : "Exhausted"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className={styles.orderSearch}>
          <div className={styles.searchBox}>
            <Input
              type="search"
              placeholder={fa ? "جستجو در کد یا یادداشت..." : "Search code or note..."}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
      </div>

      {loading ? (
        <div className={styles.panel} role="status">
          <Spinner className="size-5" />
        </div>
      ) : error ? (
        <QueryError
          message={fa ? "بارگذاری کدهای تخفیف ناموفق بود." : "Failed to load discount codes."}
          onRetry={refetch}
        />
      ) : (
        <div className={`${styles.panel} ${styles.tablePanel}`}>
          {filtered.length === 0 ? (
            <p className={styles.empty}>
              {fa ? "کد تخفیفی با این فیلتر پیدا نشد." : "No matching discount codes."}
            </p>
          ) : (
            <div style={{ overflowX: "auto", margin: 0 }}>
              <table className={styles.ordersTable}>
                <thead>
                  <tr>
                    <th scope="col">{fa ? "کد" : "Code"}</th>
                    <th scope="col">{fa ? "تخفیف" : "Percent"}</th>
                    <th scope="col">{fa ? "مصرف / سقف" : "Usage"}</th>
                    <th scope="col">{fa ? "سقف کاربر" : "Per user"}</th>
                    <th scope="col">{fa ? "انقضا" : "Expires"}</th>
                    <th scope="col">{fa ? "وضعیت" : "Status"}</th>
                    <th scope="col" className={styles.orderAction}>
                      {fa ? "اقدامات" : "Actions"}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((row) => {
                    const st = codeState(row);
                    const badge = stateBadge(st, fa);
                    const pctUsed =
                      row.maxUses && row.maxUses > 0
                        ? Math.min(100, Math.round((row.usedCount / row.maxUses) * 100))
                        : null;
                    const isEditing = editingId === row.id;

                    return (
                      <tr key={row.id}>
                        <td>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={styles.codePill} dir="ltr">
                              {row.code}
                            </span>
                            <button
                              type="button"
                              className={styles.quietButton}
                              onClick={() => void copyCode(row)}
                            >
                              {copiedId === row.id
                                ? fa
                                  ? "کپی شد"
                                  : "Copied"
                                : fa
                                  ? "کپی"
                                  : "Copy"}
                            </button>
                          </div>
                          {row.note && (
                            <small className={styles.customerContact}>{row.note}</small>
                          )}
                          {isEditing && (
                            <div className="mt-3 grid gap-2 sm:grid-cols-2 max-w-md">
                              <Input
                                dir="ltr"
                                type="number"
                                min={1}
                                max={90}
                                value={editPercent}
                                onChange={(e) => setEditPercent(e.target.value)}
                                placeholder="%"
                              />
                              <Input
                                dir="ltr"
                                type="number"
                                min={1}
                                value={editMaxUses}
                                onChange={(e) => setEditMaxUses(e.target.value)}
                                placeholder={fa ? "سقف کل" : "Total cap"}
                              />
                              <Input
                                dir="ltr"
                                type="number"
                                min={1}
                                max={100}
                                value={editPerUserLimit}
                                onChange={(e) => setEditPerUserLimit(e.target.value)}
                                placeholder={fa ? "سقف کاربر" : "Per-user"}
                              />
                              <Input
                                dir="ltr"
                                type="datetime-local"
                                value={editExpiresAt}
                                onChange={(e) => setEditExpiresAt(e.target.value)}
                              />
                              <Input
                                className="sm:col-span-2"
                                value={editNote}
                                onChange={(e) => setEditNote(e.target.value)}
                                placeholder={fa ? "یادداشت" : "Note"}
                              />
                              <div className="sm:col-span-2 flex gap-2">
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={busyId === row.id}
                                  onClick={() => void saveEdit(row)}
                                >
                                  {fa ? "ذخیره" : "Save"}
                                </Button>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setEditingId(null)}
                                >
                                  {fa ? "انصراف" : "Cancel"}
                                </Button>
                              </div>
                            </div>
                          )}
                        </td>
                        <td>
                          <strong>{num.format(row.percent)}%</strong>
                        </td>
                        <td>
                          <div className="grid gap-1">
                            <span>
                              {num.format(row.usedCount)}
                              {" / "}
                              {row.maxUses === null ? (fa ? "نامحدود" : "∞") : num.format(row.maxUses)}
                            </span>
                            {pctUsed !== null && (
                              <div className={styles.progressTrack} aria-hidden="true">
                                <span
                                  className={styles.progressFill}
                                  style={{ width: `${pctUsed}%` }}
                                />
                              </div>
                            )}
                          </div>
                        </td>
                        <td>{num.format(row.perUserLimit)}</td>
                        <td className={styles.orderDate}>
                          {row.expiresAt ? formatDate(row.expiresAt, locale) : fa ? "بدون انقضا" : "Never"}
                        </td>
                        <td>
                          <Badge tone={badge.tone}>{badge.label}</Badge>
                        </td>
                        <td className={styles.orderAction}>
                          <div className="inline-flex flex-wrap justify-end gap-1.5">
                            <button
                              type="button"
                              className={styles.rowButton}
                              disabled={busyId === row.id}
                              onClick={() => void toggleActive(row)}
                            >
                              {row.isActive
                                ? fa
                                  ? "توقف"
                                  : "Pause"
                                : fa
                                  ? "فعال‌سازی"
                                  : "Enable"}
                            </button>
                            <button
                              type="button"
                              className={styles.rowButton}
                              disabled={busyId === row.id}
                              onClick={() => (isEditing ? setEditingId(null) : startEdit(row))}
                            >
                              {fa ? "ویرایش" : "Edit"}
                            </button>
                            <button
                              type="button"
                              className={styles.quietButton}
                              disabled={busyId === row.id}
                              onClick={() => void removeCode(row)}
                            >
                              {fa ? "حذف" : "Delete"}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
