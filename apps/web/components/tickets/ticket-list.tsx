"use client";

import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { useAuth } from "@/lib/auth";
import { QueryError } from "@/components/query-error";
import { AccountFrame } from "@/components/account-frame";
import { useApi } from "@/lib/use-api";
import { api, ApiError } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { formatDate } from "@/lib/format";
import type { Locale } from "@/lib/i18n";
import type { OrderSummary, TicketListItem } from "@/lib/types";
import { ImagePicker, ticketImageError } from "./ticket-attachment";
import type { Dictionary } from "@/app/[locale]/dictionaries";
import styles from "../account.module.css";
import support from "./support.module.css";

const filters = ["ALL", "OPEN", "ANSWERED", "CLOSED"] as const;

export function ticketTone(status: string): "success" | "muted" | "primary" {
  if (status === "ANSWERED") return "success";
  return status === "OPEN" ? "primary" : "muted";
}

export function TicketList({
  locale,
  dict,
  orderRef,
}: {
  locale: Locale;
  dict: Dictionary;
  orderRef?: string;
}) {
  const { token } = useAuth();
  const router = useRouter();
  const fa = locale === "fa";
  const t = dict.tickets;
  const statusMap = t.status as Record<string, string>;
  const [filter, setFilter] = useState<(typeof filters)[number]>("ALL");
  const { data, loading, error, refetch } = useApi<{ tickets: TicketListItem[] }>(
    token ? "/tickets" : null,
    token ?? undefined,
  );
  const [subject, setSubject] = useState(
    orderRef ? (fa ? `پیگیری سفارش #${orderRef}` : `Order #${orderRef} support`) : "",
  );
  const [body, setBody] = useState("");
  const [image, setImage] = useState<File | null>(null);
  // Resolve deep links against the entire authenticated history, not just its first page.
  const { data: orderData } = useApi<{ orders: OrderSummary[] }>(
    token ? (orderRef ? "/orders?limit=50&reference=" + encodeURIComponent(orderRef) : "/orders?limit=50") : null,
    token ?? undefined,
  );
  const orders = orderData?.orders ?? [];
  const [orderChoice, setOrderChoice] = useState<string | null>(null);
  const orderId =
    orderChoice ?? (orderRef && orders.length === 1 && orders[0].id.endsWith(orderRef) ? orders[0].id : "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const sending = useRef(false);
  const imageError = ticketImageError(image, fa);
  const ready = Boolean((!orderRef || orderId) && subject.trim() && (body.trim() || image) && !imageError);
  const visibleTickets = data?.tickets.filter(
    (ticket) => filter === "ALL" || ticket.status === filter,
  );

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!token || sending.current || !ready) return;
    sending.current = true;
    setBusy(true);
    setMessage(null);
    let navigating = false;
    try {
      const form = new FormData();
      form.set("subject", subject);
      form.set("body", body);
      if (orderId) form.set("orderId", orderId);
      if (image) form.set("image", image);
      const ticket = await api.upload<{ id: string }>("/tickets", form, token);
      router.push(`/${locale}/support/${encodeURIComponent(ticket.id)}`);
      navigating = true;
    } catch (err) {
      setMessage(
        err instanceof ApiError && err.status === 429
          ? fa
            ? "تعداد پیام‌ها زیاد است. کمی بعد دوباره تلاش کن."
            : "Too many requests. Try again shortly."
          : err instanceof ApiError && err.code === "ORDER_NOT_FOUND"
            ? fa
              ? "این سفارش در حساب تو پیدا نشد."
              : "That order isn't in your account."
            : err instanceof ApiError &&
                (err.code === "BAD_FILE_TYPE" || err.code === "INVALID_FILE")
              ? fa
                ? "تصویر پذیرفته نشد؛ یک JPG، PNG یا WebP تا ۵ مگابایت بفرست."
                : "That image wasn't accepted; use a JPG, PNG or WebP up to 5 MB."
              : dict.common.somethingWrong,
      );
    } finally {
      if (!navigating) {
        sending.current = false;
        setBusy(false);
      }
    }
  }

  return (
    <AccountFrame
      locale={locale}
      section="support"
      title={t.title}
      detail={
        fa
          ? "برای پیگیری سفارش تیکت ثبت کن. رمز عبور یا کد تأیید را نفرست."
          : "Open a ticket to follow up on an order. Keep passwords and verification codes private."
      }
      action={
        <a className={styles.action} href="#new-ticket">
          <Image src="/icons/support/plus.svg" alt="" width={18} height={18} unoptimized />
          {t.new}
        </a>
      }
    >
      <div className={support.columns}>
        <section className={support.history} aria-labelledby="ticket-history">
          <h2 className="sr-only" id="ticket-history">
            {fa ? "تیکت‌های من" : "My tickets"}
          </h2>
          <div
            className={support.filters}
            role="group"
            aria-label={fa ? "وضعیت تیکت" : "Ticket status"}
          >
            {filters.map((status) => (
              <button
                type="button"
                key={status}
                aria-pressed={filter === status}
                onClick={() => setFilter(status)}
              >
                {status === "ALL" ? (fa ? "همه" : "All") : statusMap[status]}
              </button>
            ))}
          </div>
          {loading ? (
            <div className={styles.panel} role="status">
              <Spinner />
              <span className="sr-only">{dict.common.loading}</span>
            </div>
          ) : error ? (
            <QueryError message={dict.common.somethingWrong} onRetry={refetch} />
          ) : !data?.tickets.length ? (
            <p className={support.empty}>{t.empty}</p>
          ) : !visibleTickets?.length ? (
            <p className={support.empty} role="status">
              {fa ? "تیکتی با این وضعیت نداری." : "No tickets have this status."}
            </p>
          ) : (
            visibleTickets.map((ticket) => (
              <Link
                key={ticket.id}
                href={`/${locale}/support/${ticket.id}`}
                className={support.ticket}
                data-status={ticket.status}
              >
                <span className={support.ticketIcon}>
                  <Image src="/icons/support/chat.svg" alt="" width={20} height={20} unoptimized />
                </span>
                <div>
                  <p dir="auto" className={styles.rowTitle}>
                    {ticket.subject}
                  </p>
                  <p className={styles.rowMeta}>
                    {ticket.orderId && (
                      <>
                        {fa ? "سفارش" : "Order"} <bdi dir="ltr">#{ticket.orderId.slice(-8)}</bdi>
                        {" · "}
                      </>
                    )}
                    {fa ? "آخرین پیام " : "Last message "}
                    <time dateTime={ticket.updatedAt}>{formatDate(ticket.updatedAt, locale)}</time>
                  </p>
                </div>
                <Badge tone={ticketTone(ticket.status)}>
                  {statusMap[ticket.status] ?? ticket.status}
                </Badge>
              </Link>
            ))
          )}
        </section>
        <section
          className={`${styles.panel} ${styles.stack} ${support.composer} scroll-mt-24`}
          id="new-ticket"
          aria-labelledby="new-ticket-title"
        >
          <h2 id="new-ticket-title">{t.new}</h2>
          {orderRef && (
            <p className="text-sm text-muted">
              {fa ? "شمارهٔ سفارش" : "Order number"} <bdi>#{orderRef}</bdi>
            </p>
          )}
          <form onSubmit={create} className={styles.stack} aria-busy={busy}>
            <label className="grid gap-2 text-sm font-medium">
              <span>{t.subject}</span>
              <Input
                dir="auto"
                maxLength={200}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                disabled={busy}
                required
              />
            </label>
            {orderRef && !orderId && orderData && (
              <p role="alert">{orders.length ? (fa ? "سفارش موردنظر را انتخاب کنید." : "Choose the order.") : (fa ? "این سفارش در حسابتان پیدا نشد. از صفحهٔ سفارش دوباره وارد پشتیبانی شوید." : "Order not found in your account.")}</p>
            )}
            {orders.length > 0 && (
              <label className="grid gap-2 text-sm font-medium">
                <span>{fa ? "سفارش مرتبط (اختیاری)" : "Related order (optional)"}</span>
                <select
                  className={styles.select}
                  value={orderId}
                  onChange={(event) => setOrderChoice(event.target.value)}
                  disabled={busy}
                >
                  <option value="" disabled={Boolean(orderRef)}>{orderRef ? (fa ? "انتخاب سفارش" : "Select order") : (fa ? "بدون سفارش" : "No order")}</option>
                  {orders.map((order) => (
                    <option key={order.id} value={order.id}>
                      {`#${order.id.slice(-8)}${order.firstProductName ? ` · ${order.firstProductName}` : ""} · ${formatDate(order.createdAt, locale)}`}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="grid gap-2 text-sm font-medium">
              <span>{t.message}</span>
              <textarea
                dir="auto"
                className={styles.textarea}
                maxLength={5000}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                rows={5}
                aria-describedby="ticket-safety"
                disabled={busy}
                required={!image}
              />
            </label>
            <ImagePicker
              id="ticket-image"
              file={image}
              onChange={setImage}
              disabled={busy}
              locale={locale}
            />
            {imageError && (
              <p role="alert" className="text-sm text-danger">
                {imageError}
              </p>
            )}
            <p id="ticket-safety" className="text-sm text-muted">
              {fa
                ? "رمز حساب، کد تأیید یا اطلاعات کارت بانکی را در تیکت ننویس."
                : "Keep passwords, verification codes and card details out of support messages."}
            </p>
            {message && (
              <p role="alert" className="text-sm text-danger">
                {message}
              </p>
            )}
            <Button type="submit" disabled={busy || !ready}>
              {!busy && (
                <Image src="/icons/support/send.svg" alt="" width={18} height={18} unoptimized />
              )}
              {busy ? <Spinner /> : t.send}
            </Button>
          </form>
        </section>
      </div>
    </AccountFrame>
  );
}
