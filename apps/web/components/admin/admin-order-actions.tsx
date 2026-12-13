"use client";

import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { apiErrorMessage } from "@/lib/api-error-message";
import { formatDate, formatPrice } from "@/lib/format";
import { latinDigits } from "@/lib/navigation";
import type { Locale } from "@/lib/i18n";
import type { AdminOrderDetail } from "@/lib/types";
import styles from "./admin.module.css";

type Feedback = { tone: "ok" | "error"; text: string } | null;

const gatewayStatusLabel: Record<string, [string, string]> = {
  PAID: ["پرداخت‌شده", "Paid"],
  VERIFIED: ["تأییدشده", "Verified"],
  SETTLE: ["تسویه‌شده", "Settled"],
  VERIFY: ["تأییدشده", "Verified"],
  IN_BANK: ["در صفحهٔ بانک", "At the bank page"],
  FAILED: ["ناموفق", "Failed"],
  REVERSED: ["برگشت‌خورده", "Reversed"],
  INVALID_AUTHORITY: ["شناسهٔ نامعتبر", "Invalid session"],
  CANCEL: ["لغوشده", "Cancelled"],
  REVERT: ["برگشت‌خورده", "Reverted"],
  PENDING: ["در جریان", "In progress"],
  UNAVAILABLE: ["پاسخ نداد", "No response"],
};

const label = (pair: [string, string] | undefined, fa: boolean, fallback: string) =>
  pair ? pair[fa ? 0 : 1] : fallback;

function FeedbackLine({ feedback }: { feedback: Feedback }) {
  if (!feedback) return null;
  return (
    <p
      className={`mt-3 text-sm ${feedback.tone === "ok" ? "text-success" : "text-danger"}`}
      role={feedback.tone === "ok" ? "status" : "alert"}
    >
      {feedback.text}
    </p>
  );
}

