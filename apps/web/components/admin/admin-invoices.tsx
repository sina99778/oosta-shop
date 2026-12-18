"use client";
import { parseMoney } from "@/lib/money-input";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/use-api";
import { api } from "@/lib/api";
import { apiErrorMessage } from "@/lib/api-error-message";
import { latinDigits } from "@/lib/navigation";
import { formatDate, formatPrice } from "@/lib/format";
import { downloadCsv } from "@/lib/csv-export";
import {
  calculateCurrencyPayment,
  type SupportedForeignCurrency,
} from "@/lib/currency-payment";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { QueryError } from "@/components/query-error";
import { PaginationControls } from "@/components/pagination-controls";
import type { Locale } from "@/lib/i18n";
import type { Dictionary } from "@/app/[locale]/dictionaries";
import type {
  AdminCustomInvoiceList,
  CustomInvoiceDetail,
  CustomInvoiceStatus,
  PublicFxRates,
} from "@/lib/types";
import styles from "./admin.module.css";

type StatusFilter = "" | CustomInvoiceStatus;

function badgeTone(status: CustomInvoiceStatus): "primary" | "muted" | "success" | "danger" {
  switch (status) {
    case "PENDING":
      return "primary";
    case "PENDING_REVIEW":
      return "muted";
    case "PAID":
    case "COMPLETED":
      return "success";
    case "CANCELLED":
    case "EXPIRED":
      return "danger";
  }
}

function statusLabel(status: CustomInvoiceStatus, fa: boolean) {
  switch (status) {
    case "PENDING":
      return fa ? "در انتظار پرداخت" : "Pending";
    case "PENDING_REVIEW":
      return fa ? "بررسی رسید" : "Pending review";
    case "PAID":
      return fa ? "پرداخت شده (در انتظار انجام ارزی)" : "Paid (awaiting FX)";
    case "COMPLETED":
      return fa ? "تکمیل شده" : "Completed";
    case "CANCELLED":
      return fa ? "لغو شده" : "Cancelled";
    case "EXPIRED":
      return fa ? "منقضی شده" : "Expired";
  }
}

function invoicePayUrl(locale: Locale, inv: CustomInvoiceDetail): string {
  const path = `/${locale}/invoice/${encodeURIComponent(inv.code)}${
    inv.accessToken ? `?t=${encodeURIComponent(inv.accessToken)}` : ""
  }`;
  if (typeof window === "undefined") return path;
  return `${window.location.origin}${path}`;
}

