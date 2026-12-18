"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import type { ProductSummary, PublicFxRates } from "@/lib/types";
import { getOffer, uses, csvCell, type HistoryDay } from "@/lib/ai-guide";
import { parseMoney } from "@/lib/money-input";
import s from "./ai-guide.module.css";

export function AiGuide({
  products,
  fa,
  finder,
  rates,
  history,
  observed,
}: {
  products: ProductSummary[];
  fa: boolean;
  finder: boolean;
  rates: PublicFxRates | null;
  history: HistoryDay[];
  observed: string;
}) {
  const t = (a: string, b: string) => (fa ? a : b);
  const root = t("/fa", "/en");
  const fmt = new Intl.NumberFormat(t("fa-IR", "en-US"), { maximumFractionDigits: 2 });
  const n = (v: number | null) => (v == null ? "—" : fmt.format(v));
  const [now, setNow] = useState(Date.parse(observed));
  const [task, setTask] = useState(0),
    [budget, setBudget] = useState(""),
    [online, setOnline] = useState(false),
    [noCard, setNoCard] = useState(false),
    [sort, setSort] = useState("total");
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const clock = setInterval(tick, 10000);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(clock);
      window.removeEventListener("focus", tick);
    };
  }, []);
  const usd = rates?.available ? rates.currencies.USD : null;
  const limit = budget.trim() ? parseMoney(budget, true) : Infinity;
  const match: readonly string[] = uses[task][2];
  const rows = products
    .map((p) => ({ p, ...getOffer(p, now) }))
    .filter(
      ({ p, total }) =>
        (!finder || (match.includes(p.slug) && total != null && total <= limit)) &&
        (!online ||
          (p.onlineCheckoutAvailable && p.priceDelivery !== "INQUIRY" && total != null)) &&
        (!noCard || !p.priceNeedsCard),
    )
    .sort(
      (a, b) =>
        (sort === "monthly" ? (a.monthly ?? Infinity) : (a.total ?? Infinity)) -
        (sort === "monthly" ? (b.monthly ?? Infinity) : (b.total ?? Infinity)),
    );
  const href = (p: ProductSummary) =>
    root +
    "/products/" +
    p.slug +
    (p.pricePlanId ? "?plan=" + encodeURIComponent(p.pricePlanId) : "");
  function download() {
    const data = [
      [
        "Observed UTC",
        "Product",
        "Days",
        "Total IRT",
        "30 day equivalent IRT",
        "Approx USD",
        "Type",
        "URL",
      ],
      ...rows.map(({ p }) => {
        const { total, monthly, estimate } = getOffer(p, Date.now());
        return [
          observed,
          p.name,
          p.priceDurationDays ?? "",
          total ?? "",
          monthly ?? "",
          usd && total ? (total / usd.toman).toFixed(2) : "",
          !total ? "unquoted" : estimate ? "estimate" : "listed",
          "https://oostaai.store" + href(p),
        ];
      }),
    ];
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob(
        ["\uFEFF" + data.map((r) => r.map((v) => csvCell(String(v))).join(",")).join("\r\n")],
        { type: "text/csv;charset=utf-8" },
      ),
    );
    link.download = "oosta-prices-" + observed.slice(0, 10) + ".csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  const date = (iso: string) =>
    new Intl.DateTimeFormat(t("fa-IR", "en-GB"), {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Tehran",
    }).format(new Date(iso));
  return (
    <main className={s.wrap}>
      <header>
        <Link href={root + "/products?category=ai-tools"}>
          {t("اوستا / ابزارهای هوش مصنوعی", "Oosta / AI tools")}
        </Link>
        <h1>
          {finder
            ? t("کدام اشتراک برای من مناسب است؟", "Which subscription fits my needs?")
            : t("قیمت اشتراک‌های هوش مصنوعی", "AI subscription prices")}
        </h1>
        <p>
          {finder
            ? t(
                "کار اصلی و بودجه‌ات را مشخص کن تا گزینه‌های متناسب را به ترتیب هزینه ببینی.",
                "Pick a task and budget to compare suitable offers.",
              )
            : t(
                "قیمت شروع در اوستا به تومان، برای کل دورهٔ هر پلن",
                "Starting prices at Oosta in tomans for the full plan term",
              )}
        </p>
        <div className={s.bar}>
          <Link href={root + (finder ? "/ai-prices" : "/ai-finder")}>
            {finder
              ? t("جدول کامل قیمت‌ها", "All prices")
              : t("انتخاب بر اساس بودجه", "Find by budget")}
          </Link>
          <small>
            {t("زمان دریافت به وقت تهران", "Observed in Tehran")} · {date(observed)}
          </small>
        </div>
      </header>
      {finder && (
        <fieldset>
          <legend>{t("کاربرد اصلی", "Main task")}</legend>
          <div className={s.bar}>
            {uses.map(([a, b], i) => (
              <button type="button" aria-pressed={i === task} key={b} onClick={() => setTask(i)}>
                {t(a, b)}
              </button>
            ))}
          </div>
          <label>
            {t("سقف پرداخت کل دوره به تومان", "Full-term budget in tomans")}{" "}
            <input
              inputMode="numeric"
              placeholder={t("اختیاری", "Optional")}
              value={budget}
              maxLength={18}
              onChange={(e) => setBudget(e.target.value)}
            />
          </label>
          {Number.isNaN(limit) && (
            <p role="alert">
              {t(
                "مبلغ را به تومان، عدد صحیح و تا ۵۰۰ میلیون وارد کن.",
                "Enter a positive integer up to 500 million tomans.",
              )}
            </p>
          )}
        </fieldset>
      )}
      <div className={s.bar}>
        <label>
          <input type="checkbox" checked={online} onChange={(e) => setOnline(e.target.checked)} />{" "}
          {t("فقط خرید آنلاین", "Online checkout")}
        </label>
        <label>
          <input type="checkbox" checked={noCard} onChange={(e) => setNoCard(e.target.checked)} />{" "}
          {t("حذف موارد دارای شرط کارت", "Hide card-required plans")}
        </label>
        <select
          aria-label={t("مرتب‌سازی", "Sort")}
          value={sort}
          onChange={(e) => setSort(e.target.value)}
        >
          <option value="total">{t("کمترین هزینه کل", "Lowest total")}</option>
          <option value="monthly">{t("کمترین معادل ۳۰ روز", "Lowest 30-day rate")}</option>
        </select>
        {!finder && (
          <button disabled={!rows.length} onClick={download}>
            {t("دریافت جدول", "Download")} CSV ↓
          </button>
        )}
      </div>
      <p role="status">
        {n(rows.length)} {t("گزینه", "options")} ·{" "}
        {t("مبلغ نهایی در فاکتور مشخص می‌شود.", "Final amount is confirmed at checkout.")}{" "}
        <a href={root + (finder ? "/ai-finder" : "/ai-prices")}>{t("تازه‌سازی", "Refresh")}</a>
      </p>
      {!rows.length && (
        <p>
          {t(
            "اگر مبلغی ثبت نشده، بودجه یا فیلترها را تغییر بده یا فهرست کامل را ببین.",
            "Adjust filters or browse the full catalog.",
          )}{" "}
          <Link href={root + "/products"}>{t("همهٔ محصولات", "All products")}</Link>
        </p>
      )}
      {rows.map(({ p, total, monthly, estimate }) => {
        const points = history.flatMap((h) =>
          h.prices
            .filter((v) => v.plan === p.pricePlanId)
            .map((v) => ({ day: h.day, value: v.toman })),
        );
        const max = Math.max(1, ...points.map((h) => h.value));
        return (
          <article key={p.id}>
            <div>
              <h2>
                <bdi>{p.name}</bdi>
              </h2>
              <small>
                {p.priceDurationDays
                  ? n(p.priceDurationDays) + t(" روز", " days")
                  : t("مدت در جزئیات", "See duration")}{" "}
                {p.priceNeedsCard && t(" · نیاز به کارت", " · Card required")}{" "}
                {p.priceDelivery === "INQUIRY" && t(" · هماهنگی", " · Inquiry")}
              </small>
            </div>
            <div>
              <small>
                {total
                  ? estimate
                    ? t("برآورد کل", "Est. total")
                    : t("کل دوره", "Total")
                  : p.inStock
                    ? t("استعلام قیمت", "Request price")
                    : t("ناموجود", "Unavailable")}
              </small>
              <strong>{n(total)}</strong>
              {usd && total ? <small dir="ltr">≈ {n(total / usd.toman)} USD</small> : null}
            </div>
            <div>
              <small>{t("معادل ۳۰ روز", "30 days equiv.")}</small>
              <strong>{n(monthly)}</strong>
            </div>
            <Link className={s.action} href={href(p)}>
              {p.priceDelivery === "INQUIRY" ? t("استعلام", "Inquire") : t("بررسی پلن", "Details")}
            </Link>
            {!finder && points.length >= 2 && (
              <details>
                <summary>
                  {t("روند قیمت همین پلن به تومان", "Plan price history in tomans")}
                </summary>
                {points.map((x) => (
                  <div key={x.day} className={s.plot}>
                    <bdi>{x.day}</bdi>
                    <span>
                      <i style={{ width: (100 * x.value) / max + "%" }} />
                    </span>
                    {n(x.value)}
                  </div>
                ))}
              </details>
            )}
          </article>
        );
      })}
      <aside id="method" className="scroll-mt-24">
        <h2>{t("روش مقایسه", "Method")}</h2>
        {!finder && (
          <>
            <p>
              {t(
                "مثال فرضی برای دو حساب با دسترسی یکسان، پلن ۳۰ روزه با قیمت ۶۰۰ هزار تومان و پلن ۹۰ روزه با قیمت یک میلیون و ۵۰۰ هزار تومان را در نظر بگیرید. هزینهٔ هر ۳۰ روز پلن دوم ۵۰۰ هزار تومان است. اگر فقط یک ماه به ابزار نیاز دارید، با خرید پلن اول ۹۰۰ هزار تومان کمتر می‌پردازید.",
                "Example with equal access. A 30-day plan costs 600,000 tomans and a 90-day plan costs 1,500,000. The longer plan costs 500,000 per 30 days. For a one-month project, the shorter plan saves 900,000 up front.",
              )}
            </p>
            <p>
              {t("برای ارجاع به این جدول در مقاله", "Suggested citation")} —{" "}
              <a href={root + "/ai-prices#method"}>
                {t("جدول مقایسهٔ اشتراک‌های هوش مصنوعی اوستا", "Oosta AI subscription price comparison")}
              </a>
              {" · "}{date(observed)}.{" "}
              {t("این ارقام مربوط به فروشگاه اوستاست. برای ثبت قیمت‌های همین تاریخ، فایل CSV را ذخیره کنید.",
                "Prices reflect Oosta listings. Save the CSV for a dated snapshot.")}
            </p>
          </>
        )}
        <p>
          {t(
            "برای هر محصول، پیشنهاد آغازین کاتالوگ اوستا نمایش داده می‌شود. معادل ۳۰ روز از تقسیم مبلغ بر تعداد روز و ضرب در ۳۰ به دست می‌آید و امکان خرید ماهانه را تضمین نمی‌کند. قیمت‌های تخمینی ممکن است تغییر کنند.",
            "One starting offer per product. The 30-day equivalent is the full price divided by days and multiplied by 30. It is not a monthly offer. Estimates can change.",
          )}
        </p>
        <p>
          {finder
            ? t(
                "تطابق با کاربرد بر اساس دسته‌بندی تحریریه است. فقط پیشنهادهای قیمت‌دار نمایش داده می‌شوند. پیش از پرداخت قابلیت‌های پلن را بررسی کن.",
                "Editorial matching includes only priced offers. Check plan features before buying.",
              )
            : t(
                "نمودار پس از دو مشاهدهٔ روزانه از همان پلن ظاهر می‌شود. تا ۳۱ نوبت آخر نگهداری می‌شود.",
                "Charts appear after two daily observations of the same plan. Up to 31 snapshots are retained.",
              )}
        </p>
        {usd && (
          <p>
            {t("دلار تقریبی با نرخ", "Approximate USD at")} {n(usd.toman)}{" "}
            {t("تومان، بدون کارمزد تبدیل", "tomans, excluding conversion fees")} ·{" "}
            {date(usd.updatedAt)}
          </p>
        )}
        <Link href={root + "/currency-payment"}>
          {t("محاسبه هزینه پرداخت ارزی", "Calculate currency fees")}
        </Link>
      </aside>
    </main>
  );
}
