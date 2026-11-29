"use client";

import Link from "next/link";
import { useState } from "react";
import type { FormEvent } from "react";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/use-api";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { formatDate } from "@/lib/format";
import type { Locale } from "@/lib/i18n";
import type { AdminTicketDetail } from "@/lib/types";
import type { Dictionary } from "@/app/[locale]/dictionaries";
import { TicketAttachment } from "@/components/tickets/ticket-attachment";
import styles from "./admin.module.css";

function tone(s: string): "success" | "muted" | "primary" {
  if (s === "ANSWERED") return "success";
  if (s === "OPEN") return "primary";
  return "muted";
}

export function AdminTicketDetailView({
  locale,
  ticketId,
  dict,
}: {
  locale: Locale;
  ticketId: string;
  dict: Dictionary;
}) {
  const { token } = useAuth();
  const fa = locale === "fa";
  const t = dict.admin.tickets;
  const statusMap = t.status as Record<string, string>;
  const [reload, setReload] = useState(0);
  const { data, loading, error } = useApi<{ ticket: AdminTicketDetail }>(
    token ? `/admin/tickets/${ticketId}?_r=${reload}` : null,
    token ?? undefined,
  );

  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  async function reply(e: FormEvent) {
    e.preventDefault();
    if (!token || !body.trim()) return;
    setBusy(true);
    setActionError(null);
    try {
      await api.post(`/admin/tickets/${ticketId}/messages`, { body }, token);
      setBody("");
      setReload((r) => r + 1);
    } catch {
      setActionError(dict.common.somethingWrong);
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(status: "OPEN" | "CLOSED") {
    if (!token) return;
    setActionError(null);
    try {
      await api.post(`/admin/tickets/${ticketId}/status`, { status }, token);
      setReload((r) => r + 1);
    } catch {
      setActionError(dict.common.somethingWrong);
    }
  }

  if (loading) {
    return (
      <div className={styles.dashboard} role="status">
        <Spinner className="size-6" />
        <span className="sr-only">{dict.common.loading}</span>
      </div>
    );
  }
  if (error || !data) {
    return (
      <div className={styles.dashboard}>
        <p className={styles.panel}>{dict.common.somethingWrong}</p>
      </div>
    );
  }
  const ticket = data.ticket;
  const name = ticket.user?.name ?? (fa ? "مهمان" : "Guest");
  const guestReplyHref = ticket.guestEmail
    ? `mailto:${encodeURIComponent(ticket.guestEmail)}?subject=${encodeURIComponent(`Oosta · #${ticket.id.slice(-8)}`)}`
    : null;

  return (
    <div className={styles.dashboard}>
      <header className={styles.dashboardHeader}>
        <div>
          <Link href={`/${locale}/admin/tickets`} className={styles.backLink}>
            {fa ? "→" : "←"} {t.title}
          </Link>
          <h1 dir="auto">{ticket.subject}</h1>
          <p className={styles.today}>
            {fa ? "تیکت" : "Ticket"} <bdi>#{ticket.id.slice(-8)}</bdi> · <bdi>{name}</bdi>
            {ticket.order && (
              <>
                {" "}
                · <bdi>#{ticket.order.id.slice(-8)}</bdi>
              </>
            )}
          </p>
        </div>
        <div className={styles.headerActions}>
          {ticket.order && (
            <Link
              className={styles.secondaryLink}
              href={`/${locale}/admin/orders/${encodeURIComponent(ticket.order.id)}`}
            >
              {fa ? "مشاهدهٔ سفارش" : "View order"}
            </Link>
          )}
          {ticket.status === "CLOSED" ? (
            <Button variant="outline" onClick={() => setStatus("OPEN")}>
              {t.reopen}
            </Button>
          ) : (
            <Button variant="outline" onClick={() => setStatus("CLOSED")}>
              {t.close}
            </Button>
          )}
        </div>
      </header>

      <div className={styles.ticketGrid}>
        <section className={styles.panel} aria-labelledby="ticket-customer">
          <h2 id="ticket-customer" className={styles.panelTitle}>
            {t.customer}
          </h2>
          <dl className={styles.factList}>
            <div>
              <dt>{fa ? "نام" : "Name"}</dt>
              <dd dir="auto">{name}</dd>
            </div>
            <div>
              <dt>{fa ? "راه تماس" : "Contact"}</dt>
              <dd>
                <bdi>{ticket.guestEmail ?? ticket.user?.email ?? ticket.user?.phone ?? "—"}</bdi>
              </dd>
            </div>
            {ticket.customer && (
              <>
                <div>
                  <dt>{fa ? "سفارش‌ها" : "Orders"}</dt>
                  <dd>{ticket.customer.orderCount.toLocaleString(locale)}</dd>
                </div>
                <div>
                  <dt>{fa ? "عضو از" : "Member since"}</dt>
                  <dd>{formatDate(ticket.customer.memberSince, locale)}</dd>
                </div>
              </>
            )}
          </dl>
          <Badge tone={tone(ticket.status)} className="mt-3">
            {statusMap[ticket.status] ?? ticket.status}
          </Badge>
        </section>

        <section className={styles.conversation} aria-label={fa ? "گفت‌وگو" : "Conversation"}>
          <ol className={styles.messages}>
            {ticket.messages.map((m) => (
              <li key={m.id} data-staff={m.isStaff || undefined}>
                <div className={styles.messageHead}>
                  <strong>{m.isStaff ? t.staff : t.you}</strong>
                  <time dateTime={m.createdAt}>{formatDate(m.createdAt, locale)}</time>
                </div>
                {m.body && <p className="whitespace-pre-line">{m.body}</p>}
                {m.attachment && token && (
                  <TicketAttachment
                    path={`/admin/tickets/${encodeURIComponent(ticket.id)}/messages/${encodeURIComponent(m.id)}/attachment`}
                    token={token}
                    name={m.attachment.name}
                    size={m.attachment.size}
                    locale={locale}
                  />
                )}
              </li>
            ))}
          </ol>

          {actionError && (
            <p role="alert" className="text-sm text-danger">
              {actionError}
            </p>
          )}
          {guestReplyHref ? (
            <div className={styles.replyBox}>
              <a href={guestReplyHref} className={styles.secondaryLink}>
                {fa ? "پاسخ از طریق ایمیل" : "Reply by email"}
              </a>
              <p className="text-sm text-muted">
                {fa
                  ? "ایمیل مهمان تأیید نشده است. اطلاعات سفارش یا حساب را از این مسیر نفرست."
                  : "The guest email is unverified. Keep order and account details out of the reply."}
              </p>
            </div>
          ) : (
            <form onSubmit={reply} className={styles.replyBox}>
              <textarea
                aria-label={t.writeReply}
                maxLength={5000}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                rows={3}
                placeholder={t.writeReply}
              />
              <Button type="submit" disabled={busy || !body.trim()}>
                {busy ? <Spinner /> : t.reply}
              </Button>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
