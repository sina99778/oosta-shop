"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { api, ApiError } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { formatDate } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { Locale } from "@/lib/i18n";
import styles from "./account.module.css";

type Status = {
  available: boolean;
  link: { username: string | null; notify: boolean; linkedAt: string } | null;
};

// Links this account to the customer's Telegram chat with the Oosta bot, for
// order and support notifications and "my orders" inside the bot.
export function AccountTelegram({ locale }: { locale: Locale }) {
  const fa = locale === "fa";
  const { token } = useAuth();
  const { data, loading, error, refetch } = useApi<Status>(
    token ? "/auth/telegram" : null,
    token ?? undefined,
  );
  const [busy, setBusy] = useState<"link" | "notify" | "unlink" | null>(null);
  const [pending, setPending] = useState<{ url: string; expiresAt: string } | null>(null);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const link = data?.link ?? null;

  // While a link code is open, check every few seconds whether the bot used it.
  useEffect(() => {
    if (!pending || link) return;
    const timer = setInterval(() => {
      if (Date.now() > Date.parse(pending.expiresAt)) setPending(null);
      else refetch();
    }, 4000);
    return () => clearInterval(timer);
  }, [pending, link, refetch]);

  const failure = (cause: unknown) =>
    cause instanceof ApiError && cause.code === "RATE_LIMITED"
      ? fa
        ? "تلاش‌ها زیاد بود؛ کمی بعد دوباره امتحان کنید."
        : "Too many attempts. Please try again later."
      : cause instanceof ApiError && cause.code === "TELEGRAM_UNAVAILABLE"
        ? fa
          ? "ربات تلگرام الان در دسترس نیست؛ کمی بعد دوباره امتحان کنید."
          : "The Telegram bot is unavailable right now. Please try again later."
        : fa
          ? "انجام نشد. دوباره تلاش کنید."
          : "That didn't work. Please try again.";

  async function start() {
    if (busy || !token) return;
    setBusy("link");
    setMessage(null);
    try {
      setPending(
        await api.post<{ url: string; expiresAt: string }>("/auth/telegram/link", {}, token),
      );
    } catch (cause) {
      setMessage({ tone: "error", text: failure(cause) });
    } finally {
      setBusy(null);
    }
  }

  async function toggle() {
    if (busy || !token || !link) return;
    setBusy("notify");
    setMessage(null);
    try {
      await api.patch("/auth/telegram", { notify: !link.notify }, token);
      refetch();
    } catch (cause) {
      setMessage({ tone: "error", text: failure(cause) });
    } finally {
      setBusy(null);
    }
  }

  async function disconnect() {
    if (busy || !token) return;
    setBusy("unlink");
    setMessage(null);
    try {
      await api.del("/auth/telegram", token);
      setPending(null);
      setMessage({
        tone: "ok",
        text: fa ? "اتصال تلگرام قطع شد." : "Telegram has been disconnected.",
      });
      refetch();
    } catch (cause) {
      setMessage({ tone: "error", text: failure(cause) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className={styles.panel} aria-labelledby="telegram-title">
      <h2 id="telegram-title" className="text-lg font-bold">
        {fa ? "اتصال به تلگرام" : "Telegram"}
      </h2>
      <p className="mt-1 text-sm text-muted">
        {fa
          ? "خبر تحویل سفارش، نتیجهٔ رسید و پاسخ پشتیبانی را در ربات اوستا بگیر و سفارش‌هایت را همان‌جا ببین."
          : "Get order, receipt and support updates from the Oosta bot and see your orders there."}
      </p>

      {loading && !data ? (
        <p className="mt-4 text-sm text-muted">{fa ? "در حال بارگذاری…" : "Loading…"}</p>
      ) : error ? (
        <p role="alert" className="mt-4 text-sm text-danger">
          {fa ? "وضعیت تلگرام دریافت نشد." : "Couldn't load your Telegram status."}{" "}
          <button type="button" className="underline" onClick={refetch}>
            {fa ? "تلاش دوباره" : "Retry"}
          </button>
        </p>
      ) : link ? (
        <div className="mt-4 space-y-3">
          <p className="text-sm">
            {fa ? "وصل به " : "Connected to "}
            <bdi dir="ltr">{link.username ? "@" + link.username : fa ? "تلگرام" : "Telegram"}</bdi>
            {" · "}
            <span className="text-muted">
              {fa ? "از " : "since "}
              {formatDate(link.linkedAt, locale)}
            </span>
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void toggle()}
              disabled={busy !== null}
            >
              {busy === "notify" ? <Spinner /> : null}
              {link.notify
                ? fa
                  ? "خاموش کردن اعلان‌های تلگرام"
                  : "Turn off Telegram notifications"
                : fa
                  ? "روشن کردن اعلان‌های تلگرام"
                  : "Turn on Telegram notifications"}
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={() => void disconnect()}
              disabled={busy !== null}
            >
              {busy === "unlink" ? <Spinner /> : null}
              {fa ? "قطع اتصال" : "Disconnect"}
            </Button>
          </div>
        </div>
      ) : !data?.available ? (
        <p className="mt-4 text-sm text-muted">
          {fa ? "ربات تلگرام فعلاً در دسترس نیست." : "The Telegram bot is not available right now."}
        </p>
      ) : pending ? (
        <div className="mt-4 space-y-3">
          <a
            href={pending.url}
            target="_blank"
            rel="noopener noreferrer"
            className="oosta-button inline-flex h-11 items-center justify-center gap-2 px-5 text-sm"
            data-button-variant="primary"
          >
            {fa ? "باز کردن ربات اوستا در تلگرام" : "Open the Oosta bot in Telegram"}
          </a>
          <p className="text-sm text-muted">
            {fa
              ? "در تلگرام «Start» را بزن تا حساب وصل شود. این لینک یک‌بار مصرف است و ۱۵ دقیقه اعتبار دارد."
              : "Tap Start in Telegram to connect. This link works once and expires in 15 minutes."}
          </p>
        </div>
      ) : (
        <div className="mt-4">
          <Button type="button" onClick={() => void start()} disabled={busy !== null}>
            {busy === "link" ? <Spinner /> : null}
            {fa ? "اتصال به تلگرام" : "Connect Telegram"}
          </Button>
        </div>
      )}
      {message && (
        <p
          role={message.tone === "error" ? "alert" : "status"}
          className={
            message.tone === "error" ? "mt-3 text-sm text-danger" : "mt-3 text-sm text-success"
          }
        >
          {message.text}
        </p>
      )}
    </section>
  );
}
