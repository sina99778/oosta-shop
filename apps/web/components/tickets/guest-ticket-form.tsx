"use client";

import Image from "next/image";
import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, ApiError } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import { useApi } from "@/lib/use-api";
import styles from "./support.module.css";

type Challenge = { id: string; image: string };

export function GuestTicketForm({ locale }: { locale: Locale }) {
  const fa = locale === "fa";
  const [revision, setRevision] = useState(0);
  const [answer, setAnswer] = useState("");
  const [ticket, setTicket] = useState<string>();
  const [errorText, setErrorText] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const attempt = useRef<{ content: string; id: string } | null>(null);
  const { data, error, loading } = useApi<Challenge>(
    ticket ? null : `/tickets/guest/captcha?v=${revision}`,
  );

  function refresh() {
    setAnswer("");
    setRevision((current) => current + 1);
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || !data || error || !/^\d{6}$/.test(answer)) return;
    sending.current = true;
    setBusy(true);
    setErrorText("");
    const form = new FormData(event.currentTarget);
    const message = {
      email: String(form.get("email") ?? "").trim(),
      subject: String(form.get("subject") ?? "").trim(),
      body: String(form.get("body") ?? "").trim(),
    };
    const content = JSON.stringify(message);
    if (attempt.current?.content !== content)
      attempt.current = { content, id: crypto.randomUUID() };
    try {
      const created = await api.post<{ id: string }>("/tickets/guest", {
        ...message,
        requestId: attempt.current.id,
        challengeId: data.id,
        answer,
      });
      setTicket(created.id.slice(-8));
    } catch (failure) {
      const code = failure instanceof ApiError ? failure.code : undefined;
      if (code === "RATE_LIMITED") {
        setErrorText(
          fa
            ? "تعداد تلاش‌ها زیاد است. چند دقیقه دیگر دوباره امتحان کن."
            : "Too many attempts. Try again in a few minutes.",
        );
        return;
      }
      setErrorText(
        code === "CAPTCHA_INVALID"
          ? fa
            ? "کد اشتباه بود یا منقضی شده بود. کد تصویر تازه را وارد کن."
            : "The code was incorrect or expired. Enter the code in the new image."
          : fa
            ? "ارسال تأیید نشد. کد تصویر تازه را وارد کن و دوباره تلاش کن."
            : "Submission could not be confirmed. Enter the new code to retry.",
      );
      refresh();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <section className={styles.guestPanel} aria-labelledby="guest-ticket-title">
      <h2 className="text-xl font-bold" id="guest-ticket-title">
        {fa ? "ثبت تیکت بدون حساب" : "Send a ticket as a guest"}
      </h2>
      {ticket ? (
        <div role="status" className="space-y-2">
          <p className="font-bold">
            {fa ? "تیکت ثبت شد" : "Ticket submitted"} <bdi>#{ticket}</bdi>
          </p>
          <p className="text-sm text-muted">
            {fa
              ? "شمارهٔ تیکت را نگه دار. پاسخ به ایمیلی که وارد کردی ارسال می‌شود."
              : "Keep your ticket number. Support replies to the email you entered."}
          </p>
        </div>
      ) : (
        <form onSubmit={send} className="grid gap-4">
          <label className="grid gap-1.5 text-sm font-medium">
            {fa ? "ایمیل برای دریافت پاسخ" : "Email for the reply"}
            <Input
              name="email"
              type="email"
              dir="ltr"
              autoComplete="email"
              required
              maxLength={254}
            />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            {fa ? "موضوع" : "Subject"}
            <Input name="subject" dir="auto" required maxLength={200} />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            {fa ? "پیام" : "Message"}
            <textarea
              name="body"
              dir="auto"
              required
              rows={5}
              maxLength={5000}
              className="w-full rounded-xl border border-border bg-surface p-3.5 focus:border-primary focus:outline-2 focus:outline-primary/30"
            />
          </label>
          <p className="text-sm text-muted">
            {fa
              ? "رمز عبور، کد تأیید و اطلاعات کارت بانکی را در پیام ننویس."
              : "Keep passwords, verification codes and card details out of your message."}
          </p>
          <fieldset className={styles.captcha}>
            <legend className="px-1 text-sm font-bold">
              {fa ? "کد امنیتی" : "Security check"}
            </legend>
            <div className="flex flex-wrap items-center gap-3">
              {data && !error && (
                <Image
                  unoptimized
                  src={`data:image/png;base64,${data.image}`}
                  width={196}
                  height={62}
                  className="max-w-full rounded-lg"
                  alt={fa ? "تصویر کد امنیتی شش‌رقمی" : "Six-digit security code image"}
                />
              )}
              <Button type="button" variant="outline" disabled={loading || busy} onClick={refresh}>
                {fa ? "تصویر تازه" : "New image"}
              </Button>
            </div>
            {loading && (
              <p role="status" className="text-sm text-muted">
                {fa ? "در حال دریافت تصویر…" : "Loading image…"}
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm text-danger">
                {fa
                  ? "دریافت تصویر ممکن نشد. تصویر تازه را امتحان کن."
                  : "Could not load an image. Request a new one."}
              </p>
            )}
            <label className="grid gap-1.5 text-sm font-medium">
              {fa ? "شش رقم تصویر را وارد کن" : "Enter the six digits in the image"}
              <Input
                dir="ltr"
                inputMode="numeric"
                autoComplete="off"
                required
                maxLength={6}
                value={answer}
                disabled={!data || Boolean(error) || busy}
                onChange={(event) =>
                  setAnswer(
                    event.target.value
                      .replace(/[۰-۹٠-٩]/g, (digit) => String(digit.charCodeAt(0) & 15))
                      .replace(/[^0-9]/g, ""),
                  )
                }
              />
            </label>
          </fieldset>
          {errorText && (
            <p role="alert" className="text-sm text-danger">
              {errorText}
            </p>
          )}
          <Button
            type="submit"
            className="w-fit"
            disabled={busy || !data || Boolean(error) || answer.length !== 6}
          >
            {busy ? (fa ? "در حال ارسال…" : "Sending…") : fa ? "ارسال تیکت" : "Send ticket"}
          </Button>
        </form>
      )}
    </section>
  );
}