/** Unpaid orders: ask the gateway, or cancel once the gateway confirms nothing was paid. */
export function OrderPaymentActions({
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
  const [mode, setMode] = useState<"idle" | "cancel" | "confirm-cancel">("idle");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const sending = useRef(false);

  const checkable =
    ["PENDING", "FAILED", "EXPIRED"].includes(order.paymentStatus) &&
    ["ZARINPAL", "PAYSTAR", "SNAPPPAY"].includes(order.paymentProvider ?? "");
  const cancellable = ["PENDING", "FAILED", "REJECTED"].includes(order.paymentStatus);
  if (!checkable && !cancellable && !order.adminCancelReason) return null;

  async function run<T>(action: () => Promise<T>, ok: (value: T) => string, fallback: string) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      const value = await action();
      setFeedback({ tone: "ok", text: ok(value) });
      setMode("idle");
      setReason("");
      onUpdated();
    } catch (err) {
      setFeedback({ tone: "error", text: apiErrorMessage(err, locale, fallback) });
      if (mode === "confirm-cancel") setMode("cancel");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  const checkPayment = () =>
    run(
      () =>
        api.post<{ result: string; gatewayStatus: string; paymentStatus: string }>(
          `/admin/orders/${order.id}/check-payment`,
          {},
          token,
        ),
      (res) => {
        const status = label(gatewayStatusLabel[res.gatewayStatus], fa, res.gatewayStatus);
        if (res.result === "paid")
          return fa
            ? "درگاه پرداخت را تأیید کرد و سفارش تحویل شد."
            : "The gateway confirmed the payment and the order was delivered.";
        if (res.result === "pending")
          return fa
            ? "پرداخت تأیید شد ولی تحویل خودکار ممکن نبود؛ سفارش در صف «در انتظار تحویل» است."
            : "Payment confirmed but automatic delivery was not possible; the order awaits fulfilment.";
        return fa
          ? `درگاه پرداخت موفقی گزارش نکرد (وضعیت: ${status}). چیزی تغییر نکرد.`
          : `The gateway reported no successful payment (status: ${status}). Nothing changed.`;
      },
      fa ? "استعلام درگاه انجام نشد. دوباره تلاش کن." : "Gateway check failed. Try again.",
    );

  const cancel = () =>
    run(
      () =>
        api.post<{ paymentStatus: string; gatewayStatus: string }>(
          `/admin/orders/${order.id}/cancel`,
          { reason: reason.trim() },
          token,
        ),
      () =>
        fa
          ? "سفارش لغو شد و موجودی رزروشده آزاد شد."
          : "Order cancelled and its reserved stock released.",
      fa ? "لغو سفارش انجام نشد." : "Could not cancel the order.",
    );

  const reasonValid = reason.trim().length >= 3 && reason.trim().length <= 300;

  return (
    <section className={styles.panel} aria-labelledby={`pay-actions-${order.id}`}>
      <h2 id={`pay-actions-${order.id}`} className={styles.panelTitle}>
        {fa ? "اقدام روی پرداخت" : "Payment actions"}
      </h2>
      {order.adminCancelReason && (
        <p className="mt-2 text-sm">
          <Badge tone="danger">{fa ? "لغو توسط مدیر" : "Cancelled by admin"}</Badge>{" "}
          <span dir="auto">{order.adminCancelReason}</span>
        </p>
      )}
      {(checkable || cancellable) && (
        <p className="mt-2 text-sm text-muted">
          {fa
            ? "هیچ سفارشی دستی «پرداخت‌شده» نمی‌شود. بررسی از خود درگاه استعلام می‌گیرد و فقط با تأیید درگاه تحویل انجام می‌شود. لغو هم فقط وقتی انجام می‌شود که درگاه پرداخت‌نشدن را تأیید کند."
            : "Orders are never marked paid by hand. The check asks the gateway and delivers only on its confirmation; cancel runs only when the gateway confirms nothing was paid."}
        </p>
      )}
      {mode === "idle" && (checkable || cancellable) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {checkable && (
            <Button type="button" variant="soft" disabled={busy} onClick={() => void checkPayment()}>
              {busy ? (fa ? "در حال استعلام…" : "Checking…") : fa ? "بررسی پرداخت در درگاه" : "Check payment at gateway"}
            </Button>
          )}
          {cancellable && (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setFeedback(null);
                setMode("cancel");
              }}
            >
              {fa ? "لغو سفارش" : "Cancel order"}
            </Button>
          )}
        </div>
      )}
      {mode !== "idle" && (
        <form
          className="mt-3 grid max-w-xl gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (mode === "confirm-cancel") void cancel();
            else if (reasonValid) setMode("confirm-cancel");
          }}
        >
          <label className="grid gap-2">
            {fa ? "دلیل لغو (برای حسابرسی ثبت می‌شود)" : "Cancellation reason (audited)"}
            <Input
              required
              minLength={3}
              maxLength={300}
              dir="auto"
              disabled={busy || mode === "confirm-cancel"}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          {mode === "confirm-cancel" && (
            <p className="rounded-lg bg-danger/10 p-3 text-sm" role="status">
              {fa
                ? "پیش از لغو، وضعیت پرداخت از درگاه استعلام می‌شود. اگر درگاه پرداخت را موفق یا نامشخص گزارش کند، لغو انجام نمی‌شود."
                : "The gateway is checked first. If it reports the payment as paid or unknown, the cancel is refused."}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {mode === "confirm-cancel" ? (
              <>
                <Button type="submit" variant="danger" disabled={busy}>
                  {busy ? (fa ? "در حال لغو…" : "Cancelling…") : fa ? "تأیید لغو" : "Confirm cancel"}
                </Button>
                <Button type="button" variant="outline" disabled={busy} onClick={() => setMode("cancel")}>
                  {fa ? "ویرایش" : "Edit"}
                </Button>
              </>
            ) : (
              <>
                <Button type="submit" disabled={!reasonValid}>
                  {fa ? "بررسی" : "Review"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setMode("idle");
                    setReason("");
                  }}
                >
                  {fa ? "انصراف" : "Cancel"}
                </Button>
              </>
            )}
          </div>
        </form>
      )}
      <FeedbackLine feedback={feedback} />
    </section>
  );
}

