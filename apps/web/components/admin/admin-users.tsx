"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { QueryError } from "@/components/query-error";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDate, formatPrice } from "@/lib/format";
import { downloadCsv } from "@/lib/csv-export";
import type { Locale } from "@/lib/i18n";
import { useApi } from "@/lib/use-api";
import styles from "./admin.module.css";
import {
  UserActivityPanel,
  UserNotePanel,
  UserSessionsPanel,
  UserTicketsPanel,
  UserWalletPanel,
} from "./admin-user-management";

type UserRow = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: "USER" | "ADMIN";
  createdAt: string;
  suspendedAt: string | null;
};
type PageInfo = { total: number; page: number; pageSize: number };
type UserList = PageInfo & { items: UserRow[]; customerCount: number; suspendedCount: number };
type UserDetail = PageInfo & {
  user: UserRow & {
    suspensionReason: string | null;
    recoveryEmailVerified: boolean;
    walletBalanceIrr: number;
    resellerEnabled: boolean;
    adminNote: string | null;
  };
  orders: {
    id: string;
    createdAt: string;
    paymentStatus: string;
    totalAmount: number;
    currency: string;
    items: {
      id: string;
      quantity: number;
      product: { name: string };
      plan: { label: string };
      _count: { fulfilledItems: number };
    }[];
  }[];
};

const label = (user: UserRow, fa: boolean) =>
  user.suspendedAt ? (fa ? "معلق" : "Suspended") : fa ? "فعال" : "Active";

function Pagination({
  data,
  change,
  locale,
}: {
  data: PageInfo;
  change: (page: number) => void;
  locale: Locale;
}) {
  const count = Math.max(1, Math.ceil(data.total / data.pageSize));
  if (count === 1 && data.page === 1) return null;
  const fa = locale === "fa";
  return (
    <nav
      className="mt-4 flex flex-wrap items-center gap-3"
      aria-label={fa ? "صفحه‌بندی" : "Pagination"}
    >
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={data.page <= 1}
        onClick={() => change(data.page - 1)}
      >
        {fa ? "قبلی" : "Previous"}
      </Button>
      <span>
        {data.page.toLocaleString(locale)} / {count.toLocaleString(locale)}
      </span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={data.page >= count}
        onClick={() => change(data.page + 1)}
      >
        {fa ? "بعدی" : "Next"}
      </Button>
    </nav>
  );
}

