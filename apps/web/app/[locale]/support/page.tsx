import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDictionary } from "../dictionaries";
import { isLocale } from "@/lib/i18n";
import { RequireAuth } from "@/components/require-auth";
import { TicketList } from "@/components/tickets/ticket-list";
import { GuestTicketForm } from "@/components/tickets/guest-ticket-form";
import { Container } from "@/components/ui/container";
import { PRIVATE_PAGE_METADATA } from "@/lib/page-metadata";
import { getSiteSettings, mailtoHref, supportEmail, telegramSupportHref } from "@/lib/settings";
import Link from "next/link";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  return {
    ...PRIVATE_PAGE_METADATA,
    title: locale === "fa" ? "پشتیبانی" : "Support",
  };
}

export default async function SupportPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ order?: string | string[] }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const [dict, settings] = await Promise.all([getDictionary(locale), getSiteSettings()]);
  const { order } = await searchParams;
  const orderRef = typeof order === "string" && /^[a-z0-9]{8}$/i.test(order) ? order : undefined;
  const fa = locale === "fa";
  const telegram = telegramSupportHref(settings);
  const email = supportEmail(settings);
  const next = `/${locale}/support${orderRef ? `?order=${orderRef}#new-ticket` : ""}`;

  return (
    <RequireAuth
      locale={locale}
      signedOut={
        <Container className="max-w-2xl space-y-5 py-10">
          <h1 className="text-3xl font-bold">{fa ? "پشتیبانی اوستا" : "Oosta support"}</h1>
          <p className="text-muted">
            {fa
              ? "برای پرسش عمومی تیکت بفرست. برای دیدن سفارش‌ها و تیکت‌های حساب وارد شو."
              : "Send a ticket for general questions. Sign in to see your orders and account tickets."}
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-surface px-4 py-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted">
                {fa ? "ایمیل پشتیبانی:" : "Support email:"}
              </span>
              <a
                href={mailtoHref(email)}
                dir="ltr"
                className="font-semibold text-primary underline underline-offset-4"
              >
                {email}
              </a>
            </div>
            <span className="text-muted">
              {fa ? "همه‌روزه ۹ تا ۲۱ به وقت تهران" : "Daily 09:00–21:00 Tehran time"}
            </span>
          </div>
          <GuestTicketForm locale={locale} />
          <div className="flex flex-wrap gap-3">
            <a
              href={telegram}
              target="_blank"
              rel="noopener noreferrer"
              className="oosta-button inline-flex min-h-11 items-center px-4"
              data-button-variant="outline"
            >
              {fa ? "پشتیبانی تلگرام" : "Telegram support"}
            </a>
            <Link
              href={`/${locale}/login?next=${encodeURIComponent(next)}`}
              className="oosta-button inline-flex min-h-11 items-center px-4"
              data-button-variant="outline"
            >
              {fa ? "ورود برای پیگیری سفارش" : "Sign in for order support"}
            </Link>
          </div>
        </Container>
      }
    >
      <TicketList key={orderRef ?? "general"} locale={locale} dict={dict} orderRef={orderRef} />
    </RequireAuth>
  );
}
