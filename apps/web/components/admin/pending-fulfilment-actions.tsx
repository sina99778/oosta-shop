"use client";

import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import styles from "./admin.module.css";

const errors: Record<string, [string, string]> = {
  OUT_OF_STOCK: [
    "موجودی کافی در انبار نیست؛ اول انبار را شارژ کنید.",
    "Not enough stock; add stock first.",
  ],
  ORDER_NOT_PENDING_FULFILLMENT: [
    "این سفارش دیگر در انتظار تحویل داخلی نیست (یا قلم تأمین‌کننده دارد).",
    "This order is no longer an internal order awaiting fulfilment.",
  ],
  ORDER_PARTLY_DELIVERED: [
    "بخشی از سفارش تحویل شده و این‌جا قابل بازپرداخت نیست.",
    "Part of this order is delivered and cannot be refunded here.",
  ],
  INVALID_STOCK_HOLD: ["رزرو موجودی نیاز به بررسی دارد.", "The stock hold needs review."],
};

// Paid internal-stock orders that were not delivered automatically need an explicit
// outcome: deliver from current stock, or record a refund that was already paid back.
export function PendingFulfilmentActions({
  orderId,
  token,
  fa,
  onUpdated,
}: {
  orderId: string;
  token: string;
  fa: boolean;
  onUpdated: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [tracking, setTracking] = useState("");
  const [message, setMessage] = useState("");

  async function run(action: "deliver-pending" | "refund-pending") {
    setBusy(true);
    setMessage("");
    try {
      await api.post(
        `/admin/orders/${orderId}/${action}`,
        action === "deliver-pending" ? {} : { tracking: tracking.trim() },
        token,
      );
      onUpdated();
    } catch (error) {
      const known = error instanceof ApiError ? errors[error.code ?? ""] : undefined;
      setMessage(
        known
          ? known[fa ? 0 : 1]
          : error instanceof Error
            ? error.message
            : fa
              ? "انجام نشد."
              : "Failed.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.panel}>
      <h2>{fa ? "پرداخت‌شده، در انتظار تحویل" : "Paid, awaiting fulfilment"}</h2>
      <p className="text-sm leading-7 text-muted">
        {fa
          ? "پرداخت این سفارش تأیید شده ولی تحویل خودکار انجام نشد. پس از شارژ انبار تحویل دهید، یا اگر وجه را به مشتری برگردانده‌اید، شمارهٔ پیگیری بازپرداخت را ثبت کنید."
          : "Payment is confirmed but automatic delivery did not happen. Deliver after adding stock, or record the refund tracking number once the money is returned."}
      </p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <Button type="button" disabled={busy} onClick={() => void run("deliver-pending")}>
          {fa ? "تحویل از موجودی" : "Deliver from stock"}
        </Button>
        <label className="text-sm">
          {fa ? "شمارهٔ پیگیری بازپرداخت" : "Refund tracking number"}
          <input
            className="mt-1 block rounded-lg border border-border bg-card p-2"
            dir="ltr"
            value={tracking}
            maxLength={80}
            onChange={(e) => setTracking(e.target.value)}
          />
        </label>
        <Button
          type="button"
          variant="outline"
          disabled={busy || !/^[a-z0-9-]{4,80}$/i.test(tracking.trim())}
          onClick={() => void run("refund-pending")}
        >
          {fa ? "ثبت بازپرداخت" : "Record refund"}
        </Button>
      </div>
      {message && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {message}
        </p>
      )}
    </section>
  );
}