export function AdminUsers({ locale }: { locale: Locale }) {
  const fa = locale === "fa";
  const { token } = useAuth();
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const query = new URLSearchParams({ page: String(page) });
  if (search) query.set("q", search);
  if (status) query.set("status", status);
  const { data, loading, error, refetch } = useApi<UserList>(
    token ? `/admin/users?${query}` : null,
    token ?? undefined,
  );
  return (
    <div className={styles.dashboard}>
      <header className={styles.dashboardHeader}>
        <h1>{fa ? "کاربران" : "Users"}</h1>
        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.quietButton}
            disabled={!data?.items.length}
            onClick={() => {
              if (!data?.items.length) return;
              downloadCsv(
                "oosta-users.csv",
                ["UserID", "Name", "Email", "Phone", "Role", "Status", "CreatedAt"],
                data.items.map((u) => [
                  u.id,
                  u.name,
                  u.email ?? "",
                  u.phone ?? "",
                  u.role,
                  u.suspendedAt ? "SUSPENDED" : "ACTIVE",
                  u.createdAt,
                ]),
              );
            }}
          >
            {fa ? "خروجی CSV" : "Export CSV"}
          </button>
          <button type="button" className={styles.quietButton} onClick={refetch} disabled={loading}>
            {fa ? "به‌روزرسانی" : "Refresh"}
          </button>
        </div>
      </header>
      {data && (
        <dl className="grid gap-3 sm:grid-cols-3">
          {[
            [fa ? "کل مشتریان" : "Total customers", data.customerCount],
            [fa ? "فعال" : "Active", data.customerCount - data.suspendedCount],
            [fa ? "معلق" : "Suspended", data.suspendedCount],
          ].map(([title, value]) => (
            <div className={styles.panel} key={title}>
              <dt>{title}</dt>
              <dd className="mt-2 text-2xl font-bold">{value.toLocaleString(locale)}</dd>
            </div>
          ))}
        </dl>
      )}
      <form
        className={styles.orderFilters}
        onSubmit={(event) => {
          event.preventDefault();
          setSearch(input.trim());
          setPage(1);
        }}
      >
        <label className={styles.searchBox}>
          <span className="sr-only">{fa ? "جست‌وجوی کاربر" : "Find a user"}</span>
          <Input
            type="search"
            dir="auto"
            maxLength={100}
            placeholder={fa ? "نام، ایمیل یا شماره" : "Name, email or phone"}
            value={input}
            onChange={(event) => {
              setInput(event.target.value);
              if (!event.target.value) {
                setSearch("");
                setPage(1);
              }
            }}
          />
        </label>
        <Button type="submit" variant="outline">
          {fa ? "جست‌وجو" : "Search"}
        </Button>
        <label>
          <span className="sr-only">{fa ? "وضعیت حساب" : "Account status"}</span>
          <select
            className="min-h-11 rounded-xl border border-border bg-surface px-3"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
          >
            <option value="">{fa ? "همهٔ وضعیت‌ها" : "All statuses"}</option>
            <option value="active">{fa ? "فعال" : "Active"}</option>
            <option value="suspended">{fa ? "معلق" : "Suspended"}</option>
          </select>
        </label>
      </form>
      <section className={styles.panel} aria-live="polite">
        {loading ? (
          <p role="status">{fa ? "در حال دریافت…" : "Loading…"}</p>
        ) : error ? (
          <QueryError
            message={fa ? "فهرست کاربران دریافت نشد." : "Could not load users."}
            onRetry={refetch}
          />
        ) : (
          data && (
            <>
              {data.items.length ? (
                <ul className="grid gap-2">
                  {data.items.map((user) => (
                    <li key={user.id}>
                      <Link
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3 hover:bg-surface"
                        href={`/${locale}/admin/users/${user.id}`}
                      >
                        <span className="min-w-0">
                          <strong className="block" dir="auto">
                            {user.name}
                          </strong>
                          <span className="break-all text-sm text-muted">
                            <bdi>{user.email ?? user.phone ?? "—"}</bdi>
                          </span>
                        </span>
                        <span className="flex flex-wrap items-center gap-2">
                          {user.role === "ADMIN" && <Badge>{fa ? "مدیر" : "Admin"}</Badge>}
                          <Badge tone={user.suspendedAt ? "danger" : "success"}>
                            {label(user, fa)}
                          </Badge>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>{fa ? "کاربری با این فیلتر پیدا نشد." : "No users match these filters."}</p>
              )}
              <Pagination data={data} change={setPage} locale={locale} />
            </>
          )
        )}
      </section>
    </div>
  );
}

export function AdminUserDetail({ id, locale }: { id: string; locale: Locale }) {
  const fa = locale === "fa";
  const { token } = useAuth();
  const [page, setPage] = useState(1);
  const [reason, setReason] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const sending = useRef(false);
  const [activityVersion, setActivityVersion] = useState(0);
  const bumpActivity = () => setActivityVersion((value) => value + 1);
  const path = `/admin/users/${id}`;
  const { data, loading, error, refetch } = useApi<UserDetail>(
    token ? `${path}?page=${page}` : null,
    token ?? undefined,
  );
  const user = data?.user;
  async function changeStatus(suspended: boolean) {
    if (sending.current || !token || user?.role !== "USER") return;
    sending.current = true;
    setBusy(true);
    setMessage("");
    try {
      await api.patch(
        `${path}/status`,
        suspended ? { suspended, reason: reason.trim() } : { suspended },
        token,
      );
      setEditing(false);
      setReason("");
      refetch();
      bumpActivity();
    } catch {
      setMessage(
        fa ? "تغییر وضعیت ثبت نشد. دوباره تلاش کن." : "The change could not be saved. Try again.",
      );
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  return (
    <div className={styles.dashboard}>
      <header className={styles.dashboardHeader}>
        <h1 dir="auto">{user?.name ?? (fa ? "جزئیات کاربر" : "User details")}</h1>
        <Link href={`/${locale}/admin/users`} className={styles.secondaryLink}>
          {fa ? "فهرست کاربران" : "User list"}
        </Link>
      </header>
      {loading ? (
        <p role="status">{fa ? "در حال دریافت…" : "Loading…"}</p>
      ) : error?.status === 404 ? (
        <p>{fa ? "کاربر پیدا نشد." : "User not found."}</p>
      ) : error ? (
        <QueryError
          message={fa ? "اطلاعات کاربر دریافت نشد." : "Could not load user details."}
          onRetry={refetch}
        />
      ) : (
        user &&
        data && (
          <>
            <section className={styles.panel} aria-label={fa ? "اطلاعات حساب" : "Account profile"}>
              <Badge tone={user.suspendedAt ? "danger" : "success"}>{label(user, fa)}</Badge>
              <dl className={`${styles.receiptFacts} mt-4`}>
                <div>
                  <dt>{fa ? "ایمیل" : "Email"}</dt>
                  <dd className="break-all">
                    <bdi>{user.email ?? "—"}</bdi>
                  </dd>
                </div>
                <div>
                  <dt>{fa ? "شماره تماس" : "Phone"}</dt>
                  <dd>
                    <bdi>{user.phone ?? "—"}</bdi>
                  </dd>
                </div>
                <div>
                  <dt>{fa ? "موجودی کیف پول" : "Wallet balance"}</dt>
                  <dd>
                    <strong>{formatPrice(user.walletBalanceIrr, "IRR", locale)}</strong>
                  </dd>
                </div>
                <div>
                  <dt>{fa ? "نقش" : "Role"}</dt>
                  <dd>
                    {user.role === "ADMIN"
                      ? fa
                        ? "مدیر"
                        : "Administrator"
                      : user.resellerEnabled
                        ? fa
                          ? "همکار"
                          : "Reseller"
                        : fa
                          ? "مشتری"
                          : "Customer"}
                  </dd>
                </div>
                <div>
                  <dt>{fa ? "عضویت" : "Joined"}</dt>
                  <dd>{formatDate(user.createdAt, locale)}</dd>
                </div>
                <div>
                  <dt>{fa ? "ایمیل بازیابی" : "Recovery email"}</dt>
                  <dd>
                    {user.recoveryEmailVerified
                      ? fa
                        ? "تأیید شده"
                        : "Verified"
                      : fa
                        ? "تأیید نشده"
                        : "Unverified"}
                  </dd>
                </div>
                {user.suspendedAt && (
                  <div>
                    <dt>{fa ? "دلیل تعلیق" : "Suspension reason"}</dt>
                    <dd dir="auto">{user.suspensionReason}</dd>
                  </div>
                )}
              </dl>
              {user.role === "USER" && (
                <div className="mt-4">
                  {user.suspendedAt ? (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void changeStatus(false)}
                    >
                      {fa ? "رفع تعلیق" : "Restore access"}
                    </Button>
                  ) : editing ? (
                    <form
                      className="grid max-w-lg gap-3"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void changeStatus(true);
                      }}
                    >
                      <label className="grid gap-2">
                        {fa ? "دلیل تعلیق" : "Reason for suspension"}
                        <Input
                          required
                          minLength={3}
                          maxLength={300}
                          dir="auto"
                          value={reason}
                          onChange={(event) => setReason(event.target.value)}
                        />
                      </label>
                      <p className="text-sm text-muted">
                        {fa
                          ? "نشست‌های فعلی کاربر بسته می‌شوند. سفارش‌ها و خریدها حفظ می‌شوند."
                          : "Current sessions will be revoked. Orders and purchases are retained."}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="submit"
                          variant="danger"
                          disabled={busy || reason.trim().length < 3}
                        >
                          {fa ? "تأیید تعلیق" : "Confirm suspension"}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={busy}
                          onClick={() => setEditing(false)}
                        >
                          {fa ? "انصراف" : "Cancel"}
                        </Button>
                      </div>
                    </form>
                  ) : (
                    <Button type="button" variant="danger" onClick={() => setEditing(true)}>
                      {fa ? "تعلیق حساب" : "Suspend account"}
                    </Button>
                  )}
                </div>
              )}
              {message && (
                <p className="mt-2 text-sm text-danger" role="alert">
                  {message}
                </p>
              )}
            </section>
            {token && (
              <>
                <UserWalletPanel
                  userId={user.id}
                  token={token}
                  locale={locale}
                  canAdjust={user.role === "USER"}
                  onChanged={() => {
                    refetch();
                    bumpActivity();
                  }}
                />
                <div className="grid gap-4 lg:grid-cols-2">
                  <UserNotePanel
                    key={user.id}
                    userId={user.id}
                    token={token}
                    locale={locale}
                    initial={user.adminNote}
                    onChanged={bumpActivity}
                  />
                  <UserSessionsPanel
                    userId={user.id}
                    token={token}
                    locale={locale}
                    canRevoke={user.role === "USER"}
                    onChanged={bumpActivity}
                  />
                </div>
              </>
            )}
            <section className={styles.panel} aria-labelledby="user-order-history">
              <h2 id="user-order-history" className={styles.panelTitle}>
                {fa ? "خریدها و سفارش‌ها" : "Purchases and orders"} (
                {data.total.toLocaleString(locale)})
              </h2>
              {data.orders.length === 0 ? (
                <p>{fa ? "سفارشی ثبت نشده است." : "No orders yet."}</p>
              ) : (
                <ul className="mt-3 grid gap-3">
                  {data.orders.map((order) => (
                    <li key={order.id} className="grid gap-2 rounded-xl border border-border p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Link
                          href={`/${locale}/admin/orders/${order.id}`}
                          className="font-bold text-primary"
                        >
                          <bdi>#{order.id.slice(-8)}</bdi>
                        </Link>
                        <time dateTime={order.createdAt} className="text-sm text-muted">
                          {formatDate(order.createdAt, locale)}
                        </time>
                        <strong>{formatPrice(order.totalAmount, order.currency, locale)}</strong>
                        <Badge tone={order.paymentStatus === "PAID" ? "success" : "muted"}>
                          {order.paymentStatus === "PAID"
                            ? fa
                              ? "پرداخت‌شده"
                              : "Paid"
                            : fa
                              ? "مشاهدهٔ وضعیت در سفارش"
                              : "See order status"}
                        </Badge>
                      </div>
                      <ul className="grid gap-1 text-sm">
                        {order.items.map((item) => (
                          <li
                            key={item.id}
                            className="flex flex-wrap items-center justify-between gap-2"
                          >
                            <span dir="auto">
                              {item.product.name} · {item.plan.label} ×{" "}
                              {item.quantity.toLocaleString(locale)}
                            </span>
                            <span className="text-muted">
                              {fa ? "تحویل‌شده" : "Delivered"}{" "}
                              {item._count.fulfilledItems.toLocaleString(locale)} /{" "}
                              {item.quantity.toLocaleString(locale)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              )}
              <Pagination data={data} change={setPage} locale={locale} />
            </section>
            {token && (
              <div className="grid gap-4 lg:grid-cols-2">
                <UserTicketsPanel userId={user.id} token={token} locale={locale} />
                <UserActivityPanel
                  userId={user.id}
                  token={token}
                  locale={locale}
                  version={activityVersion}
                />
              </div>
            )}
          </>
        )
      )}
    </div>
  );
}
