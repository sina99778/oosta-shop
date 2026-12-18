"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/use-api";
import { api } from "@/lib/api";
import { apiErrorMessage } from "@/lib/api-error-message";
import { latinDigits } from "@/lib/navigation";
import { formatDate, formatPrice } from "@/lib/format";
import { downloadCsv } from "@/lib/csv-export";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { QueryError } from "@/components/query-error";
import type { Locale } from "@/lib/i18n";
import type { AdminResellersResponse, ResellerProgram } from "@/lib/types";
import styles from "./admin.module.css";

export function AdminResellers({ locale }: { locale: Locale }) {
  const fa = locale === "fa";
  const { token } = useAuth();
  const [search, setSearch] = useState("");
  const { data, loading, error, refetch } = useApi<AdminResellersResponse>(
    token ? "/admin/resellers" : null,
    token ?? undefined,
  );
  const term = search.trim().toLowerCase();
  const matchingUsers = data?.users.filter((u) => {
    if (!term) return true;
    return `${u.name} ${u.email ?? ""} ${u.phone ?? ""} ${u.tier?.nameFa ?? ""} ${u.tier?.nameEn ?? ""}`
      .toLowerCase()
      .includes(term);
  });

  return (
    <div className={styles.dashboard}>
      <header className={styles.dashboardHeader}>
        <div>
          <h1>{fa ? "مدیریت همکاری در فروش و کیف پول" : "Resellers & Wallets"}</h1>
          <p className={styles.today}>
            {fa
              ? "بررسی رسیدهای شارژ کیف پول، تنظیم درصد تخفیف همکاران (تا ۱۵٪) و قوانین سطوح نمایندگی."
              : "Review wallet top-up receipts, manage reseller discount overrides (up to 15%), and configure tiers."}
          </p>
        </div>
        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.quietButton}
            disabled={!matchingUsers?.length}
            onClick={() => {
              if (!matchingUsers?.length) return;
              downloadCsv(
                "oosta-resellers.csv",
                ["Name", "Email", "Phone", "WalletToman", "TotalTopupToman", "DiscountPercent", "Tier"],
                matchingUsers.map((u) => [
                  u.name,
                  u.email ?? "",
                  u.phone ?? "",
                  u.walletBalanceToman,
                  u.totalTopupToman,
                  u.effectiveDiscountPercent,
                  u.tier?.nameFa ?? u.tier?.nameEn ?? "",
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

      {loading ? (
        <div className={styles.panel} role="status">
          <Spinner className="size-5" />
        </div>
      ) : error || !data ? (
        <QueryError
          message={fa ? "خطا در دریافت اطلاعات همکاری در فروش." : "Unable to load resellers."}
          onRetry={refetch}
        />
      ) : (
        <div className="grid gap-5">
          <Card className="p-5 grid gap-3">
            <h2 className="text-base font-extrabold">
              {fa
                ? `رسیدهای شارژ در انتظار بررسی (${data.pendingTopups.length.toLocaleString("fa-IR")})`
                : `Pending top-up receipts (${data.pendingTopups.length})`}
            </h2>
            {data.pendingTopups.length === 0 ? (
              <p className="text-sm text-muted">
                {fa ? "رسید شارژی در انتظار بررسی نیست." : "No pending top-up receipts."}
              </p>
            ) : (
              <div className="grid gap-3">
                {data.pendingTopups.map((t) => (
                  <PendingTopupRow
                    key={t.id}
                    topup={t}
                    locale={locale}
                    token={token ?? undefined}
                    onReviewed={refetch}
                  />
                ))}
              </div>
            )}
          </Card>

          <Card className="p-5 grid gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-extrabold">
                {fa ? "همکاران و کیف پول کاربران" : "Reseller accounts & wallets"}
              </h2>
              <div className="w-full sm:w-64">
                <Input
                  type="search"
                  placeholder={fa ? "جست‌وجوی نام، ایمیل یا سطح..." : "Search name, email, tier..."}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            </div>
            {!matchingUsers || matchingUsers.length === 0 ? (
              <p className="text-sm text-muted">
                {data.users.length === 0
                  ? fa
                    ? "هنوز هیچ کاربر همکار یا دارای موجودی ثبت نشده است."
                    : "No reseller users yet."
                  : fa
                    ? "همکاری با این مشخصات یافت نشد."
                    : "No matching reseller users."}
              </p>
            ) : (
              <div className="grid gap-3">
                {matchingUsers.map((u) => (
                  <ResellerUserRow
                    key={u.id}
                    user={u}
                    locale={locale}
                    token={token ?? undefined}
                    onUpdated={refetch}
                  />
                ))}
              </div>
            )}
          </Card>

          <ConfigPanel
            config={data.config}
            locale={locale}
            token={token ?? undefined}
            onSaved={refetch}
          />
        </div>
      )}
    </div>
  );
}

function PendingTopupRow({
  topup,
  locale,
  token,
  onReviewed,
}: {
  topup: AdminResellersResponse["pendingTopups"][number];
  locale: Locale;
  token: string | undefined;
  onReviewed: () => void;
}) {
  const fa = locale === "fa";
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ url: string; isPdf: boolean } | null>(null);
  const urlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
  }, []);

  async function toggleImage() {
    if (preview) {
      URL.revokeObjectURL(preview.url);
      urlRef.current = null;
      setPreview(null);
      return;
    }
    try {
      const blob = await api.blob(`/admin/resellers/topups/${topup.id}/receipt`, token);
      const url = URL.createObjectURL(blob);
      urlRef.current = url;
      setPreview({ url, isPdf: topup.receiptMimeType === "application/pdf" });
    } catch (e) {
      setErr(apiErrorMessage(e, locale, fa ? "خطا در نمایش رسید." : "Unable to load receipt."));
    }
  }

  async function review(action: "approve" | "reject") {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      await api.post(
        `/admin/resellers/topups/${topup.id}/${action}`,
        { note: note.trim() || null },
        token,
      );
      onReviewed();
    } catch (e) {
      setErr(apiErrorMessage(e, locale, fa ? "عملیات ناموفق بود." : "Action failed."));
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-border bg-surface p-4 grid gap-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <strong>{topup.user.name}</strong>{" "}
          <span className="text-xs text-muted" dir="ltr">
            ({topup.user.email ?? topup.user.phone ?? topup.user.id})
          </span>
          <div className="text-xs text-muted">
            {formatDate(topup.createdAt, locale)}
            {topup.receiptReference ? ` · Ref: ${topup.receiptReference}` : ""}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <strong className="text-primary">{formatPrice(topup.amountIrr, "IRR", locale)}</strong>
          <Button type="button" size="sm" variant="outline" onClick={() => void toggleImage()}>
            {preview ? (fa ? "بستن رسید" : "Hide") : fa ? "مشاهده رسید" : "View receipt"}
          </Button>
        </div>
      </div>

      {preview && (
        <div>
          {preview.isPdf ? (
            <a href={preview.url} target="_blank" rel="noopener noreferrer" className="text-primary underline">
              {fa ? "باز کردن PDF رسید" : "Open receipt PDF"}
            </a>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={preview.url}
              alt={fa ? "رسید شارژ کیف پول" : "Top-up receipt"}
              className="max-h-72 rounded-lg border border-border object-contain"
            />
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Input
          className="max-w-xs h-9 text-xs"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={fa ? "یادداشت بررسی (اختیاری)" : "Review note"}
        />
        <Button type="button" size="sm" disabled={busy} onClick={() => void review("approve")}>
          {fa ? "تایید و شارژ کیف پول" : "Approve & credit"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="danger"
          disabled={busy}
          onClick={() => void review("reject")}
        >
          {fa ? "رد" : "Reject"}
        </Button>
      </div>

      {err && <p className="text-xs text-danger">{err}</p>}
    </div>
  );
}

function ResellerUserRow({
  user,
  locale,
  token,
  onUpdated,
}: {
  user: AdminResellersResponse["users"][number];
  locale: Locale;
  token: string | undefined;
  onUpdated: () => void;
}) {
  const fa = locale === "fa";
  const [overrideRaw, setOverrideRaw] = useState(
    user.resellerDiscountOverride !== null ? String(user.resellerDiscountOverride) : "",
  );
  const [adjustRaw, setAdjustRaw] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      const overrideVal = overrideRaw.trim()
        ? Number(latinDigits(overrideRaw.trim()))
        : null;
      const adjustVal = adjustRaw.trim() ? Number(latinDigits(adjustRaw.trim())) : undefined;
      await api.patch(
        `/admin/resellers/users/${user.id}`,
        {
          resellerDiscountOverride: overrideVal,
          ...(adjustVal ? { walletAdjustToman: adjustVal } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
        },
        token,
      );
      setAdjustRaw("");
      setNote("");
      onUpdated();
    } catch (error) {
      setErr(apiErrorMessage(error, locale, fa ? "ذخیره ناموفق بود." : "Save failed."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="rounded-xl border border-border bg-surface p-4 grid gap-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <strong>{user.name}</strong>{" "}
          <span className="text-xs text-muted" dir="ltr">
            {user.email ?? user.phone ?? user.id}
          </span>
          <div className="text-xs text-muted">
            {fa ? "مجموع شارژ:" : "Total top-ups:"}{" "}
            {formatPrice(user.totalTopupToman * 10, "IRR", locale)}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="primary">
            {fa
              ? `تخفیف فعال: ${user.effectiveDiscountPercent.toLocaleString("fa-IR")}٪`
              : `Discount: ${user.effectiveDiscountPercent}%`}
          </Badge>
          <Badge tone="success">
            {fa ? "کیف پول:" : "Wallet:"} {formatPrice(user.walletBalanceIrr, "IRR", locale)}
          </Badge>
        </div>
      </div>

      <div className="grid gap-2 md:grid-cols-4 items-end">
        <div className="grid gap-1">
          <label className="text-xs text-muted">
            {fa ? "تخفیف دستی ۰ تا ۱۵٪ (خالی = خودکار)" : "Discount override 0-15"}
          </label>
          <Input
            dir="ltr"
            value={overrideRaw}
            onChange={(e) => setOverrideRaw(e.target.value)}
            placeholder={fa ? "خودکار" : "Auto"}
          />
        </div>
        <div className="grid gap-1">
          <label className="text-xs text-muted">
            {fa ? "تغییر موجودی (تومان، + یا -)" : "Wallet adjust (+/- Toman)"}
          </label>
          <Input
            dir="ltr"
            value={adjustRaw}
            onChange={(e) => setAdjustRaw(e.target.value)}
            placeholder="0"
          />
        </div>
        <div className="grid gap-1">
          <label className="text-xs text-muted">{fa ? "توضیح تغییر موجودی" : "Adjustment note"}</label>
          <Input value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <Button type="submit" size="sm" disabled={busy}>
          {fa ? "ذخیره" : "Save"}
        </Button>
      </div>
      {err && <p className="text-xs text-danger">{err}</p>}
    </form>
  );
}

function ConfigPanel({
  config,
  locale,
  token,
  onSaved,
}: {
  config: ResellerProgram;
  locale: Locale;
  token: string | undefined;
  onSaved: () => void;
}) {
  const fa = locale === "fa";
  const [enabled, setEnabled] = useState(config.enabled);
  const [minTopup, setMinTopup] = useState(String(config.minTopupToman));
  const [tiers, setTiers] = useState(config.tiers);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErr(null);
    setSavedMsg(false);
    try {
      await api.patch(
        "/admin/resellers/config",
        {
          enabled,
          minTopupToman: Number(latinDigits(minTopup)),
          tiers,
        },
        token,
      );
      setSavedMsg(true);
      onSaved();
    } catch (error) {
      setErr(apiErrorMessage(error, locale, fa ? "ذخیره تنظیمات ناموفق بود." : "Save failed."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-5 grid gap-4">
      <h2 className="text-base font-extrabold">
        {fa ? "تنظیمات سطوح و حداقل شارژ" : "Program & tier settings"}
      </h2>
      <form onSubmit={save} className="grid gap-4">
        <div className="flex flex-wrap items-center gap-4">
          <label className="inline-flex items-center gap-2 text-sm font-semibold">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            {fa ? "سیستم همکاری در فروش فعال باشد" : "Program enabled"}
          </label>
          <div className="flex items-center gap-2">
            <label htmlFor="reseller-min-topup" className="text-xs font-bold text-muted">
              {fa ? "حداقل هر بار شارژ (تومان):" : "Min top-up (Toman):"}
            </label>
            <Input
              id="reseller-min-topup"
              dir="ltr"
              className="w-40"
              value={minTopup}
              onChange={(e) => setMinTopup(e.target.value)}
            />
          </div>
        </div>

        <div className="grid gap-2 md:grid-cols-3">
          {tiers.map((tier, idx) => (
            <div key={tier.key} className="rounded-xl border border-border bg-surface p-3 grid gap-2">
              <strong className="text-sm">{fa ? tier.nameFa : tier.nameEn}</strong>
              <label className="text-xs text-muted">
                {fa ? "حداقل مجموع شارژ (تومان)" : "Min cumulative top-up"}
                <Input
                  dir="ltr"
                  className="mt-1"
                  value={String(tier.minTotalTopupToman)}
                  onChange={(e) => {
                    const v = Number(latinDigits(e.target.value)) || 0;
                    setTiers((prev) =>
                      prev.map((t, i) => (i === idx ? { ...t, minTotalTopupToman: v } : t)),
                    );
                  }}
                />
              </label>
              <label className="text-xs text-muted">
                {fa ? "درصد تخفیف (حداکثر ۱۵)" : "Discount % (max 15)"}
                <Input
                  dir="ltr"
                  className="mt-1"
                  value={String(tier.discountPercent)}
                  onChange={(e) => {
                    const v = Math.min(15, Math.max(1, Number(latinDigits(e.target.value)) || 1));
                    setTiers((prev) =>
                      prev.map((t, i) => (i === idx ? { ...t, discountPercent: v } : t)),
                    );
                  }}
                />
              </label>
            </div>
          ))}
        </div>

        <div className="flex items-center gap-3">
          <Button type="submit" disabled={busy}>
            {fa ? "ذخیره تنظیمات" : "Save settings"}
          </Button>
          {savedMsg && <span className="text-xs font-semibold text-success">{fa ? "ذخیره شد ✓" : "Saved ✓"}</span>}
          {err && <span className="text-xs font-semibold text-danger">{err}</span>}
        </div>
      </form>
    </Card>
  );
}
