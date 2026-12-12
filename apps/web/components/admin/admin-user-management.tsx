"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { QueryError } from "@/components/query-error";
import { api } from "@/lib/api";
import { apiErrorMessage } from "@/lib/api-error-message";
import { formatDate, formatPrice } from "@/lib/format";
import type { Locale } from "@/lib/i18n";
import { useApi } from "@/lib/use-api";
import styles from "./admin.module.css";

type Actor = { id: string; name: string | null } | null;
type WalletType = "TOPUP" | "PURCHASE" | "REFUND" | "ADMIN_CREDIT" | "ADMIN_DEBIT";
type WalletLedger = {
  walletBalanceIrr: number;
  items: {
    id: string;
    type: WalletType;
    amountIrr: number;
    balanceAfterIrr: number;
    orderId: string | null;
    topupId: string | null;
    note: string | null;
    createdAt: string;
    actor: Actor;
  }[];
  total: number;
  page: number;
  pageSize: number;
};
type Sessions = {
  items: {
    id: string;
    userAgent: string | null;
    ipPrefix: string | null;
    createdAt: string;
    lastSeenAt: string;
    expiresAt: string;
  }[];
};
type Tickets = {
  items: { id: string; subject: string; status: string; updatedAt: string }[];
};
type Activity = {
  items: { id: string; action: string; actorType: string; createdAt: string; actor: Actor }[];
};

const MAX_ADJUST_TOMAN = 500_000_000;

const walletTypeLabel: Record<WalletType, [string, string]> = {
  TOPUP: ["شارژ", "Top-up"],
  PURCHASE: ["خرید", "Purchase"],
  REFUND: ["بازپرداخت", "Refund"],
  ADMIN_CREDIT: ["افزایش دستی", "Manual credit"],
  ADMIN_DEBIT: ["کسر دستی", "Manual debit"],
};

const activityLabel: Record<string, [string, string]> = {
  "wallet.adjust": ["تغییر موجودی کیف پول", "Wallet adjusted"],
  "user.note.update": ["ویرایش یادداشت داخلی", "Internal note updated"],
  "user.sessions.revoke_all": ["خروج از همهٔ نشست‌ها", "All sessions revoked"],
  "reseller.user.update": ["تغییر تنظیمات همکاری", "Reseller settings changed"],
  "topup.approve": ["تأیید شارژ", "Top-up approved"],
  "topup.reject": ["رد شارژ", "Top-up rejected"],
  "order.admin_cancel": ["لغو سفارش توسط مدیر", "Order cancelled by admin"],
  "order.payment_check": ["بررسی پرداخت در درگاه", "Gateway payment check"],
  "order.item_replace": ["تعویض قلم تحویل‌شده", "Delivered unit replaced"],
  "order.note.update": ["ویرایش یادداشت داخلی", "Internal note updated"],
  "order.refund": ["ثبت بازپرداخت", "Refund recorded"],
  "order.snapppay.update": ["کاهش مبلغ اسنپ‌پی", "SnappPay amount reduced"],
  "order.snapppay.cancel": ["لغو اسنپ‌پی", "SnappPay cancelled"],
};

const ticketStatus: Record<string, [string, string]> = {
  OPEN: ["باز", "Open"],
  ANSWERED: ["پاسخ داده شده", "Answered"],
  CLOSED: ["بسته", "Closed"],
};

const pick = (pair: [string, string] | undefined, fa: boolean, fallback: string) =>
  pair ? pair[fa ? 0 : 1] : fallback;

/** Accepts Persian/Arabic digits and thousands separators; returns whole toman or NaN. */
function parseToman(raw: string): number {
  const ascii = raw
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[,٬،\s]/g, "");
  return /^\d{1,12}$/.test(ascii) ? Number(ascii) : Number.NaN;
}

function newKey() {
  return crypto.randomUUID();
}

