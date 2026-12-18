"use client";

import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/use-api";
import type { Locale } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { downloadCsv } from "@/lib/csv-export";
import styles from "./admin.module.css";

type Totals = { views: number; visitors: number };
type Stats = {
  today: Totals;
  week: Totals;
  month: Totals;
  daily: Array<Totals & { day: string }>;
  countriesMonth: Array<{ country: string; views: number }>;
  stepsWeek: Array<{ step: string; count: number }>;
};

const steps = [
  ["product_viewed", "مشاهدهٔ محصول", "Product viewed"],
  ["plan_selected", "انتخاب پلن", "Plan selected"],
  ["add_to_cart", "افزودن به سبد", "Added to cart"],
  ["cart_viewed", "مشاهدهٔ سبد خرید", "Cart viewed"],
  ["signup_completed", "تکمیل ثبت‌نام", "Signup completed"],
  ["cart_invoice_reviewed", "بازبینی فاکتور", "Invoice reviewed"],
  ["payment_method_selected", "انتخاب روش پرداخت", "Payment method selected"],
  ["cart_payment_started", "شروع پرداخت", "Payment started"],
  ["payment_succeeded", "پرداخت موفق", "Payment succeeded"],
] as const;

export function AdminVisits({ locale }: { locale: Locale }) {
  const fa = locale === "fa";
  const { token } = useAuth();
  const { data, loading, error, refetch } = useApi<{ stats: Stats }>(
    token ? "/admin/visits" : null,
    token ?? undefined,
  );
  const stats = data?.stats;
  const number = new Intl.NumberFormat(fa ? "fa-IR" : "en-US");
  const date = new Intl.DateTimeFormat(fa ? "fa-IR" : "en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  const countries = new Intl.DisplayNames([locale], { type: "region" });
  const peak = Math.max(1, ...(stats?.daily.map((day) => day.views) ?? []));
  const topFunnelCount = Math.max(1, ...(stats?.stepsWeek.map((step) => step.count) ?? [0]));
  const empty = fa ? "هنوز داده‌ای ثبت نشده است." : "No data recorded yet.";
  return (
    <section className={styles.dashboard}>
      <header className={styles.dashboardHeader}>
        <div>
          <h1>{fa ? "بازدید سایت" : "Site traffic"}</h1>
          <p className={styles.today}>
            {fa ? "آمار فروشگاه بر اساس روز تهران" : "Storefront statistics by Tehran calendar day"}
          </p>
        </div>
        <div className={styles.headerActions}>
          <Button
            type="button"
            variant="outline"
            disabled={!stats?.daily.length}
            onClick={() => {
              if (!stats?.daily.length) return;
              downloadCsv(
                "oosta-traffic.csv",
                ["Day", "Views", "Visitors"],
                stats.daily.map((d) => [d.day, d.views, d.visitors]),
              );
            }}
          >
            {fa ? "خروجی CSV" : "Export CSV"}
          </Button>
          <Button type="button" variant="outline" onClick={refetch} disabled={loading}>
            {fa ? "به‌روزرسانی" : "Refresh"}
          </Button>
        </div>
      </header>
      {loading && <p role="status">{fa ? "در حال دریافت آمار…" : "Loading traffic…"}</p>}
      {error && <p role="alert">{fa ? "دریافت آمار ناموفق بود." : "Could not load traffic."}</p>}
      {stats && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            {(
              [
                [fa ? "امروز" : "Today", stats.today],
                [fa ? "۷ روز اخیر" : "Last 7 days", stats.week],
                [fa ? "۳۰ روز اخیر" : "Last 30 days", stats.month],
              ] as const
            ).map(([label, item]) => (
              <Card key={label}>
                <h2 className="text-sm text-muted">{label}</h2>
                <p className="my-2 text-3xl font-bold">{number.format(item.views)}</p>
                <p className="text-sm text-muted">
                  {fa ? "بازدید صفحه" : "Page views"} · {number.format(item.visitors)}{" "}
                  {fa ? "بازدیدکنندهٔ روزانه" : "daily visitors"}
                </p>
              </Card>
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <h2 className="mb-4 font-semibold">{fa ? "روند ۷ روز اخیر" : "7-day trend"}</h2>
              {stats.daily.length === 0 && <p className="text-muted">{empty}</p>}
              <ul className="grid gap-3">
                {[...stats.daily].reverse().map((day) => (
                  <li
                    key={day.day}
                    className="grid grid-cols-[5rem_1fr_auto] items-center gap-3 text-sm"
                  >
                    <time dateTime={day.day}>{date.format(new Date(day.day))}</time>
                    <span className="h-2 overflow-hidden rounded-full bg-border" aria-hidden="true">
                      <span
                        className="block h-full rounded-full bg-primary"
                        style={{ width: `${(day.views / peak) * 100}%` }}
                      />
                    </span>
                    <span>{number.format(day.views)}</span>
                  </li>
                ))}
              </ul>
            </Card>
            {stats.countriesMonth.length > 0 && (
              <Card>
                <h2 className="mb-4 font-semibold">
                  {fa ? "بازدید به تفکیک کشور" : "Views by country"}
                </h2>
                <dl className="grid gap-2 text-sm">
                  {stats.countriesMonth.map(({ country, views }) => (
                    <div key={country} className="flex justify-between gap-3">
                      <dt>
                        {/^[A-Z]{2}$/.test(country)
                          ? countries.of(country)
                          : fa
                            ? "نامشخص"
                            : "Unknown"}
                      </dt>
                      <dd>{number.format(views)}</dd>
                    </div>
                  ))}
                </dl>
              </Card>
            )}
          </div>
          <Card>
            <h2 className="mb-4 font-semibold">
              {fa ? "قیف تبدیل خریداران در ۷ روز اخیر" : "Shopping conversion funnel in the last 7 days"}
            </h2>
            <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
              {steps.map(([key, persian, english]) => {
                const count = stats.stepsWeek.find((step) => step.step === key)?.count ?? 0;
                const pct = Math.round((count / topFunnelCount) * 100);
                return (
                  <div key={key} className="grid gap-1.5 rounded-xl border border-border p-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <dt className="text-muted text-xs font-semibold">{fa ? persian : english}</dt>
                      <small className="text-xs text-muted">{number.format(pct)}%</small>
                    </div>
                    <dd className="text-xl font-bold">{number.format(count)}</dd>
                    <div className={styles.gatewayBar} aria-hidden="true">
                      <span style={{ width: `${Math.max(count > 0 ? 4 : 0, pct)}%` }} />
                    </div>
                  </div>
                );
              })}
            </dl>
          </Card>
          <p className="text-xs text-muted">
            {fa
              ? "بازدید یک نفر در روزهای مختلف، در آمار هر روز جداگانه شمرده می‌شود."
              : "Visitors who return on different days are counted once per day."}
          </p>
        </>
      )}
    </section>
  );
}
