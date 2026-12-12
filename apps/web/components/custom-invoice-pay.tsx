"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/use-api";
import { api } from "@/lib/api";
import { apiErrorMessage } from "@/lib/api-error-message";
import { receiptFileError } from "@/lib/receipt-file";
import { formatDate, formatPrice } from "@/lib/format";
import { Container } from "@/components/ui/container";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { QueryError } from "@/components/query-error";
import type { Locale } from "@/lib/i18n";
import type { CardInfo, CustomInvoiceDetail, PaymentConfig, PaymentMethod } from "@/lib/types";
import styles from "./custom-invoice.module.css";

function statusMeta(status: CustomInvoiceDetail["status"], fa: boolean) {
  switch (status) {
    case "PENDING":
      return { label: fa ? "در انتظار پرداخت" : "Awaiting payment", tone: "primary" as const };
    case "PENDING_REVIEW":
      return { label: fa ? "در انتظار بررسی رسید" : "Receipt under review", tone: "muted" as const };
    case "PAID":
      return { label: fa ? "پرداخت شده — در حال انجام پرداخت ارزی" : "Paid — Processing FX", tone: "success" as const };
    case "COMPLETED":
      return { label: fa ? "تکمیل شده" : "Completed", tone: "success" as const };
    case "CANCELLED":
      return { label: fa ? "لغو شده" : "Cancelled", tone: "danger" as const };
    case "EXPIRED":
      return { label: fa ? "منقضی شده" : "Expired", tone: "danger" as const };
  }
}

function groupedCard(number: string) {
  return number.replace(/(\d{4})(?=\d)/g, "$1 ");
}