function Pager({
  page,
  total,
  pageSize,
  onChange,
  fa,
  locale,
}: {
  page: number;
  total: number;
  pageSize: number;
  onChange: (page: number) => void;
  fa: boolean;
  locale: Locale;
}) {
  const count = Math.max(1, Math.ceil(total / pageSize));
  if (count === 1) return null;
  return (
    <nav className="mt-3 flex items-center gap-3" aria-label={fa ? "صفحه‌بندی" : "Pagination"}>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
      >
        {fa ? "قبلی" : "Previous"}
      </Button>
      <span className="text-sm">
        {page.toLocaleString(locale)} / {count.toLocaleString(locale)}
      </span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={page >= count}
        onClick={() => onChange(page + 1)}
      >
        {fa ? "بعدی" : "Next"}
      </Button>
    </nav>
  );
}

export function UserWalletPanel({
  userId,
  token,
  locale,
  canAdjust,
  onChanged,
}: {
  userId: string;
  token: string;
  locale: Locale;
  canAdjust: boolean;
  onChanged: () => void;
}) {
  const fa = locale === "fa";
  const [page, setPage] = useState(1);
  const path = `/admin/users/${userId}/wallet`;
  const { data, loading, error, refetch } = useApi<WalletLedger>(`${path}?page=${page}`, token);
  const [open, setOpen] = useState(false);
  const [direction, setDirection] = useState<"credit" | "debit">("credit");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  // One key per intended adjustment: a retry after a network error reuses it, so the
  // server applies the change at most once.
  const key = useRef(newKey());
  const sending = useRef(false);

  const toman = parseToman(amount);
  const amountValid = Number.isSafeInteger(toman) && toman >= 1 && toman <= MAX_ADJUST_TOMAN;
  const reasonValid = reason.trim().length >= 3 && reason.trim().length <= 300;
  const balance = data?.walletBalanceIrr ?? 0;
  const nextBalance = balance + (direction === "credit" ? 1 : -1) * (amountValid ? toman * 10 : 0);
  const overdraw = direction === "debit" && amountValid && nextBalance < 0;

  function resetForm() {
    setAmount("");
    setReason("");
    setDirection("credit");
    setConfirming(false);
    key.current = newKey();
  }

  async function submit() {
    if (sending.current || !amountValid || !reasonValid || overdraw) return;
    sending.current = true;
    setBusy(true);
    setMessage(null);
    try {
      const res = await api.post<{ walletBalanceIrr: number; replayed: boolean }>(
        `${path}/adjust`,
        {
          direction,
          amountToman: toman,
          reason: reason.trim(),
          idempotencyKey: key.current,
        },
        token,
      );
      setMessage({
        tone: "ok",
        text: fa
          ? `ثبت شد. موجودی جدید: ${formatPrice(res.walletBalanceIrr, "IRR", locale)}`
          : `Saved. New balance: ${formatPrice(res.walletBalanceIrr, "IRR", locale)}`,
      });
      resetForm();
      setOpen(false);
      setPage(1);
      refetch();
      onChanged();
    } catch (err) {
      setConfirming(false);
      setMessage({
        tone: "error",
        text: apiErrorMessage(
          err,
          locale,
          fa
            ? "تغییر موجودی ثبت نشد. دوباره تلاش کن؛ تکرار درخواست دوبار اعمال نمی‌شود."
            : "The adjustment was not saved. Retrying is safe; it will not be applied twice.",
        ),
      });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <section className={styles.panel} aria-labelledby={`wallet-${userId}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={`wallet-${userId}`} className={styles.panelTitle}>
          {fa ? "کیف پول" : "Wallet"}
        </h2>
        {data && (
          <strong className="text-xl" aria-live="polite">
            {formatPrice(data.walletBalanceIrr, "IRR", locale)}
          </strong>
        )}
      </div>

      {canAdjust && !open && (
        <Button
          type="button"
          className="mt-3"
          variant="soft"
          onClick={() => {
            setOpen(true);
            setMessage(null);
          }}
        >
          {fa ? "افزایش یا کسر موجودی" : "Credit or debit wallet"}
        </Button>
      )}

      {canAdjust && open && (
        <form
          className="mt-4 grid max-w-xl gap-3 rounded-xl border border-border p-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (confirming) void submit();
            else if (amountValid && reasonValid && !overdraw) setConfirming(true);
          }}
        >
          <fieldset className="flex flex-wrap gap-4" disabled={busy || confirming}>
            <legend className="mb-2 text-sm font-bold">{fa ? "نوع تغییر" : "Type"}</legend>
            {(["credit", "debit"] as const).map((value) => (
              <label key={value} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="wallet-direction"
                  value={value}
                  checked={direction === value}
                  onChange={() => setDirection(value)}
                />
                {value === "credit"
                  ? fa
                    ? "افزایش موجودی"
                    : "Credit"
                  : fa
                    ? "کسر موجودی"
                    : "Debit"}
              </label>
            ))}
          </fieldset>
          <label className="grid gap-2">
            {fa ? "مبلغ (تومان)" : "Amount (toman)"}
            <Input
              inputMode="numeric"
              autoComplete="off"
              dir="ltr"
              required
              disabled={busy || confirming}
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              aria-invalid={amount !== "" && !amountValid}
            />
          </label>
          <label className="grid gap-2">
            {fa ? "دلیل (برای مشتری و حسابرسی ثبت می‌شود)" : "Reason (recorded in the ledger)"}
            <Input
              required
              minLength={3}
              maxLength={300}
              dir="auto"
              disabled={busy || confirming}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          {amount !== "" && !amountValid && (
            <p className="text-sm text-danger" role="alert">
              {fa
                ? "مبلغ باید عدد صحیح بین ۱ تا ۵۰۰٬۰۰۰٬۰۰۰ تومان باشد."
                : "Amount must be a whole number from 1 to 500,000,000 toman."}
            </p>
          )}
          {overdraw && (
            <p className="text-sm text-danger" role="alert">
              {fa
                ? "مبلغ کسر از موجودی فعلی بیشتر است."
                : "The debit is larger than the current balance."}
            </p>
          )}
          {confirming && amountValid && (
            <p className="rounded-lg bg-primary/10 p-3 text-sm" role="status">
              {fa
                ? `${formatPrice(toman * 10, "IRR", locale)} ${direction === "credit" ? "به کیف پول اضافه" : "از کیف پول کسر"} می‌شود. موجودی پس از ثبت: ${formatPrice(nextBalance, "IRR", locale)}`
                : `${formatPrice(toman * 10, "IRR", locale)} will be ${direction === "credit" ? "credited" : "debited"}. Balance after: ${formatPrice(nextBalance, "IRR", locale)}`}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {confirming ? (
              <>
                <Button
                  type="submit"
                  variant={direction === "debit" ? "danger" : "primary"}
                  disabled={busy}
                >
                  {busy ? (fa ? "در حال ثبت…" : "Saving…") : fa ? "تأیید و ثبت" : "Confirm"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => setConfirming(false)}
                >
                  {fa ? "ویرایش" : "Edit"}
                </Button>
              </>
            ) : (
              <>
                <Button type="submit" disabled={!amountValid || !reasonValid || overdraw}>
                  {fa ? "بررسی" : "Review"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    resetForm();
                    setOpen(false);
                  }}
                >
                  {fa ? "انصراف" : "Cancel"}
                </Button>
              </>
            )}
          </div>
        </form>
      )}

      {message && (
        <p
          className={`mt-3 text-sm ${message.tone === "ok" ? "text-success" : "text-danger"}`}
          role={message.tone === "ok" ? "status" : "alert"}
        >
          {message.text}
        </p>
      )}

      <h3 className="mt-5 font-bold">{fa ? "تاریخچهٔ تراکنش‌ها" : "Transactions"}</h3>
      {loading && !data ? (
        <p role="status">{fa ? "در حال دریافت…" : "Loading…"}</p>
      ) : error ? (
        <QueryError
          message={fa ? "تراکنش‌ها دریافت نشد." : "Could not load transactions."}
          onRetry={refetch}
        />
      ) : data && data.items.length === 0 ? (
        <p className="mt-2 text-muted">{fa ? "تراکنشی ثبت نشده است." : "No transactions yet."}</p>
      ) : (
        data && (
          <>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="border-b border-border text-start text-muted">
                    <th className="p-2 text-start">{fa ? "تاریخ" : "Date"}</th>
                    <th className="p-2 text-start">{fa ? "نوع" : "Type"}</th>
                    <th className="p-2 text-start">{fa ? "مبلغ" : "Amount"}</th>
                    <th className="p-2 text-start">{fa ? "موجودی بعد" : "Balance after"}</th>
                    <th className="p-2 text-start">{fa ? "شرح" : "Details"}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((row) => (
                    <tr key={row.id} className="border-b border-border/60 align-top">
                      <td className="p-2 whitespace-nowrap">
                        <time dateTime={row.createdAt}>{formatDate(row.createdAt, locale)}</time>
                      </td>
                      <td className="p-2">
                        <Badge tone={row.amountIrr >= 0 ? "success" : "danger"}>
                          {pick(walletTypeLabel[row.type], fa, row.type)}
                        </Badge>
                      </td>
                      <td
                        className={`p-2 whitespace-nowrap font-bold ${row.amountIrr >= 0 ? "text-success" : "text-danger"}`}
                      >
                        <bdi>
                          {formatPrice(Math.abs(row.amountIrr), "IRR", locale)}{" "}
                          {row.amountIrr >= 0 ? (fa ? "واریز" : "in") : fa ? "برداشت" : "out"}
                        </bdi>
                      </td>
                      <td className="p-2 whitespace-nowrap">
                        {formatPrice(row.balanceAfterIrr, "IRR", locale)}
                      </td>
                      <td className="p-2">
                        <span dir="auto">{row.note ?? "—"}</span>
                        {row.orderId && (
                          <>
                            {" · "}
                            <Link
                              href={`/${locale}/admin/orders/${row.orderId}`}
                              className="text-primary"
                            >
                              <bdi>#{row.orderId.slice(-8)}</bdi>
                            </Link>
                          </>
                        )}
                        {row.actor && (
                          <span className="block text-xs text-muted">
                            {fa ? "توسط" : "By"} <bdi>{row.actor.name ?? row.actor.id}</bdi>
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager
              page={data.page}
              total={data.total}
              pageSize={data.pageSize}
              onChange={setPage}
              fa={fa}
              locale={locale}
            />
          </>
        )
      )}
    </section>
  );
}

export function UserNotePanel({
  userId,
  token,
  locale,
  initial,
  onChanged,
  basePath,
}: {
  userId: string;
  token: string;
  locale: Locale;
  initial: string | null;
  onChanged?: () => void;
  /** Defaults to the user endpoint; orders pass `/admin/orders/:id`. */
  basePath?: string;
}) {
  const fa = locale === "fa";
  const [saved, setSaved] = useState(initial ?? "");
  const [draft, setDraft] = useState(initial ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const dirty = draft.trim() !== saved.trim();

  async function save() {
    if (busy || !dirty) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await api.patch<{ adminNote: string | null }>(
        `${basePath ?? `/admin/users/${userId}`}/note`,
        { note: draft.trim() || null },
        token,
      );
      setSaved(res.adminNote ?? "");
      setDraft(res.adminNote ?? "");
      setMessage({ tone: "ok", text: fa ? "یادداشت ذخیره شد." : "Note saved." });
      onChanged?.();
    } catch (err) {
      setMessage({
        tone: "error",
        text: apiErrorMessage(err, locale, fa ? "یادداشت ذخیره نشد." : "Could not save the note."),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.panel} aria-labelledby={`note-${userId}`}>
      <h2 id={`note-${userId}`} className={styles.panelTitle}>
        {fa ? "یادداشت داخلی" : "Internal note"}
      </h2>
      <p className="text-sm text-muted">
        {fa ? "فقط مدیران این یادداشت را می‌بینند." : "Only administrators can see this note."}
      </p>
      <form
        className="mt-3 grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <textarea
          className="min-h-28 w-full rounded-xl border border-border bg-surface p-3 text-sm"
          dir="auto"
          maxLength={2000}
          value={draft}
          aria-label={fa ? "یادداشت داخلی" : "Internal note"}
          onChange={(event) => setDraft(event.target.value)}
        />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" size="sm" disabled={busy || !dirty}>
            {busy ? (fa ? "در حال ذخیره…" : "Saving…") : fa ? "ذخیرهٔ یادداشت" : "Save note"}
          </Button>
          <span className="text-xs text-muted">
            {draft.length.toLocaleString(locale)} / {(2000).toLocaleString(locale)}
          </span>
        </div>
      </form>
      {message && (
        <p
          className={`mt-2 text-sm ${message.tone === "ok" ? "text-success" : "text-danger"}`}
          role={message.tone === "ok" ? "status" : "alert"}
        >
          {message.text}
        </p>
      )}
    </section>
  );
}

export function UserSessionsPanel({
  userId,
  token,
  locale,
  canRevoke,
  onChanged,
}: {
  userId: string;
  token: string;
  locale: Locale;
  canRevoke: boolean;
  onChanged: () => void;
}) {
  const fa = locale === "fa";
  const { data, loading, error, refetch } = useApi<Sessions>(
    `/admin/users/${userId}/sessions`,
    token,
  );
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  async function revokeAll() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await api.post<{ revoked: number }>(
        `/admin/users/${userId}/sessions/revoke-all`,
        { confirm: true },
        token,
      );
      setMessage({
        tone: "ok",
        text: fa
          ? `کاربر از همهٔ دستگاه‌ها خارج شد (${res.revoked.toLocaleString(locale)} نشست).`
          : `Signed out everywhere (${res.revoked.toLocaleString(locale)} sessions).`,
      });
      setConfirming(false);
      refetch();
      onChanged();
    } catch (err) {
      setMessage({
        tone: "error",
        text: apiErrorMessage(
          err,
          locale,
          fa ? "خروج از نشست‌ها انجام نشد." : "Could not revoke sessions.",
        ),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.panel} aria-labelledby={`sessions-${userId}`}>
      <h2 id={`sessions-${userId}`} className={styles.panelTitle}>
        {fa ? "نشست‌های فعال" : "Active sessions"}
        {data && ` (${data.items.length.toLocaleString(locale)})`}
      </h2>
      {loading && !data ? (
        <p role="status">{fa ? "در حال دریافت…" : "Loading…"}</p>
      ) : error ? (
        <QueryError
          message={fa ? "نشست‌ها دریافت نشد." : "Could not load sessions."}
          onRetry={refetch}
        />
      ) : data && data.items.length === 0 ? (
        <p className="text-muted">{fa ? "نشست فعالی وجود ندارد." : "No active sessions."}</p>
      ) : (
        data && (
          <ul className="mt-2 grid gap-2 text-sm">
            {data.items.map((session) => (
              <li key={session.id} className="rounded-xl border border-border p-3">
                <span className="block break-all" dir="ltr">
                  {session.userAgent ?? (fa ? "مرورگر نامشخص" : "Unknown browser")}
                </span>
                <span className="text-muted">
                  {fa ? "آخرین فعالیت" : "Last seen"}: {formatDate(session.lastSeenAt, locale)}
                  {session.ipPrefix && (
                    <>
                      {" · "}
                      <bdi dir="ltr">{session.ipPrefix}</bdi>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )
      )}
      {canRevoke && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {confirming ? (
            <>
              <span className="text-sm">
                {fa
                  ? "کاربر از همهٔ دستگاه‌ها خارج می‌شود و باید دوباره وارد شود."
                  : "The user will be signed out on every device."}
              </span>
              <Button
                type="button"
                size="sm"
                variant="danger"
                disabled={busy}
                onClick={() => void revokeAll()}
              >
                {fa ? "تأیید خروج" : "Confirm sign-out"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => setConfirming(false)}
              >
                {fa ? "انصراف" : "Cancel"}
              </Button>
            </>
          ) : (
            <Button type="button" size="sm" variant="outline" onClick={() => setConfirming(true)}>
              {fa ? "خروج از همهٔ دستگاه‌ها" : "Sign out everywhere"}
            </Button>
          )}
        </div>
      )}
      {message && (
        <p
          className={`mt-2 text-sm ${message.tone === "ok" ? "text-success" : "text-danger"}`}
          role={message.tone === "ok" ? "status" : "alert"}
        >
          {message.text}
        </p>
      )}
    </section>
  );
}

export function UserTicketsPanel({
  userId,
  token,
  locale,
}: {
  userId: string;
  token: string;
  locale: Locale;
}) {
  const fa = locale === "fa";
  const { data, loading, error, refetch } = useApi<Tickets>(
    `/admin/users/${userId}/tickets`,
    token,
  );
  return (
    <section className={styles.panel} aria-labelledby={`tickets-${userId}`}>
      <h2 id={`tickets-${userId}`} className={styles.panelTitle}>
        {fa ? "تیکت‌های پشتیبانی" : "Support tickets"}
      </h2>
      {loading && !data ? (
        <p role="status">{fa ? "در حال دریافت…" : "Loading…"}</p>
      ) : error ? (
        <QueryError message={fa ? "تیکت‌ها دریافت نشد." : "Could not load tickets."} onRetry={refetch} />
      ) : data && data.items.length === 0 ? (
        <p className="text-muted">{fa ? "تیکتی ثبت نشده است." : "No tickets."}</p>
      ) : (
        data && (
          <ul className="mt-2 grid gap-2">
            {data.items.map((ticket) => (
              <li
                key={ticket.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3"
              >
                <Link
                  href={`/${locale}/admin/tickets/${ticket.id}`}
                  className="font-bold text-primary"
                  dir="auto"
                >
                  {ticket.subject}
                </Link>
                <span className="flex items-center gap-2 text-sm text-muted">
                  <Badge tone={ticket.status === "OPEN" ? "primary" : "muted"}>
                    {pick(ticketStatus[ticket.status], fa, ticket.status)}
                  </Badge>
                  <time dateTime={ticket.updatedAt}>{formatDate(ticket.updatedAt, locale)}</time>
                </span>
              </li>
            ))}
          </ul>
        )
      )}
    </section>
  );
}

export function UserActivityPanel({
  userId,
  token,
  locale,
  version,
  basePath,
}: {
  userId: string;
  token: string;
  locale: Locale;
  version: number;
  basePath?: string;
}) {
  const fa = locale === "fa";
  const { data, loading, error, refetch } = useApi<Activity>(
    `${basePath ?? `/admin/users/${userId}`}/activity?v=${version}`,
    token,
  );
  return (
    <section className={styles.panel} aria-labelledby={`activity-${userId}`}>
      <h2 id={`activity-${userId}`} className={styles.panelTitle}>
        {fa ? "تاریخچهٔ اقدامات مدیریت" : "Admin activity"}
      </h2>
      {loading && !data ? (
        <p role="status">{fa ? "در حال دریافت…" : "Loading…"}</p>
      ) : error ? (
        <QueryError
          message={fa ? "تاریخچه دریافت نشد." : "Could not load activity."}
          onRetry={refetch}
        />
      ) : data && data.items.length === 0 ? (
        <p className="text-muted">{fa ? "اقدامی ثبت نشده است." : "No admin actions yet."}</p>
      ) : (
        data && (
          <ol className="mt-2 grid gap-2 text-sm">
            {data.items.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2"
              >
                <span>
                  <strong>{pick(activityLabel[item.action], fa, item.action)}</strong>
                  {item.actor && (
                    <span className="text-muted">
                      {" · "}
                      <bdi>{item.actor.name ?? item.actor.id}</bdi>
                    </span>
                  )}
                </span>
                <time dateTime={item.createdAt} className="text-muted">
                  {formatDate(item.createdAt, locale)}
                </time>
              </li>
            ))}
          </ol>
        )
      )}
    </section>
  );
}

export { UserNotePanel as AdminNotePanel, UserActivityPanel as AdminActivityPanel };