export function AdminInvoices({ locale, dict }: { locale: Locale; dict: Dictionary }) {
  const fa = locale === "fa";
  const { token } = useAuth();
  const [filter, setFilter] = useState<StatusFilter>("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const query = new URLSearchParams({ page: String(page), pageSize: "20" });
  if (filter) query.set("status", filter);
  if (search.trim()) query.set("q", search.trim());

  const { data, loading, error, refetch } = useApi<AdminCustomInvoiceList>(
    token ? `/admin/invoices?${query}` : null,
    token ?? undefined,
  );
  const { data: rates } = useApi<PublicFxRates>("/currency-payment/rates");

  // --- Create form state ---
  const [mode, setMode] = useState<"fx" | "manual">("fx");
  const [foreignCurrency, setForeignCurrency] = useState<SupportedForeignCurrency>("USD");
  const [foreignAmountRaw, setForeignAmountRaw] = useState("25");
  const [amountTomanRaw, setAmountTomanRaw] = useState("");
  const [manualOverride, setManualOverride] = useState(false);
  const [title, setTitle] = useState("");
  const [targetSiteUrl, setTargetSiteUrl] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerContact, setCustomerContact] = useState("");
  const [expiresInHours, setExpiresInHours] = useState("72");
  const [description, setDescription] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createdInvoice, setCreatedInvoice] = useState<CustomInvoiceDetail | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const parsedForeign = parseMoney(foreignAmountRaw);
  const [reason,setReason] = useState("");
  const overriding = mode === "fx" && manualOverride;

  const fxQuote = useMemo(() => {
    if (mode !== "fx") return null;
    const rate = rates?.currencies[foreignCurrency];
    if (!rate || !Number.isFinite(parsedForeign)) return null;
    return calculateCurrencyPayment(foreignCurrency, parsedForeign, rate.irr);
  }, [mode, rates, foreignCurrency, parsedForeign]);

  const effectiveToman =
    mode === "fx" && !manualOverride
      ? (fxQuote ? String(fxQuote.totalToman) : "")
      : amountTomanRaw;

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    if (!token || creating) return;
    setCreateError(null);

    if (mode === "fx" && (!Number.isFinite(parsedForeign) || (!fxQuote && !manualOverride))) {
      setCreateError(fa ? "مبلغ یا نرخ ارز معتبر نیست." : "Check the amount and rate.");
      return;
    }
    const parsedToman = parseMoney(effectiveToman,true);
    if (!Number.isSafeInteger(parsedToman) || parsedToman < 1000) {
      setCreateError(fa ? "مبلغ فاکتور باید حداقل ۱٬۰۰۰ تومان باشد." : "Amount must be at least 1,000 Toman.");
      return;
    }

    setCreating(true);
    try {
      const payload: Record<string, unknown> = {
        title: title.trim(),
        amountToman: parsedToman,
        description: description.trim() || null,
        targetSiteUrl: targetSiteUrl.trim() || null,
        customerName: customerName.trim() || null,
        customerContact: customerContact.trim() || null,
        expiresInHours: expiresInHours.trim() ? Number(latinDigits(expiresInHours)) : null,
      };
      if (mode === "fx" && Number.isFinite(parsedForeign)) {
        payload.foreignCurrency = foreignCurrency;
        payload.foreignAmount = parsedForeign;
        if(overriding) payload.overrideReason = reason.trim();
      }
      const res = await api.post<{ invoice: CustomInvoiceDetail }>("/admin/invoices", payload, token);
      setCreatedInvoice(res.invoice);
      setTitle("");
      setTargetSiteUrl("");
      setDescription("");
      setManualOverride(false);
      setReason(""); setAmountTomanRaw("");
      refetch();
    } catch (err) {
      setCreateError(
        apiErrorMessage(
          err,
          locale,
          fa ? "صدور فاکتور ناموفق بود." : "Unable to create invoice.",
        ),
      );
    } finally {
      setCreating(false);
    }
  }

  async function copyLink(inv: CustomInvoiceDetail) {
    try {
      await navigator.clipboard.writeText(invoicePayUrl(locale, inv));
      setCopiedId(inv.id);
      setTimeout(() => setCopiedId((curr) => (curr === inv.id ? null : curr)), 2000);
    } catch {
      // Ignore clipboard failure
    }
  }

  const tabs: { key: StatusFilter; label: string; count?: number }[] = [
    { key: "", label: fa ? "همه" : "All" },
    { key: "PENDING", label: fa ? "در انتظار پرداخت" : "Pending" },
    {
      key: "PENDING_REVIEW",
      label: fa ? "بررسی رسید" : "Pending review",
      count: data?.counts.pendingReview,
    },
    {
      key: "PAID",
      label: fa ? "آماده پرداخت ارزی" : "Paid / Awaiting FX",
      count: data?.counts.paidAwaitingFx,
    },
    { key: "COMPLETED", label: fa ? "تکمیل شده" : "Completed" },
    { key: "CANCELLED", label: fa ? "لغو شده" : "Cancelled" },
  ];

  return (
    <div className={styles.dashboard}>
      <header className={styles.dashboardHeader}>
        <div>
          <h1>{fa ? "صدور فاکتور دلخواه و پرداخت ارزی" : "Custom & FX Invoices"}</h1>
          <p className={styles.today}>
            {fa
              ? "فاکتور اختصاصی با مبلغ دلخواه یا بر اساس نرخ لحظه‌ای ارز صادر کنید تا مشتری با هر درگاهی پرداخت کند."
              : "Issue arbitrary-amount or live FX-calculated payment links for any enabled gateway."}
          </p>
        </div>
        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.quietButton}
            disabled={!data?.items.length}
            onClick={() => {
              if (!data?.items.length) return;
              downloadCsv(
                "oosta-custom-invoices.csv",
                ["Code", "Title", "Customer", "Currency", "ForeignAmount", "TotalIRR", "Status", "CreatedAt"],
                data.items.map((inv) => [
                  inv.code,
                  inv.title,
                  inv.customerName ?? "",
                  inv.foreignCurrency ?? "IRR",
                  inv.foreignAmount ?? "",
                  inv.amountIrr,
                  inv.status,
                  inv.createdAt,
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

      <Card className="grid gap-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-extrabold">
            {fa ? "صدور فاکتور جدید" : "Issue new invoice"}
          </h2>
          <div className="flex gap-2" role="group" aria-label={fa ? "حالت محاسبه" : "Calculation mode"}>
            <Button
              type="button"
              size="sm"
              variant={mode === "fx" ? "primary" : "outline"}
              onClick={() => {
                setMode("fx");
                setManualOverride(false);
      setReason(""); setAmountTomanRaw("");
              }}
            >
              {fa ? "محاسبه ارزی (نرخ لحظه‌ای)" : "FX Calculator"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={mode === "manual" ? "primary" : "outline"}
              onClick={() => setMode("manual")}
            >
              {fa ? "مبلغ دلخواه (تومان)" : "Manual Toman"}
            </Button>
          </div>
        </div>

        <form onSubmit={handleCreate} className="grid gap-4">
          {mode === "fx" && (
            <div className="grid gap-3 rounded-xl border border-border bg-surface p-4 md:grid-cols-3">
              <div className="grid gap-1.5">
                <label htmlFor="adm-inv-currency" className="text-xs font-bold text-muted">
                  {fa ? "ارز" : "Currency"}
                </label>
                <select
                  id="adm-inv-currency"
                  className="h-11 rounded-xl border border-border bg-card px-3 text-sm font-semibold"
                  value={foreignCurrency}
                  onChange={(e) => {
                    setForeignCurrency(e.target.value as SupportedForeignCurrency);
                    setManualOverride(false);
      setReason(""); setAmountTomanRaw("");
                  }}
                >
                  <option value="USD">USD — دلار آمریکا</option>
                  <option value="EUR">EUR — یورو</option>
                </select>
              </div>

              <div className="grid gap-1.5">
                <label htmlFor="adm-inv-fx-amount" className="text-xs font-bold text-muted">
                  {fa ? "مبلغ ارزی" : "Foreign amount"}
                </label>
                <Input
                  id="adm-inv-fx-amount"
                  dir="ltr"
                  inputMode="decimal"
                  aria-invalid={!Number.isFinite(parsedForeign)} value={foreignAmountRaw}
                  onChange={(e) => {
                    setForeignAmountRaw(e.target.value);
                    setManualOverride(false);
      setReason(""); setAmountTomanRaw("");
                  }}
                  placeholder="25"
                />
              </div>

              <div className="grid gap-1 text-xs justify-center">
                {!Number.isFinite(parsedForeign) && <span role="alert">{fa ? "مبلغ معتبر با حداکثر دو رقم اعشار وارد کنید." : "Enter a valid amount with up to two decimals."}</span>}
                {fxQuote ? (
                  <>
                    <span className="text-muted">
                      {fa ? "نرخ:" : "Rate:"} {formatPrice(fxQuote.rateIrr, "IRR", locale)}
                    </span>
                    <span className="text-muted">
                      {fa ? "کارمزد:" : "Fee:"} <bdi dir="ltr">{fxQuote.feeForeign} {fxQuote.currency}</bdi> (
                      {formatPrice(fxQuote.feeIrr, "IRR", locale)})
                    </span>
                    <strong className="text-sm text-primary">
                      {fa ? "پیشنهاد سیستمی:" : "Calculated:"}{" "}
                      {formatPrice(fxQuote.totalIrr, "IRR", locale)}
                    </strong>
                  </>
                ) : (
                  <span className="text-warning">
                    {fa
                      ? "نرخ لحظه‌ای برای این ارز در دسترس نیست؛ مبلغ تومان را دستی وارد کنید."
                      : "Live rate unavailable; enter Toman manually."}
                  </span>
                )}
              </div>
            </div>
          )}

          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            <div className="grid gap-1.5">
              <label htmlFor="adm-inv-title" className="text-xs font-bold text-muted">
                {fa ? "عنوان فاکتور *" : "Invoice title *"}
              </label>
              <Input
                id="adm-inv-title"
                required
                minLength={3}
                maxLength={160}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={fa ? "مثلاً: پرداخت فاکتور Hetzner - 25 یورو" : "e.g. Hetzner payment"}
              />
            </div>

            <div className="grid gap-1.5">
              <label htmlFor="adm-inv-toman" className="text-xs font-bold text-muted">
                {fa ? "مبلغ نهایی (تومان) *" : "Payable amount (Toman) *"}
              </label>
              <Input
                id="adm-inv-toman"
                dir="ltr"
                required
                inputMode="numeric"
                value={effectiveToman}
                onChange={(e) => {
                  setManualOverride(true);
                  setAmountTomanRaw(e.target.value);
                }}
                placeholder="2500000"
              />
            </div>

            <div className="grid gap-1.5">
              <label htmlFor="adm-inv-url" className="text-xs font-bold text-muted">
                {fa ? "لینک وبسایت مقصد (اختیاری)" : "Target site URL (optional)"}
              </label>
              <Input
                id="adm-inv-url"
                dir="ltr"
                type="url"
                value={targetSiteUrl}
                onChange={(e) => setTargetSiteUrl(e.target.value)}
                placeholder="https://example.com"
              />
            </div>

            <div className="grid gap-1.5">
              <label htmlFor="adm-inv-name" className="text-xs font-bold text-muted">
                {fa ? "نام مشتری (اختیاری)" : "Customer name (optional)"}
              </label>
              <Input
                id="adm-inv-name"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
              />
            </div>

            <div className="grid gap-1.5">
              <label htmlFor="adm-inv-contact" className="text-xs font-bold text-muted">
                {fa ? "ایمیل / موبایل / تلگرام مشتری" : "Customer contact (optional)"}
              </label>
              <Input
                id="adm-inv-contact"
                dir="ltr"
                value={customerContact}
                onChange={(e) => setCustomerContact(e.target.value)}
              />
            </div>

            <div className="grid gap-1.5">
              <label htmlFor="adm-inv-exp" className="text-xs font-bold text-muted">
                {fa ? "مهلت پرداخت (ساعت)" : "Expires in (hours)"}
              </label>
              <Input
                id="adm-inv-exp"
                dir="ltr"
                inputMode="numeric"
                value={expiresInHours}
                onChange={(e) => setExpiresInHours(e.target.value)}
              />
            </div>
          </div>

          <div className="grid gap-1.5">
            <label htmlFor="adm-inv-desc" className="text-xs font-bold text-muted">
              {fa ? "توضیحات فاکتور برای مشتری" : "Description / notes"}
            </label>
            <Input
              id="adm-inv-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={fa ? "جزئیات پلن یا یادداشت پرداخت..." : "Plan details or instructions..."}
            />
          </div>

          {overriding && <label className="grid gap-1">{fa ? "دلیل تغییر دستی مبلغ (حداقل ۵ نویسه)" : "Reason for manual amount (5+ characters)"}
            <Input required minLength={5} maxLength={200} value={reason} onChange={e=>setReason(e.target.value)}/>
          </label>}
          {createError && (
            <p role="alert" className="text-sm font-medium text-danger">
              {createError}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={creating || (mode === "fx" && !Number.isFinite(parsedForeign)) || (overriding && reason.trim().length<5)}>
              {creating
                ? fa
                  ? "در حال صدور…"
                  : "Creating…"
                : fa
                  ? "صدور فاکتور و ساخت لینک پرداخت"
                  : "Issue invoice link"}
            </Button>
          </div>
        </form>

        {createdInvoice && (
          <div className="rounded-xl border border-success/35 bg-success/10 p-4 grid gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-sm">
                {fa ? `فاکتور ${createdInvoice.code} صادر شد` : `Invoice ${createdInvoice.code} issued`}
              </strong>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void copyLink(createdInvoice)}
              >
                {copiedId === createdInvoice.id
                  ? fa
                    ? "کپی شد ✓"
                    : "Copied ✓"
                  : fa
                    ? "کپی لینک پرداخت"
                    : "Copy payment link"}
              </Button>
            </div>
            <code dir="ltr" className="text-xs break-all text-muted">
              {invoicePayUrl(locale, createdInvoice)}
            </code>
          </div>
        )}
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className={styles.filterTabs} role="group" aria-label={fa ? "فیلتر وضعیت" : "Filter status"}>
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
              {tab.count ? <span>{tab.count.toLocaleString(fa ? "fa-IR" : "en-US")}</span> : null}
            </button>
          ))}
        </div>

        <Input
          className="max-w-xs"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder={fa ? "جستجو با کد، عنوان یا مشتری…" : "Search code, title, customer…"}
        />
      </div>

      {loading ? (
        <div className={styles.panel} role="status">
          <Spinner className="size-5" />
        </div>
      ) : error ? (
        <QueryError message={dict.common.somethingWrong} onRetry={refetch} />
      ) : !data || data.items.length === 0 ? (
        <div className={styles.panel}>
          <p className={styles.empty}>
            {fa ? "فاکتوری با این فیلتر پیدا نشد." : "No custom invoices match this filter."}
          </p>
        </div>
      ) : (
        <div className="grid gap-3">
          {data.items.map((inv) => (
            <InvoiceAdminRow
              key={inv.id}
              invoice={inv}
              locale={locale}
              token={token ?? undefined}
              copied={copiedId === inv.id}
              onCopy={() => void copyLink(inv)}
              onUpdated={refetch}
            />
          ))}
          <PaginationControls
            pagination={data.pagination}
            onPage={setPage}
            labels={dict.common}
          />
        </div>
      )}
    </div>
  );
}

function InvoiceAdminRow({
  invoice: inv,
  locale,
  token,
  copied,
  onCopy,
  onUpdated,
}: {
  invoice: CustomInvoiceDetail;
  locale: Locale;
  token: string | undefined;
  copied: boolean;
  onCopy: () => void;
  onUpdated: () => void;
}) {
  const fa = locale === "fa";
  const [note, setNote] = useState("");
  const [fulfillmentNote, setFulfillmentNote] = useState(inv.fulfillmentNote ?? "");
  const [busy, setBusy] = useState(false);
  const [rowError, setRowError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ receiptId: string; url: string; isPdf: boolean } | null>(
    null,
  );
  const previewUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    };
  }, []);

  async function toggleReceiptImage(receiptId: string, mimeType: string) {
    if (preview && preview.receiptId === receiptId) {
      URL.revokeObjectURL(preview.url);
      previewUrlRef.current = null;
      setPreview(null);
      return;
    }
    try {
      const blob = await api.blob(
        `/admin/invoices/${inv.id}/receipts/${receiptId}/image`,
        token,
      );
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      const url = URL.createObjectURL(blob);
      previewUrlRef.current = url;
      setPreview({ receiptId, url, isPdf: mimeType === "application/pdf" });
    } catch (err) {
      setRowError(
        apiErrorMessage(
          err,
          locale,
          fa ? "بارگذاری تصویر رسید ناموفق بود." : "Unable to load receipt image.",
        ),
      );
    }
  }

  async function act(path: string, body?: unknown) {
    if (busy) return;
    setBusy(true);
    setRowError(null);
    try {
      await api.post(path, body ?? {}, token);
      onUpdated();
    } catch (err) {
      setRowError(
        apiErrorMessage(
          err,
          locale,
          fa ? "انجام عملیات ناموفق بود." : "Action failed.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="grid gap-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span dir="ltr" className="font-mono text-xs font-bold text-primary">
              {inv.code}
            </span>
            <Badge tone={badgeTone(inv.status)}>{statusLabel(inv.status, fa)}</Badge>
            {inv.foreignAmount != null && inv.foreignCurrency && (
              <Badge tone="default">
                <span dir="ltr">
                  {inv.foreignAmount} {inv.foreignCurrency}
                  {inv.feeForeign != null ? ` (+${inv.feeForeign})` : ""}
                </span>
              </Badge>
            )}
          </div>
          <h3 className="font-bold">{inv.title}</h3>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
            <span>{formatDate(inv.createdAt, locale)}</span>
            {inv.customerName && <span>{inv.customerName}</span>}
            {inv.customerContact && <span dir="ltr">{inv.customerContact}</span>}
            {inv.paymentProvider && <span>{inv.paymentProvider}</span>}
            {inv.paymentRefId && <span dir="ltr">Ref: {inv.paymentRefId}</span>}
          </div>
          {inv.targetSiteUrl && (
            <a
              href={inv.targetSiteUrl}
              target="_blank"
              rel="noopener noreferrer"
              dir="ltr"
              className="text-xs text-primary underline break-all"
            >
              {inv.targetSiteUrl}
            </a>
          )}
        </div>

        <div className="flex flex-col items-end gap-2">
          <strong className="text-base font-extrabold text-primary">
            {formatPrice(inv.amountIrr, "IRR", locale)}
          </strong>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={onCopy}>
              {copied ? (fa ? "کپی شد ✓" : "Copied ✓") : fa ? "کپی لینک" : "Copy link"}
            </Button>
            {inv.status === "PENDING" && (
              <Button
                type="button"
                size="sm"
                variant="danger"
                disabled={busy}
                onClick={() => void act(`/admin/invoices/${inv.id}/cancel`)}
              >
                {fa ? "لغو" : "Cancel"}
              </Button>
            )}
          </div>
        </div>
      </div>

      {inv.receipts.length > 0 && (
        <div className="grid gap-2 border-t border-border pt-3">
          {inv.receipts.map((r) => (
            <div key={r.id} className="grid gap-2 rounded-xl bg-surface p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    tone={
                      r.status === "APPROVED"
                        ? "success"
                        : r.status === "REJECTED"
                          ? "danger"
                          : "muted"
                    }
                  >
                    {r.status}
                  </Badge>
                  <span>{formatDate(r.createdAt, locale)}</span>
                  {r.reference && <span dir="ltr">Ref: {r.reference}</span>}
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void toggleReceiptImage(r.id, r.mimeType)}
                >
                  {preview?.receiptId === r.id
                    ? fa
                      ? "بستن رسید"
                      : "Hide receipt"
                    : fa
                      ? "مشاهده رسید"
                      : "View receipt"}
                </Button>
              </div>

              {preview?.receiptId === r.id && (
                <div>
                  {preview.isPdf ? (
                    <a
                      href={preview.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-primary underline"
                    >
                      {fa ? "باز کردن PDF رسید" : "Open receipt PDF"}
                    </a>
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={preview.url}
                      alt={fa ? "تصویر رسید فاکتور" : "Invoice receipt"}
                      className="max-h-72 rounded-lg border border-border object-contain"
                    />
                  )}
                </div>
              )}

              {r.status === "PENDING" && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Input
                    className="max-w-xs h-9 text-xs"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={fa ? "یادداشت بررسی (اختیاری)" : "Review note (optional)"}
                  />
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      void act(`/admin/invoices/${inv.id}/receipts/${r.id}/approve`, {
                        note: note.trim() || null,
                      })
                    }
                  >
                    {fa ? "تایید رسید" : "Approve"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="danger"
                    disabled={busy}
                    onClick={() =>
                      void act(`/admin/invoices/${inv.id}/receipts/${r.id}/reject`, {
                        note: note.trim() || null,
                      })
                    }
                  >
                    {fa ? "رد رسید" : "Reject"}
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {inv.status === "PAID" && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <Input
            className="flex-1 min-w-56"
            value={fulfillmentNote}
            onChange={(e) => setFulfillmentNote(e.target.value)}
            placeholder={
              fa
                ? "شماره تراکنش یا توضیح تکمیل پرداخت ارزی برای مشتری..."
                : "FX transaction reference or confirmation note..."
            }
          />
          <Button
            type="button"
            disabled={busy}
            onClick={() =>
              void act(`/admin/invoices/${inv.id}/complete`, {
                fulfillmentNote: fulfillmentNote.trim() || null,
              })
            }
          >
            {fa ? "تکمیل پرداخت ارزی ✓" : "Mark FX completed ✓"}
          </Button>
        </div>
      )}

      {inv.status === "COMPLETED" && inv.fulfillmentNote && (
        <p className="border-t border-border pt-2 text-xs text-muted">
          {fa ? "یادداشت تکمیل:" : "Fulfillment:"} {inv.fulfillmentNote}
        </p>
      )}

      {rowError && (
        <p role="alert" className="text-xs font-medium text-danger">
          {rowError}
        </p>
      )}
    </Card>
  );
}