export function CustomInvoicePay({
  locale,
  code,
}: {
  locale: Locale;
  code: string;
}) {
  const fa = locale === "fa";
  const searchParams = useSearchParams();
  const invoiceToken = searchParams.get("t")?.trim() || "";
  const { token: authToken } = useAuth();

  const endpoint = `/invoices/${encodeURIComponent(code)}${
    invoiceToken ? `?t=${encodeURIComponent(invoiceToken)}` : ""
  }`;
  const { data, loading, error, refetch } = useApi<{
    invoice: CustomInvoiceDetail;
    paymentConfig: PaymentConfig;
  }>(endpoint, authToken ?? undefined);

  const [selectedMethod, setSelectedMethod] = useState<PaymentMethod | null>(null);
  const [cellNumber, setCellNumber] = useState("");
  const [cardInfo, setCardInfo] = useState<CardInfo | null>(null);
  const [copiedCard, setCopiedCard] = useState(false);
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const invoice = data?.invoice;
  const config = data?.paymentConfig;
  const defaultMethod: PaymentMethod | null = config
    ? config.online
      ? "online"
      : config.paystar
        ? "paystar"
        : config.digipay
          ? "digipay"
          : config.cardToCard
            ? "card_to_card"
            : null
    : null;
  const activeMethod = selectedMethod ?? defaultMethod;

  useEffect(() => {
    if (!invoice || (invoice.status !== "PENDING_REVIEW" && invoice.status !== "PAID")) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") refetch();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [invoice, refetch]);

  async function startPayment() {
    if (!activeMethod || busy) return;
    setActionError(null);
    setBusy(true);
    try {
      const res = await api.post<{
        method: PaymentMethod;
        redirectUrl?: string;
        card?: CardInfo;
      }>(
        `/invoices/${encodeURIComponent(code)}/pay`,
        {
          method: activeMethod,
          ...(invoiceToken ? { token: invoiceToken } : {}),
          ...(activeMethod === "digipay" ? { cellNumber } : {}),
        },
        authToken ?? undefined,
      );
      if (res.redirectUrl) {
        window.location.assign(res.redirectUrl);
        return;
      }
      if (res.card) {
        setCardInfo(res.card);
      }
    } catch (err) {
      setActionError(
        apiErrorMessage(
          err,
          locale,
          fa ? "شروع پرداخت ناموفق بود." : "Unable to start payment.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  async function submitReceipt(event: FormEvent) {
    event.preventDefault();
    if (!receiptFile || busy) return;
    const fileErr = receiptFileError(receiptFile);
    if (fileErr) {
      setActionError(
        fileErr === "type"
          ? fa
            ? "فایل JPG، PNG، WebP، GIF یا PDF انتخاب کن."
            : "Choose a JPG, PNG, WebP, GIF, or PDF file."
          : fileErr === "size"
            ? fa
              ? "حجم فایل نباید بیش از ۵ مگابایت باشد."
              : "File must be under 5 MB."
            : fa
              ? "فایل خالی است."
              : "File is empty.",
      );
      return;
    }
    setActionError(null);
    setBusy(true);
    try {
      const form = new FormData();
      form.append("receipt", receiptFile);
      if (reference.trim()) form.append("reference", reference.trim());
      if (invoiceToken) form.append("token", invoiceToken);
      await api.upload(
        `/invoices/${encodeURIComponent(code)}/receipt`,
        form,
        authToken ?? undefined,
      );
      setReceiptFile(null);
      setReference("");
      refetch();
    } catch (err) {
      setActionError(
        apiErrorMessage(
          err,
          locale,
          fa ? "ارسال رسید ناموفق بود." : "Unable to upload receipt.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  async function copyCardNumber(num: string) {
    try {
      await navigator.clipboard.writeText(num);
      setCopiedCard(true);
      setTimeout(() => setCopiedCard(false), 2000);
    } catch {
      // Clipboard might be restricted; user can select manually.
    }
  }

  if (loading) {
    return (
      <Container className="py-20 text-center">
        <Spinner className="size-6" />
      </Container>
    );
  }

  if (error || !invoice) {
    return (
      <Container className={styles.page}>
        <QueryError
          message={
            fa
              ? "فاکتور پیدا نشد یا لینک دسترسی معتبر نیست."
              : "Invoice not found or access link is invalid."
          }
          onRetry={refetch}
        />
      </Container>
    );
  }

  const badge = statusMeta(invoice.status, fa);
  const displayCard = cardInfo ?? config?.card ?? null;

  return (
    <Container className={styles.page}>
      <section className={styles.banner}>
        <div className={styles.bannerTop}>
          <span className={styles.codePill} dir="ltr">
            {invoice.code}
          </span>
          <Badge tone={badge.tone}>{badge.label}</Badge>
        </div>
        <h1>{invoice.title}</h1>
        <div className={styles.bannerMeta}>
          {invoice.customerName && (
            <span>
              {fa ? "مشتری:" : "Customer:"} {invoice.customerName}
            </span>
          )}
          <span>
            {fa ? "تاریخ صدور:" : "Issued:"} {formatDate(invoice.createdAt, locale)}
          </span>
          {invoice.expiresAt && invoice.status === "PENDING" && (
            <span>
              {fa ? "اعتبار تا:" : "Expires:"} {formatDate(invoice.expiresAt, locale)}
            </span>
          )}
        </div>
        <div className={styles.totalBar}>
          <span>{fa ? "مبلغ قابل پرداخت فاکتور" : "Invoice total"}</span>
          <strong>{formatPrice(invoice.amountIrr, "IRR", locale)}</strong>
        </div>
      </section>

      <div className={styles.stack}>
        <section className={styles.card}>
          <h2>{fa ? "جزئیات فاکتور" : "Invoice details"}</h2>
          <div className={styles.detailGrid}>
            {invoice.foreignAmount != null && invoice.foreignCurrency && (
              <div className={styles.detailItem}>
                <span>{fa ? "مبلغ ارزی" : "Foreign amount"}</span>
                <strong dir="ltr">
                  {invoice.foreignAmount} {invoice.foreignCurrency}
                </strong>
              </div>
            )}
            {invoice.feeForeign != null && invoice.foreignCurrency && (
              <div className={styles.detailItem}>
                <span>{fa ? "کارمزد سایت" : "Service fee"}</span>
                <strong dir="ltr">
                  {invoice.feeForeign} {invoice.foreignCurrency}
                </strong>
              </div>
            )}
            {invoice.exchangeRateIrr != null && (
              <div className={styles.detailItem}>
                <span>{fa ? "نرخ محاسبه‌شده" : "Exchange rate"}</span>
                <strong>{formatPrice(invoice.exchangeRateIrr, "IRR", locale)}</strong>
              </div>
            )}
            {invoice.targetSiteUrl && (
              <div className={styles.detailItem}>
                <span>{fa ? "وبسایت مقصد" : "Target website"}</span>
                <a
                  href={invoice.targetSiteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  dir="ltr"
                  className="text-sm font-bold text-primary underline break-all"
                >
                  {invoice.targetSiteUrl}
                </a>
              </div>
            )}
          </div>
          {invoice.description && (
            <p className="whitespace-pre-line text-sm leading-7 text-muted">
              {invoice.description}
            </p>
          )}
        </section>

        {invoice.status === "PENDING" && config && (
          <section className={styles.card}>
            <h2>{fa ? "انتخاب روش پرداخت" : "Choose payment method"}</h2>
            <div className={styles.methodsGrid}>
              {config.online && (
                <button
                  type="button"
                  className={styles.methodTile}
                  data-selected={activeMethod === "online"}
                  onClick={() => setSelectedMethod("online")}
                >
                  <strong>{fa ? "درگاه پرداخت آنلاین" : "Online bank gateway"}</strong>
                  <span>{fa ? "پرداخت فوری با کلیه کارت‌های شتاب" : "Instant payment via Shatab cards"}</span>
                </button>
              )}
              {config.paystar && (
                <button
                  type="button"
                  className={styles.methodTile}
                  data-selected={activeMethod === "paystar"}
                  onClick={() => setSelectedMethod("paystar")}
                >
                  <strong>{fa ? "درگاه پی‌استار (PayStar)" : "PayStar gateway"}</strong>
                  <span>{fa ? "پرداخت اینترنتی امن پی‌استار" : "Direct PayStar checkout"}</span>
                </button>
              )}
              {config.digipay && (
                <button
                  type="button"
                  className={styles.methodTile}
                  data-selected={activeMethod === "digipay"}
                  onClick={() => setSelectedMethod("digipay")}
                >
                  <strong>{fa ? "درگاه دیجی‌پی (DigiPay)" : "DigiPay gateway"}</strong>
                  <span>{fa ? "پرداخت از طریق درگاه دیجی‌پی" : "Pay via DigiPay"}</span>
                </button>
              )}
              {config.cardToCard && (
                <button
                  type="button"
                  className={styles.methodTile}
                  data-selected={activeMethod === "card_to_card"}
                  onClick={() => setSelectedMethod("card_to_card")}
                >
                  <strong>{fa ? "کارت‌به‌کارت و ثبت رسید" : "Card-to-card transfer"}</strong>
                  <span>{fa ? "انتقال وجه و آپلود تصویر فیش" : "Manual transfer + receipt upload"}</span>
                </button>
              )}
            </div>

            {activeMethod === "digipay" && (
              <div className="grid gap-2">
                <label htmlFor="digipay-phone" className="text-xs font-bold text-muted">
                  {fa ? "شماره موبایل (۰۹xxxxxxxxx)" : "Mobile number (09xxxxxxxxx)"}
                </label>
                <Input
                  id="digipay-phone"
                  dir="ltr"
                  placeholder="09123456789"
                  value={cellNumber}
                  onChange={(e) => setCellNumber(e.target.value)}
                />
              </div>
            )}

            {activeMethod === "card_to_card" && displayCard && (
              <div className={styles.cardBox}>
                <div className={styles.cardNumberRow}>
                  <div>
                    <p className="text-xs text-muted">
                      {displayCard.bank} — {displayCard.holder}
                    </p>
                    <p className={styles.cardNumber} dir="ltr">
                      {groupedCard(displayCard.number)}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void copyCardNumber(displayCard.number)}
                  >
                    {copiedCard ? (fa ? "کپی شد ✓" : "Copied ✓") : fa ? "کپی شماره کارت" : "Copy card"}
                  </Button>
                </div>

                <form className="grid gap-3 pt-2 border-t border-border" onSubmit={submitReceipt}>
                  <div className="grid gap-1.5">
                    <label htmlFor="inv-receipt-file" className="text-xs font-bold text-muted">
                      {fa ? "تصویر رسید انتقال (JPG / PNG / WebP / PDF)" : "Receipt image or PDF"}
                    </label>
                    <input
                      id="inv-receipt-file"
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif,application/pdf"
                      required
                      onChange={(e) => setReceiptFile(e.target.files?.[0] ?? null)}
                      className="text-sm"
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <label htmlFor="inv-receipt-ref" className="text-xs font-bold text-muted">
                      {fa ? "شماره پیگیری / مرجع بانکی (اختیاری)" : "Reference / tracking code (optional)"}
                    </label>
                    <Input
                      id="inv-receipt-ref"
                      dir="ltr"
                      maxLength={100}
                      value={reference}
                      onChange={(e) => setReference(e.target.value)}
                      placeholder="1234567890"
                    />
                  </div>
                  <Button type="submit" disabled={busy || !receiptFile}>
                    {busy
                      ? fa
                        ? "در حال ارسال رسید…"
                        : "Uploading…"
                      : fa
                        ? "ثبت رسید کارت‌به‌کارت"
                        : "Submit transfer receipt"}
                  </Button>
                </form>
              </div>
            )}

            {actionError && (
              <p role="alert" className="text-sm font-medium text-danger">
                {actionError}
              </p>
            )}

            {activeMethod && activeMethod !== "card_to_card" && (
              <Button type="button" size="lg" disabled={busy} onClick={() => void startPayment()}>
                {busy
                  ? fa
                    ? "در حال انتقال به درگاه…"
                    : "Redirecting…"
                  : fa
                    ? `پرداخت ${formatPrice(invoice.amountIrr, "IRR", locale)}`
                    : `Pay ${formatPrice(invoice.amountIrr, "IRR", locale)}`}
              </Button>
            )}
          </section>
        )}

        {invoice.status === "PENDING_REVIEW" && (
          <section className={styles.statusPanel} data-tone="warning" role="status">
            <h2 className="font-bold">
              {fa ? "رسید شما دریافت شد و در صف بررسی است" : "Receipt received — awaiting review"}
            </h2>
            <p className="text-sm text-muted">
              {fa
                ? "به‌محض تایید رسید توسط مدیریت، پرداخت ارزی شما انجام خواهد شد."
                : "Once approved by an administrator, your FX payment will be processed."}
            </p>
            <div>
              <Button type="button" variant="outline" size="sm" onClick={refetch}>
                {fa ? "بررسی وضعیت" : "Refresh status"}
              </Button>
            </div>
          </section>
        )}

        {invoice.status === "PAID" && (
          <section className={styles.statusPanel} data-tone="success" role="status">
            <h2 className="font-bold">
              {fa
                ? "پرداخت ریالی با موفقیت تایید شد"
                : "Payment confirmed"}
            </h2>
            <p className="text-sm text-muted">
              {fa
                ? "سفارش شما در صف انجام پرداخت ارزی قرار گرفته است و به محض تکمیل، نتیجه در همین صفحه ثبت می‌شود."
                : "Your order is queued for FX fulfillment. Confirmation details will appear here once completed."}
            </p>
            {invoice.paymentRefId && (
              <p className="text-xs font-mono" dir="ltr">
                Ref: {invoice.paymentRefId}
              </p>
            )}
          </section>
        )}

        {invoice.status === "COMPLETED" && (
          <section className={styles.statusPanel} data-tone="success" role="status">
            <h2 className="font-bold">
              {fa ? "پرداخت ارزی با موفقیت انجام شد ✓" : "Foreign currency payment completed ✓"}
            </h2>
            {invoice.fulfillmentNote && (
              <p className="whitespace-pre-line text-sm leading-7">
                {invoice.fulfillmentNote}
              </p>
            )}
            {invoice.paymentRefId && (
              <p className="text-xs font-mono text-muted" dir="ltr">
                Payment Ref: {invoice.paymentRefId}
              </p>
            )}
          </section>
        )}

        {(invoice.status === "CANCELLED" || invoice.status === "EXPIRED") && (
          <section className={styles.statusPanel} data-tone="danger" role="status">
            <h2 className="font-bold">
              {invoice.status === "CANCELLED"
                ? fa
                  ? "این فاکتور لغو شده است"
                  : "This invoice was cancelled"
                : fa
                  ? "مهلت پرداخت این فاکتور به پایان رسیده است"
                  : "This invoice has expired"}
            </h2>
          </section>
        )}
      </div>
    </Container>
  );
}
