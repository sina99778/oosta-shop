"use client";

import { useEffect, useState } from "react";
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
  payload?: {
    cartList?: Array<{
      cartItems?: Array<{ id: number; count: number; amount: number }>;
    }>;
  } | null;
  itemMap?: Record<string, number> | null;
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

  const [removeCounts, setRemoveCounts] = useState<Record<string, number>>({});
  const [discountToman, setDiscountToman] = useState("");
  const [confirmAction, setConfirmAction] = useState<"update" | "cancel" | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [feedback, setFeedback] = useState<{ tone: "good" | "danger"; text: string } | null>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const activeItems = order.items.filter((item) => item.lineTotal > (item.refundedAmount ?? 0));
  const removedItems = order.items.filter((item) => item.lineTotal <= (item.refundedAmount ?? 0));
  const canMutate = ["PAID", "PAID_PENDING_FULFILLMENT"].includes(order.paymentStatus);

  const snappCartItems = data?.payload?.cartList?.[0]?.cartItems ?? [];
  const liveCountOf = (item: AdminOrderDetail["items"][number]) => {
    const snappId = data?.itemMap?.[item.id];
    const entry = snappId !== undefined ? snappCartItems.find((c) => c.id === snappId) : undefined;
    return entry?.count ?? item.quantity;
  };
  const remainingNetOf = (item: AdminOrderDetail["items"][number]) =>
    Math.max(0, Math.round(item.lineTotal - (item.refundedAmount ?? 0)));

  function setItemRemoveCount(itemId: string, nextCount: number) {
    setConfirmAction(null);
    setRemoveCounts((prev) => {
      if (nextCount <= 0) {
        const copy = { ...prev };
        delete copy[itemId];
        return copy;
      }
      return { ...prev, [itemId]: nextCount };
    });
  }

  const removeItemIds: string[] = [];
  const removeQuantities: Record<string, number> = {};
  let removedValueIrr = 0;
  let remainingUnitsAfter = 0;
  for (const item of activeItems) {
    const liveCount = liveCountOf(item);
    const chosen = Math.min(liveCount, Math.max(0, removeCounts[item.id] ?? 0));
    remainingUnitsAfter += liveCount - chosen;
    if (chosen <= 0) continue;
    const remNet = remainingNetOf(item);
    if (chosen >= liveCount) {
      removeItemIds.push(item.id);
      removedValueIrr += remNet;
    } else {
      removeQuantities[item.id] = chosen;
      removedValueIrr += Math.min(remNet - 10, Math.round(remNet / liveCount) * chosen);
    }
  }
  const extraToman = Math.max(0, Math.trunc(Number(discountToman.trim() || "0")) || 0);
  const extraReductionIrr = extraToman * 10;
  const currentOrderIrr = Math.round(data?.amountIrr ?? order.totalAmount);
  const predictedTotalIrr = currentOrderIrr - removedValueIrr - extraReductionIrr;
  const hasUpdateChange =
    removeItemIds.length > 0 || Object.keys(removeQuantities).length > 0 || extraReductionIrr > 0;
  const canSubmitUpdate =
    cooldown === 0 &&
    hasUpdateChange &&
    remainingUnitsAfter > 0 &&
    predictedTotalIrr > 0 &&
    predictedTotalIrr < currentOrderIrr;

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
      await api.post(
        `/admin/orders/${order.id}/snapppay/update`,
        {
          confirm: true,
          ...(removeItemIds.length ? { removeItemIds } : {}),
          ...(Object.keys(removeQuantities).length ? { removeQuantities } : {}),
          ...(extraToman > 0 ? { additionalDiscountToman: extraToman } : {}),
        },
        token,
      );
      setRemoveCounts({});
      setDiscountToman("");
      setConfirmAction(null);
      setCooldown(30);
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

                {cooldown > 0 && (
                  <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-medium">
                    {fa
                      ? `طبق قانون اسنپ‌پی، بین دو آپدیت حداقل ۳۰ ثانیه فاصله لازم است (${cooldown.toLocaleString("fa-IR")} ثانیه مانده).`
                      : `Wait at least 30s between Snapp! Pay updates (${cooldown}s remaining).`}
                  </p>
                )}

                {removedItems.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 text-xs text-muted">
                    <span>{fa ? "اقلام حذف‌شده قبلی:" : "Previously removed:"}</span>
                    {removedItems.map((item) => (
                      <Badge key={item.id} tone="default">
                        {item.product.name} ({item.plan.label})
                      </Badge>
                    ))}
                  </div>
                )}

                {activeItems.length > 0 && (
                  <div className="grid gap-2">
                    {activeItems.map((item) => {
                      const liveCount = liveCountOf(item);
                      const chosen = Math.min(liveCount, Math.max(0, removeCounts[item.id] ?? 0));
                      const remNet = remainingNetOf(item);
                      if (liveCount > 1) {
                        return (
                          <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                            <span>
                              {item.product.name} ({item.plan.label}) —{" "}
                              {liveCount.toLocaleString(fa ? "fa-IR" : "en-US")} {fa ? "عدد" : "pcs"} (
                              {formatPrice(remNet, order.currency, locale)})
                            </span>
                            <select
                              aria-label={fa ? `تعداد حذف ${item.product.name}` : `Remove units of ${item.product.name}`}
                              className="min-h-10 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-foreground"
                              value={chosen}
                              disabled={busy}
                              onChange={(e) => setItemRemoveCount(item.id, Number(e.target.value))}
                            >
                              <option value={0}>{fa ? "بدون تغییر (۰)" : "Keep all (0)"}</option>
                              {Array.from({ length: liveCount - 1 }, (_, i) => i + 1).map((k) => (
                                <option key={k} value={k}>
                                  {fa ? `حذف ${k.toLocaleString("fa-IR")} عدد` : `Remove ${k}`}
                                </option>
                              ))}
                              <option value={liveCount}>
                                {fa ? `حذف کامل (${liveCount.toLocaleString("fa-IR")} عدد)` : `Remove all (${liveCount})`}
                              </option>
                            </select>
                          </div>
                        );
                      }
                      if (activeItems.length === 1) return null;
                      return (
                        <label key={item.id} className="flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={chosen === 1}
                            onChange={() => setItemRemoveCount(item.id, chosen === 1 ? 0 : 1)}
                            disabled={busy}
                          />
                          <span>
                            {fa ? "حذف قلم:" : "Remove item:"} {item.product.name} ({item.plan.label}) —{" "}
                            {formatPrice(remNet, order.currency, locale)}
                          </span>
                        </label>
                      );
                    })}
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
                    disabled={busy || !canSubmitUpdate}
                    onClick={() => setConfirmAction("update")}
                  >
                    {fa ? "ارسال درخواست Update" : "Request Update"}
                  </Button>
                </div>

                {hasUpdateChange && (
                  <p className="text-xs text-muted">
                    {remainingUnitsAfter === 0
                      ? fa
                        ? "برای حذف تمام اقلام باقی‌مانده باید از دکمهٔ «لغو سفارش (Cancel)» استفاده کنید."
                        : "At least one unit must remain; use Cancel to refund the entire order."
                      : predictedTotalIrr <= 0
                        ? fa
                          ? "مبلغ جدید باید بیشتر از صفر باشد؛ برای بازگشت کامل از Cancel استفاده کنید."
                          : "Updated amount must stay positive; use Cancel for a full refund."
                        : fa
                          ? `مبلغ جدید پس از بروزرسانی: ${formatPrice(predictedTotalIrr, order.currency, locale)} (مبلغ بازگشتی: ${formatPrice(currentOrderIrr - predictedTotalIrr, order.currency, locale)})`
                          : `New total after update: ${formatPrice(predictedTotalIrr, order.currency, locale)} (refund: ${formatPrice(currentOrderIrr - predictedTotalIrr, order.currency, locale)})`}
                  </p>
                )}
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
                      disabled={busy || (confirmAction === "update" && !canSubmitUpdate)}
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
