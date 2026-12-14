"use client";

import { useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/use-api";
import { api } from "@/lib/api";
import { apiErrorMessage } from "@/lib/api-error-message";
import { latinDigits } from "@/lib/navigation";
import { receiptFileError } from "@/lib/receipt-file";
import { formatDate, formatPrice } from "@/lib/format";
import { AccountFrame } from "@/components/account-frame";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { QueryError } from "@/components/query-error";
import type { Locale } from "@/lib/i18n";
import type { CardInfo, PaymentMethod, ResellerDashboardData } from "@/lib/types";

const TOPUP_PRESETS = [2_000_000, 5_000_000, 8_000_000];

type Topup = ResellerDashboardData["topups"][number];

function topupStatus(status: Topup["status"], fa: boolean) {
  switch (status) {
    case "PENDING":
      return { label: fa ? "در انتظار پرداخت" : "Awaiting payment", tone: "muted" as const };
    case "PENDING_REVIEW":
      return { label: fa ? "در انتظار بررسی رسید" : "Receipt under review", tone: "muted" as const };
    case "PAID":
      return { label: fa ? "شارژ شد" : "Credited", tone: "success" as const };
    case "REJECTED":
      return { label: fa ? "رسید رد شد" : "Receipt rejected", tone: "danger" as const };
    case "CANCELLED":
      return { label: fa ? "لغو شد" : "Cancelled", tone: "danger" as const };
  }
}

// The API accepts a receipt for a card transfer that is still open or was rejected.
function acceptsReceipt(topup: Topup) {
  return (
    topup.paymentProvider === "CARD_TO_CARD" &&
    (topup.status === "PENDING" || topup.status === "REJECTED")
  );
}

export function ResellerDashboard({ locale }: { locale: Locale }) {
  const fa = locale === "fa";
  const searchParams = useSearchParams();
  const justToppedUp = searchParams.get("topup") === "paid";
  const { token } = useAuth();
  const { data, loading, error, refetch } = useApi<ResellerDashboardData>(
    token ? "/reseller/me" : null,
    token ?? undefined,
  );

  const [amountRaw, setAmountRaw] = useState("2000000");
  const [chosenMethod, setChosenMethod] = useState<Exclude<PaymentMethod, "wallet"> | null>(null);
  const [cellNumber, setCellNumber] = useState("");
  const [pendingCardTopup, setPendingCardTopup] = useState<{
    topupId: string;
    card: CardInfo;
  } | null>(null);
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [receiptSuccess, setReceiptSuccess] = useState<string | null>(null);

  const cfg = data?.paymentConfig;
  const defaultMethod: Exclude<PaymentMethod, "wallet"> | null = cfg
    ? cfg.online
      ? "online"
      : cfg.paystar
        ? "paystar"
        : cfg.digipay
          ? "digipay"
          : cfg.cardToCard
            ? "card_to_card"
            : null
    : null;
  const activeMethod = chosenMethod ?? defaultMethod;

  async function startTopup(event: FormEvent) {
    event.preventDefault();
    if (!token || !activeMethod || busy) return;
    setActionError(null);
    setReceiptSuccess(null);

    const amountToman = Math.round(Number(latinDigits(amountRaw).replace(/[^\d]/g, "")));
    if (!Number.isSafeInteger(amountToman) || amountToman <= 0) {
      setActionError(fa ? "مبلغ شارژ معتبر وارد کنید." : "Enter a valid amount.");
      return;
    }

    setBusy(true);
    try {
      const res = await api.post<{
        topupId: string;
        method: PaymentMethod;
        redirectUrl?: string;
        card?: CardInfo;
      }>(
        "/reseller/topup",
        {
          amountToman,
          method: activeMethod,
          ...(activeMethod === "digipay" ? { cellNumber } : {}),
        },
        token,
      );
      if (res.redirectUrl) {
        window.location.assign(res.redirectUrl);
        return;
      }
      if (res.card) {
        setPendingCardTopup({ topupId: res.topupId, card: res.card });
      }
    } catch (err) {
      setActionError(
        apiErrorMessage(err, locale, fa ? "ایجاد درخواست شارژ ناموفق بود." : "Top-up failed."),
      );
    } finally {
      setBusy(false);
    }
  }

  async function submitReceipt(event: FormEvent) {
    event.preventDefault();
    if (!token || !pendingCardTopup || !receiptFile || busy) return;
    const fileErr = receiptFileError(receiptFile);
    if (fileErr) {
      setActionError(
        fileErr === "type"
          ? fa
            ? "فایل JPG، PNG، WebP، GIF یا PDF انتخاب کن."
            : "Invalid file type."
          : fa
            ? "حجم فایل نامعتبر است (حداکثر ۵ مگابایت)."
            : "Invalid file size.",
      );
      return;
    }
    setActionError(null);
    setBusy(true);
    try {
      const form = new FormData();
      form.append("receipt", receiptFile);
      if (reference.trim()) form.append("reference", reference.trim());
      await api.upload(`/reseller/topup/${pendingCardTopup.topupId}/receipt`, form, token);
      setReceiptFile(null);
      setReference("");
      setPendingCardTopup(null);
      setReceiptSuccess(
        fa
          ? "رسید کارت‌به‌کارت ثبت شد و پس از تایید مدیریت، کیف پول شارژ می‌شود."
          : "Receipt submitted for review.",
      );
      refetch();
    } catch (err) {
      setActionError(
        apiErrorMessage(err, locale, fa ? "ارسال رسید ناموفق بود." : "Upload failed."),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <AccountFrame
      locale={locale}
      section="reseller"
      title={fa ? "کیف پول و پنل همکاری در فروش" : "Wallet & Reseller Partnership"}
      detail={
        fa
          ? "کیف پول خود را شارژ کنید تا تخفیف تا ۱۵٪ روی قیمت اصلی تمام محصولات فعال شود و آنی تسویه کنید."
          : "Charge your wallet to unlock up to 15% base-price discounts and instant wallet checkout."
      }
    >
      {justToppedUp && (
        <div
          role="status"
          className="mb-4 rounded-xl border border-success/35 bg-success/10 p-3.5 text-sm font-semibold"
        >
          {fa
            ? "شارژ کیف پول با موفقیت تایید و به موجودی شما اضافه شد ✓"
            : "Wallet top-up confirmed and credited ✓"}
        </div>
      )}

      {loading ? (
        <div className="py-12 text-center">
          <Spinner className="size-6" />
        </div>
      ) : error || !data ? (
        <QueryError
          message={fa ? "دریافت اطلاعات کیف پول ناموفق بود." : "Unable to load wallet details."}
          onRetry={refetch}
        />
      ) : (
        <div className="grid gap-5">
          <div className="grid gap-4 md:grid-cols-3">
            <Card className="p-4 grid gap-1.5">
              <span className="text-xs text-muted">{fa ? "موجودی فعلی کیف پول" : "Wallet balance"}</span>
              <strong className="text-2xl font-black text-primary">
                {formatPrice(data.walletBalanceIrr, "IRR", locale)}
              </strong>
              <span className="text-xs text-muted">
                {fa ? "قابل استفاده برای پرداخت آنی سبد خرید" : "Usable for instant cart checkout"}
              </span>
            </Card>

            <Card className="p-4 grid gap-1.5">
              <span className="text-xs text-muted">{fa ? "تخفیف فعال نمایندگی" : "Active discount"}</span>
              <strong className="text-2xl font-black text-foreground">
                {data.reseller.discountPercent > 0
                  ? fa
                    ? `${data.reseller.discountPercent.toLocaleString("fa-IR")}٪`
                    : `${data.reseller.discountPercent}%`
                  : fa
                    ? "۰٪ (غیرفعال)"
                    : "0%"}
              </strong>
              <span className="text-xs text-muted">
                {data.reseller.tier
                  ? fa
                    ? `سطح فعلی: ${data.reseller.tier.nameFa}`
                    : `Current tier: ${data.reseller.tier.nameEn}`
                  : fa
                    ? "با اولین شارژ به حد نصاب برسید"
                    : "Top up to unlock your first tier"}
              </span>
            </Card>

            <Card className="p-4 grid gap-1.5">
              <span className="text-xs text-muted">
                {fa ? "مجموع شارژهای تاییدشده" : "Cumulative top-ups"}
              </span>
              <strong className="text-2xl font-black text-foreground">
                {formatPrice(data.reseller.totalTopupToman * 10, "IRR", locale)}
              </strong>
              <span className="text-xs text-muted">
                {data.reseller.nextTier
                  ? fa
                    ? `${formatPrice(data.reseller.remainingToNextTierToman * 10, "IRR", locale)} تا سطح ${data.reseller.nextTier.nameFa} (${data.reseller.nextTier.discountPercent.toLocaleString("fa-IR")}٪)`
                    : `${formatPrice(data.reseller.remainingToNextTierToman * 10, "IRR", locale)} to ${data.reseller.nextTier.nameEn}`
                  : fa
                    ? `بالاترین سطح تخفیف (${data.reseller.discountPercent.toLocaleString("fa-IR")}٪) فعال است ✓`
                    : `Maximum tier (${data.reseller.discountPercent}%) unlocked ✓`}
              </span>
            </Card>
          </div>

          <Card className="p-5 grid gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-extrabold">
                {fa ? "شارژ کیف پول نمایندگی" : "Top up wallet"}
              </h2>
              <span className="text-xs text-muted">
                {fa
                  ? `حداقل مبلغ شارژ: ${formatPrice(data.program.minTopupToman * 10, "IRR", locale)}`
                  : `Minimum: ${formatPrice(data.program.minTopupToman * 10, "IRR", locale)}`}
              </span>
            </div>

            <form onSubmit={startTopup} className="grid gap-4">
              <div className="grid gap-2">
                <label htmlFor="reseller-topup-amount" className="text-xs font-bold text-muted">
                  {fa ? "مبلغ شارژ (تومان)" : "Amount (Toman)"}
                </label>
                <Input
                  id="reseller-topup-amount"
                  dir="ltr"
                  inputMode="numeric"
                  value={amountRaw}
                  onChange={(e) => setAmountRaw(e.target.value)}
                />
                <div className="flex flex-wrap gap-2">
                  {TOPUP_PRESETS.map((preset) => (
                    <Button
                      key={preset}
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setAmountRaw(String(preset))}
                    >
                      {formatPrice(preset * 10, "IRR", locale)}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="grid gap-2">
                <span className="text-xs font-bold text-muted">
                  {fa ? "روش پرداخت" : "Payment method"}
                </span>
                <div className="flex flex-wrap gap-2">
                  {cfg?.online && (
                    <Button
                      type="button"
                      size="sm"
                      variant={activeMethod === "online" ? "primary" : "outline"}
                      onClick={() => setChosenMethod("online")}
                    >
                      {fa ? "درگاه آنلاین" : "Online gateway"}
                    </Button>
                  )}
                  {cfg?.paystar && (
                    <Button
                      type="button"
                      size="sm"
                      variant={activeMethod === "paystar" ? "primary" : "outline"}
                      onClick={() => setChosenMethod("paystar")}
                    >
                      {fa ? "پی‌استار" : "PayStar"}
                    </Button>
                  )}
                  {cfg?.digipay && (
                    <Button
                      type="button"
                      size="sm"
                      variant={activeMethod === "digipay" ? "primary" : "outline"}
                      onClick={() => setChosenMethod("digipay")}
                    >
                      {fa ? "دیجی‌پی" : "DigiPay"}
                    </Button>
                  )}
                  {cfg?.cardToCard && (
                    <Button
                      type="button"
                      size="sm"
                      variant={activeMethod === "card_to_card" ? "primary" : "outline"}
                      onClick={() => setChosenMethod("card_to_card")}
                    >
                      {fa ? "کارت‌به‌کارت" : "Card-to-card"}
                    </Button>
                  )}
                </div>
              </div>

              {activeMethod === "digipay" && (
                <div className="grid gap-1.5">
                  <label htmlFor="reseller-digipay-cell" className="text-xs font-bold text-muted">
                    {fa ? "شماره موبایل (۰۹xxxxxxxxx)" : "Mobile number (09xxxxxxxxx)"}
                  </label>
                  <Input
                    id="reseller-digipay-cell"
                    dir="ltr"
                    value={cellNumber}
                    onChange={(e) => setCellNumber(e.target.value)}
                    placeholder="09123456789"
                  />
                </div>
              )}

              <Button type="submit" disabled={busy || !activeMethod}>
                {busy
                  ? fa
                    ? "در حال انتقال…"
                    : "Processing…"
                  : fa
                    ? "ادامه و پرداخت شارژ کیف پول"
                    : "Proceed to top-up"}
              </Button>
            </form>

            {pendingCardTopup && (
              <div className="rounded-xl border border-border bg-surface p-4 grid gap-3">
                <p className="text-sm font-bold">
                  {pendingCardTopup.card.bank} — {pendingCardTopup.card.holder}
                </p>
                <p dir="ltr" className="font-mono text-base font-extrabold">
                  {pendingCardTopup.card.number.replace(/(\d{4})(?=\d)/g, "$1 ")}
                </p>
                <form onSubmit={submitReceipt} className="grid gap-3 pt-2 border-t border-border">
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif,application/pdf"
                    required
                    onChange={(e) => setReceiptFile(e.target.files?.[0] ?? null)}
                    className="text-sm"
                  />
                  <Input
                    dir="ltr"
                    maxLength={100}
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    placeholder={fa ? "شماره پیگیری بانکی (اختیاری)" : "Reference (optional)"}
                  />
                  <Button type="submit" disabled={busy || !receiptFile}>
                    {fa ? "ثبت رسید شارژ" : "Upload receipt"}
                  </Button>
                </form>
              </div>
            )}

            {receiptSuccess && (
              <p role="status" className="text-sm font-semibold text-success">
                {receiptSuccess}
              </p>
            )}
            {actionError && (
              <p role="alert" className="text-sm font-semibold text-danger">
                {actionError}
              </p>
            )}
          </Card>

          {data.topups.length > 0 && (
            <Card className="p-5 grid gap-3">
              <h2 className="text-base font-extrabold">
                {fa ? "درخواست‌های شارژ" : "Top-up requests"}
              </h2>
              <div className="grid gap-2">
                {data.topups.map((topup) => {
                  const meta = topupStatus(topup.status, fa);
                  const card = acceptsReceipt(topup) ? cfg?.card : null;
                  return (
                    <div
                      key={topup.id}
                      className="grid gap-1.5 rounded-xl border border-border bg-surface px-3.5 py-2.5 text-sm"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="grid gap-0.5">
                          <span className="font-semibold">
                            {formatPrice(topup.amountIrr, "IRR", locale)}
                          </span>
                          <span className="text-xs text-muted">
                            {formatDate(topup.createdAt, locale)}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge tone={meta.tone}>{meta.label}</Badge>
                          {card && pendingCardTopup?.topupId !== topup.id && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setActionError(null);
                                setReceiptSuccess(null);
                                setPendingCardTopup({ topupId: topup.id, card });
                              }}
                            >
                              {topup.status === "REJECTED"
                                ? fa
                                  ? "ارسال رسید جدید"
                                  : "Send a new receipt"
                                : fa
                                  ? "ارسال رسید"
                                  : "Send receipt"}
                            </Button>
                          )}
                        </div>
                      </div>
                      {topup.status === "REJECTED" && topup.reviewerNote && (
                        <p className="text-xs text-danger">
                          {fa ? "دلیل رد: " : "Reason: "}
                          <bdi>{topup.reviewerNote}</bdi>
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </Card>
          )}

          <Card className="p-5 grid gap-3">
            <h2 className="text-base font-extrabold">
              {fa ? "تراکنش‌های اخیر کیف پول" : "Recent wallet transactions"}
            </h2>
            {data.transactions.length === 0 ? (
              <p className="text-sm text-muted">
                {fa ? "هنوز تراکنشی ثبت نشده است." : "No transactions yet."}
              </p>
            ) : (
              <div className="grid gap-2">
                {data.transactions.map((tx) => (
                  <div
                    key={tx.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface px-3.5 py-2.5 text-sm"
                  >
                    <div className="grid gap-0.5">
                      <span className="font-semibold">{tx.note ?? tx.type}</span>
                      <span className="text-xs text-muted">{formatDate(tx.createdAt, locale)}</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <Badge tone={tx.amountIrr >= 0 ? "success" : "muted"}>
                        {tx.amountIrr >= 0 ? "+" : ""}
                        {formatPrice(tx.amountIrr, "IRR", locale)}
                      </Badge>
                      <span className="text-xs text-muted">
                        {fa ? "مانده:" : "Bal:"} {formatPrice(tx.balanceAfterIrr, "IRR", locale)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}
    </AccountFrame>
  );
}
