"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { apiErrorMessage } from "@/lib/api-error-message";
import { formatPrice } from "@/lib/format";
import { useApi } from "@/lib/use-api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { QueryError } from "@/components/query-error";
import type { Locale } from "@/lib/i18n";
import type { AdminOrderDetail } from "@/lib/types";
import styles from "./admin.module.css";

type SnappStatusResponse = {
  paymentToken: string | null;
  transactionId: string | null;
  localStatus: string;
  snapppayStatus: string | null;
  amountIrr: number;
  gateway: {
    status: string;
    transactionId: string | null;
    amount: number | null;
    error?: string;
  } | null;
};

export function SnappPayOrderActions({
  order,
  token,
  locale,
  onUpdated,
}: {
  order: AdminOrderDetail;
  token: string;
  locale: Locale;
  onUpdated: () => void;
}) {
  const fa = locale === "fa";
  const { data, loading, error, refetch } = useApi<SnappStatusResponse>(
    `/admin/orders/${order.id}/snapppay/status`,
    token,
  );

  const [removeIds, setRemoveIds] = useState<string[]>([]);
  const [discountToman, setDiscountToman] = useState("");
  const [confirmAction, setConfirmAction] = useState<"update" | "cancel" | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "good" | "danger"; text: string } | null>(null);

  const activeItems = order.items.filter((item) => item.lineTotal > 0);
  const canMutate = ["PAID", "PAID_PENDING_FULFILLMENT"].includes(order.paymentStatus);

  function toggleRemove(itemId: string) {
    setConfirmAction(null);
    setRemoveIds((prev) =>
      prev.includes(itemId) ? prev.filter((id) => id !== itemId) : [...prev, itemId],
    );
  }

  async function copyToken() {
    if (!data?.paymentToken) return;
    try {
      await navigator.clipboard.writeText(data.paymentToken);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard may be unavailable in non-HTTPS contexts
    }
  }

  async function runUpdate() {
    setBusy(true);
    setFeedback(null);
    try {
      const extraToman = Number(discountToman.trim() || "0");
      await api.post(
        `/admin/orders/${order.id}/snapppay/update`,
        {
          confirm: true,
          ...(removeIds.length ? { removeItemIds: removeIds } : {}),
          ...(Number.isFinite(extraToman) && extraToman > 0
            ? { additionalDiscountToman: Math.trunc(extraToman) }
            : {}),
        },
        token,
      );
      setRemoveIds([]);
      setDiscountToman("");
      setConfirmAction(null);
      setFeedback({
        tone: "good",
        text: fa
          ? "سفارش با موفقیت در اسنپ‌پی بروزرسانی شد."
          : "Order updated on Snapp! Pay.",
      });
      await refetch();
      onUpdated();
    } catch (err) {
      setFeedback({
        tone: "danger",
        text: apiErrorMessage(err, locale, fa ? "بروزرسانی ناموفق بود." : "Update failed."),
      });
    } finally {
      setBusy(false);
    }
  }

  async function runCancel() {
    setBusy(true);
    setFeedback(null);
    try {
      await api.post(`/admin/orders/${order.id}/snapppay/cancel`, { confirm: true }, token);
      setConfirmAction(null);
      setFeedback({
        tone: "good",
        text: fa
          ? "سفارش در اسنپ‌پی لغو و مبلغ بازگردانده شد."
          : "Order cancelled on Snapp! Pay.",
      });
      await refetch();
      onUpdated();
    } catch (err) {
      setFeedback({
        tone: "danger",
        text: apiErrorMessage(err, locale, fa ? "لغو سفارش ناموفق بود." : "Cancel failed."),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.panel} aria-labelledby="snapppay-admin-title">
      <header className={styles.panelHeader}>
        <h2 id="snapppay-admin-title">
          {fa ? "مدیریت درگاه اسنپ‌پی (Snapp! Pay)" : "Snapp! Pay gateway controls"}
        </h2>
        <Button type="button" size="sm" variant="outline" onClick={() => void refetch()}>
          {fa ? "استعلام وضعیت (Status)" : "Get Payment Status"}
        </Button>
      </header>

      {loading && !data ? (
        <p role="status">{fa ? "در حال دریافت وضعیت اسنپ‌پی…" : "Loading Snapp! Pay status…"}</p>
      ) : error ? (
        <QueryError
          message={fa ? "خطا در دریافت وضعیت اسنپ‌پی" : "Failed to load Snapp! Pay status"}
          onRetry={refetch}
        />
      ) : data ? (
        <div className="grid gap-4">
          <div className="grid gap-2 text-sm sm:grid-cols-2">
            <div>
              <span className="text-muted">transactionId: </span>
              <bdi dir="ltr" className="font-mono select-all">
                {data.transactionId ?? "—"}
              </bdi>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted">{fa ? "وضعیت درگاه:" : "Gateway status:"}</span>
              <Badge tone={data.gateway?.status === "SETTLE" ? "success" : "default"}>
                {data.gateway?.status ?? data.snapppayStatus ?? "—"}
              </Badge>
              {data.gateway?.amount ? (
                <span className="text-xs text-muted">
                  ({formatPrice(data.gateway.amount, order.currency, locale)})
                </span>
              ) : null}
            </div>
            {data.paymentToken && (
              <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
                <span className="text-muted">paymentToken: </span>
                <bdi dir="ltr" className="max-w-full break-all font-mono text-xs select-all">
                  {data.paymentToken}
                </bdi>
                <Button type="button" size="sm" variant="ghost" onClick={() => void copyToken()}>
                  {copied ? (fa ? "کپی شد" : "Copied") : fa ? "کپی توکن" : "Copy token"}
                </Button>
              </div>
            )}
          </div>

          {feedback && (
            <p
              role="alert"
              className={`rounded-xl border p-3 text-sm ${
                feedback.tone === "good"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700"
                  : "border-rose-500/30 bg-rose-500/10 text-rose-700"
              }`}
            >
              {feedback.text}
            </p>
          )}

          {canMutate && (
            <div className="grid gap-4 border-t border-border pt-4">
              <div className="grid gap-2">
                <h3 className="text-sm font-semibold">
                  {fa ? "ویرایش سفارش در اسنپ‌پی (Update)" : "Update Snapp! Pay order"}
                </h3>
                <p className="text-xs text-muted">
                  {fa
                    ? "مبلغ جدید باید از مبلغ فعلی کمتر باشد. در صورت حذف کامل کالا، از فهرست اقلام اسنپ‌پی حذف می‌شود."
                    : "Updated amount must be strictly less than current order amount."}
                </p>

                {activeItems.length > 1 && (
                  <div className="grid gap-1.5">
                    {activeItems.map((item) => (
                      <label key={item.id} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={removeIds.includes(item.id)}
                          onChange={() => toggleRemove(item.id)}
                          disabled={busy}
                        />
                        <span>
                          {fa ? "حذف قلم:" : "Remove item:"} {item.product.name} ({item.plan.label}) —{" "}
                          {formatPrice(item.lineTotal, order.currency, locale)}
                        </span>
                      </label>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-end gap-3">
                  <div className="grid gap-1">
                    <label htmlFor="snapppay-discount-toman" className="text-xs text-muted">
                      {fa ? "کاهش مبلغ اضافه (تومان)" : "Additional reduction (Toman)"}
                    </label>
                    <Input
                      id="snapppay-discount-toman"
                      type="number"
                      min={0}
                      dir="ltr"
                      value={discountToman}
                      onChange={(e) => {
                        setConfirmAction(null);
                        setDiscountToman(e.target.value);
                      }}
                      disabled={busy}
                      placeholder="0"
                    />
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={
                      busy ||
                      (removeIds.length === 0 && !(Number(discountToman.trim() || "0") > 0))
                    }
                    onClick={() => setConfirmAction("update")}
                  >
                    {fa ? "ارسال درخواست Update" : "Request Update"}
                  </Button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
                <div>
                  <h3 className="text-sm font-semibold">
                    {fa ? "لغو کامل سفارش در اسنپ‌پی (Cancel)" : "Cancel Snapp! Pay order"}
                  </h3>
                  <p className="text-xs text-muted">
                    {fa
                      ? "عملیات لغو در اسنپ‌پی برگشت‌ناپذیر است و پیش از اجرا نیاز به تأیید صریح دارد."
                      : "Cancellation on Snapp! Pay is irreversible and requires explicit confirmation."}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="danger"
                  disabled={busy}
                  onClick={() => setConfirmAction("cancel")}
                >
                  {fa ? "لغو سفارش (Cancel)" : "Cancel order"}
                </Button>
              </div>

              {confirmAction && (
                <div
                  role="dialog"
                  aria-modal="false"
                  className="grid gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
                >
                  <p className="font-medium">
                    {confirmAction === "cancel"
                      ? fa
                        ? "آیا از لغو برگشت‌ناپذیر این تراکنش در اسنپ‌پی مطمئن هستید؟"
                        : "Are you sure you want to permanently cancel this Snapp! Pay transaction?"
                      : fa
                        ? "تغییر مبلغ/اقلام در اسنپ‌پی برگشت‌ناپذیر است. آیا اجرا شود؟"
                        : "Updating Snapp! Pay amount is irreversible. Proceed?"}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant={confirmAction === "cancel" ? "danger" : "primary"}
                      disabled={busy}
                      onClick={() =>
                        void (confirmAction === "cancel" ? runCancel() : runUpdate())
                      }
                    >
                      {busy
                        ? fa
                          ? "در حال ارسال…"
                          : "Submitting…"
                        : fa
                          ? "بله، تأیید و اجرا شود"
                          : "Yes, confirm and execute"}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => setConfirmAction(null)}
                    >
                      {fa ? "انصراف" : "Dismiss"}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