/** Paid orders: swap a defective delivered unit for a fresh one from stock. */
export function OrderUnitReplace({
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
  const [target, setTarget] = useState<{ itemId: string; unitId: string } | null>(null);
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const items = order.items.filter((item) => (item.units?.length ?? 0) > 0);
  if (order.paymentStatus !== "PAID" || !items.length) return null;
  const reasonValid = reason.trim().length >= 3 && reason.trim().length <= 300;

  async function replace() {
    if (!target || busy || !reasonValid) return;
    setBusy(true);
    setFeedback(null);
    try {
      await api.post(
        `/admin/orders/${order.id}/items/${target.itemId}/replace`,
        { inventoryItemId: target.unitId, reason: reason.trim() },
        token,
      );
      setFeedback({
        tone: "ok",
        text: fa
          ? "واحد جدید تحویل شد. واحد معیوب از سفارش جدا شد و دوباره فروخته نمی‌شود."
          : "A new unit was delivered. The defective unit was detached and will not be resold.",
      });
      setTarget(null);
      setReason("");
      setConfirming(false);
      onUpdated();
    } catch (err) {
      setConfirming(false);
      setFeedback({
        tone: "error",
        text: apiErrorMessage(err, locale, fa ? "تعویض انجام نشد." : "The replacement failed."),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.panel} aria-labelledby={`replace-${order.id}`}>
      <h2 id={`replace-${order.id}`} className={styles.panelTitle}>
        {fa ? "تعویض اکانت یا لایسنس معیوب" : "Replace a defective unit"}
      </h2>
      <ul className="mt-3 grid gap-3">
        {items.map((item) => (
          <li key={item.id} className="rounded-xl border border-border p-3">
            <p className="font-bold" dir="auto">
              {item.product.name} · {item.plan.label}
            </p>
            <ul className="mt-2 grid gap-2">
              {item.units!.map((unit) => {
                const selected = target?.unitId === unit.id;
                return (
                  <li key={unit.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span>
                      {fa ? "واحد" : "Unit"} <bdi dir="ltr">#{unit.id.slice(-6)}</bdi>
                      {unit.soldAt && (
                        <span className="text-muted">
                          {" · "}
                          {fa ? "تحویل" : "Delivered"} {formatDate(unit.soldAt, locale)}
                        </span>
                      )}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant={selected ? "primary" : "outline"}
                      disabled={busy}
                      onClick={() => {
                        setFeedback(null);
                        setConfirming(false);
                        setTarget(selected ? null : { itemId: item.id, unitId: unit.id });
                      }}
                    >
                      {selected ? (fa ? "انتخاب شد" : "Selected") : fa ? "تعویض" : "Replace"}
                    </Button>
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>
      {target && (
        <form
          className="mt-4 grid max-w-xl gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (confirming) void replace();
            else if (reasonValid) setConfirming(true);
          }}
        >
          <label className="grid gap-2">
            {fa ? "دلیل تعویض" : "Reason for replacement"}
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
          {confirming && (
            <p className="rounded-lg bg-primary/10 p-3 text-sm" role="status">
              {fa
                ? `واحد #${target.unitId.slice(-6)} از سفارش جدا می‌شود و یک واحد سالم از انبار جایگزین و به مشتری نمایش داده می‌شود. اگر موجودی نباشد هیچ چیز تغییر نمی‌کند.`
                : `Unit #${target.unitId.slice(-6)} will be detached and a fresh unit from stock delivered. Nothing changes if stock is empty.`}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {confirming ? (
              <>
                <Button type="submit" disabled={busy}>
                  {busy ? (fa ? "در حال تعویض…" : "Replacing…") : fa ? "تأیید تعویض" : "Confirm replacement"}
                </Button>
                <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirming(false)}>
                  {fa ? "ویرایش" : "Edit"}
                </Button>
              </>
            ) : (
              <Button type="submit" disabled={!reasonValid}>
                {fa ? "بررسی" : "Review"}
              </Button>
            )}
          </div>
        </form>
      )}
      <FeedbackLine feedback={feedback} />
    </section>
  );
}

/** Paid orders: refund whole delivered lines to the wallet, or record a bank transfer. */
export function OrderRefundPanel({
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
  const [selected, setSelected] = useState<string[]>([]);
  const [destination, setDestination] = useState<"WALLET" | "CARD">("WALLET");
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  // One key per refund attempt: a retry after a network error reuses it, so money moves once.
  const requestKey = useRef<string | null>(null);

  const refunds = order.refunds ?? [];
  const refundable =
    order.paymentStatus === "PAID" && order.paymentProvider !== "SNAPPPAY" && order.currency === "IRR";
  const lines = order.items.filter((item) => item.lineTotal > 0 && !(item.refundedAmount ?? 0));
  if (!refundable && !refunds.length) return null;

  const amount = order.items
    .filter((item) => selected.includes(item.id))
    .reduce((sum, item) => sum + item.lineTotal, 0);
  const cleanReference = latinDigits(reference).trim();
  const referenceValid = destination === "WALLET" || /^[A-Za-z0-9/_-]{4,80}$/.test(cleanReference);
  const reasonValid = reason.trim().length >= 3 && reason.trim().length <= 300;
  const ready = selected.length > 0 && referenceValid && reasonValid;
  const money = (value: number) => formatPrice(value, "IRR", locale);
  const itemName = (id: string) => {
    const item = order.items.find((row) => row.id === id);
    return item ? `${item.product.name} · ${item.plan.label}` : id.slice(-6);
  };

  function edit() {
    setConfirming(false);
    setFeedback(null);
    requestKey.current = null;
  }

  async function submit() {
    if (busy || !ready) return;
    requestKey.current ??= crypto.randomUUID();
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.post<{ amountIrr: number; paymentStatus: string; replayed: boolean }>(
        `/admin/orders/${order.id}/refund`,
        {
          itemIds: selected,
          destination,
          ...(destination === "CARD" ? { reference: cleanReference } : {}),
          reason: reason.trim(),
          idempotencyKey: requestKey.current,
        },
        token,
      );
      requestKey.current = null;
      setFeedback({
        tone: "ok",
        text:
          destination === "WALLET"
            ? fa
              ? `${money(res.amountIrr)} به کیف پول مشتری برگشت.`
              : `${money(res.amountIrr)} returned to the customer's wallet.`
            : fa
              ? `بازپرداخت کارتی ${money(res.amountIrr)} ثبت شد.`
              : `Card refund of ${money(res.amountIrr)} recorded.`,
      });
      setSelected([]);
      setReason("");
      setReference("");
      setConfirming(false);
      onUpdated();
    } catch (err) {
      // Keep the key: retrying the same refund must not pay twice.
      setConfirming(false);
      setFeedback({
        tone: "error",
        text: apiErrorMessage(err, locale, fa ? "بازپرداخت ثبت نشد." : "The refund was not recorded."),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.panel} aria-labelledby={`refund-${order.id}`}>
      <h2 id={`refund-${order.id}`} className={styles.panelTitle}>
        {fa ? "بازپرداخت" : "Refund"}
      </h2>

      {refunds.length > 0 && (
        <ul className="mt-3 grid gap-2">
          {refunds.map((row) => (
            <li key={row.id} className="rounded-xl border border-border p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  tone={
                    row.destination === "WALLET" ? "success" : row.destination === "GATEWAY" ? "default" : "primary"
                  }
                >
                  {row.destination === "WALLET"
                    ? fa
                      ? "به کیف پول"
                      : "To wallet"
                    : row.destination === "GATEWAY"
                      ? fa
                        ? "از طریق اسنپ‌پی"
                        : "Through SnappPay"
                      : fa
                      ? "کارت به کارت"
                      : "Bank transfer"}
                </Badge>
                <strong>{money(row.amountIrr)}</strong>
                {row.reference && (
                  <span className="text-muted">
                    {fa ? "پیگیری" : "Ref"} <bdi dir="ltr">{row.reference}</bdi>
                  </span>
                )}
                <span className="text-muted">
                  {formatDate(row.createdAt, locale)}
                  {row.actor?.name ? ` · ${row.actor.name}` : ""}
                </span>
              </div>
              <p className="mt-1 text-muted" dir="auto">
                {row.itemIds.map(itemName).join("، ")} — {row.reason}
              </p>
            </li>
          ))}
        </ul>
      )}

      {refundable && lines.length > 0 && (
        <form
          className="mt-4 grid max-w-xl gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (confirming) void submit();
            else if (ready) setConfirming(true);
          }}
        >
          <fieldset className="grid gap-2" disabled={busy || confirming}>
            <legend className="mb-1 font-bold">{fa ? "اقلام برای بازپرداخت" : "Lines to refund"}</legend>
            {lines.map((item) => (
              <label key={item.id} className="flex items-center justify-between gap-3 rounded-lg border border-border p-2 text-sm">
                <span className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    aria-label={`${item.product.name} · ${item.plan.label}`}
                    checked={selected.includes(item.id)}
                    onChange={(event) => {
                      edit();
                      setSelected((prev) =>
                        event.target.checked ? [...prev, item.id] : prev.filter((id) => id !== item.id),
                      );
                    }}
                  />
                  <span dir="auto">
                    {item.product.name} · {item.plan.label}
                  </span>
                </span>
                <strong>{money(item.lineTotal)}</strong>
              </label>
            ))}
          </fieldset>

          <fieldset className="grid gap-2" disabled={busy || confirming}>
            <legend className="mb-1 font-bold">{fa ? "مقصد پول" : "Where the money goes"}</legend>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name={`refund-destination-${order.id}`}
                checked={destination === "WALLET"}
                onChange={() => {
                  edit();
                  setDestination("WALLET");
                }}
              />
              {fa ? "کیف پول مشتری (فوری، پیشنهادی)" : "Customer wallet (instant, recommended)"}
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name={`refund-destination-${order.id}`}
                checked={destination === "CARD"}
                onChange={() => {
                  edit();
                  setDestination("CARD");
                }}
              />
              {fa ? "کارت بانکی (واریز را خودت انجام داده‌ای)" : "Bank card (you already made the transfer)"}
            </label>
          </fieldset>

          {destination === "CARD" && (
            <label className="grid gap-2">
              {fa ? "شمارهٔ پیگیری واریز" : "Transfer tracking number"}
              <Input
                required
                dir="ltr"
                maxLength={80}
                disabled={busy || confirming}
                value={reference}
                onChange={(event) => {
                  edit();
                  setReference(event.target.value);
                }}
                aria-invalid={reference.length > 0 && !referenceValid}
              />
              <small className="text-muted">
                {fa
                  ? "سیستم پولی به کارت واریز نمی‌کند؛ این فقط سابقهٔ واریزی است که خودت انجام داده‌ای. حروف انگلیسی، عدد و خط تیره، ۴ تا ۸۰ نویسه."
                  : "The system moves no money to cards; this records a transfer you made. Letters, digits and dashes, 4–80 characters."}
              </small>
            </label>
          )}

          <label className="grid gap-2">
            {fa ? "دلیل بازپرداخت" : "Reason"}
            <Input
              required
              minLength={3}
              maxLength={300}
              dir="auto"
              disabled={busy || confirming}
              value={reason}
              onChange={(event) => {
                edit();
                setReason(event.target.value);
              }}
            />
          </label>

          {confirming && (
            <p className="rounded-lg bg-danger/10 p-3 text-sm" role="status">
              {destination === "WALLET"
                ? fa
                  ? `${money(amount)} به کیف پول مشتری برمی‌گردد و اکانت‌های این اقلام از دید مشتری حذف می‌شود. این کار برگشت‌پذیر نیست.`
                  : `${money(amount)} goes back to the customer's wallet and these lines' credentials are hidden from the customer. This cannot be undone.`
                : fa
                  ? `بازپرداخت کارتی ${money(amount)} با شمارهٔ پیگیری ${cleanReference} ثبت می‌شود و اکانت‌های این اقلام از دید مشتری حذف می‌شود.`
                  : `A card refund of ${money(amount)} with reference ${cleanReference} is recorded and these lines' credentials are hidden.`}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {confirming ? (
              <>
                <Button type="submit" variant="danger" disabled={busy}>
                  {busy ? (fa ? "در حال ثبت…" : "Recording…") : fa ? "تأیید بازپرداخت" : "Confirm refund"}
                </Button>
                <Button type="button" variant="outline" disabled={busy} onClick={edit}>
                  {fa ? "ویرایش" : "Edit"}
                </Button>
              </>
            ) : (
              <Button type="submit" disabled={!ready}>
                {fa ? "بررسی" : "Review"}
              </Button>
            )}
            {amount > 0 && (
              <span className="text-sm text-muted">
                {fa ? "جمع:" : "Total:"} <strong>{money(amount)}</strong>
              </span>
            )}
          </div>
        </form>
      )}
      {order.paymentProvider === "SNAPPPAY" && order.paymentStatus === "PAID" && (
        <p className="mt-3 text-sm text-muted">
          {fa
            ? "سفارش اسنپ‌پی را با «کاهش مبلغ» یا «لغو» در بخش اسنپ‌پی برگردان."
            : "Refund SnappPay orders with the SnappPay amount update or cancel."}
        </p>
      )}
      <FeedbackLine feedback={feedback} />
    </section>
  );
}
