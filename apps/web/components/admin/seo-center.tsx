"use client";
import { useState, useMemo } from "react";
import Link from "next/link";
import { useApi } from "@/lib/use-api";
import { useAuth } from "@/lib/auth";
import {
  auditCatalog,
  readMetrics,
  totals,
  compareDays,
  type Overview,
  type SearchReport,
} from "@/lib/seo-center";
import styles from "./seo-center.module.css";
import {LinkPanel} from "./seo-links";
import {RankTracker} from "./rank-tracker";

const format = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 2 });
const n = (v: number) => format.format(v);
const labels: Record<string, string> = {
  thin: "متن کوتاه",
  missing: "اطلاعات ناقص",
  duplicate: "عنوان یا توضیح تکراری",
  link: "پیوند نامعتبر",
  orphan: "بدون راهنمای مرتبط",
};
const tabs = ["عملکرد جست‌وجو", "صفحات و فروش", "محصولات", "وضعیت ایندکس","رصد رتبه","بک‌لینک‌ها"];
const sc = "https://search.google.com/search-console/";
const site = "?resource_id=https%3A%2F%2Foostaai.store%2F";
export function SeoCenter({ locale }: { locale: string }) {
  const { token, user } = useAuth();
  const { data, error, refetch } = useApi<Overview>(
    token && user?.role === "ADMIN" ? "/admin/seo/overview" : null,
    token ?? undefined,
  );
  if (error)
    return (
      <p role="alert">
        گزارش دریافت نشد. <button onClick={refetch}>تلاش دوباره</button>
      </p>
    );
  if (!data || !token) return <p role="status">در حال دریافت گزارش…</p>;
  return <Report data={data} locale={locale} key={token} />;
}
function Report({ data, locale }: { data: Overview; locale: string }) {
  const [tab, setTab] = useState(0),
    [filter, setFilter] = useState(""),
    [query, setQuery] = useState("");
  const [imported, setImported] = useState<SearchReport | null>(null);
  const [message, setMessage] = useState("");
  const [windowDays, setWindowDays] = useState(7);
  const [order, setOrder] = useState<"clicks" | "impressions" | "position">("impressions");
  const [organic, setOrganic] = useState<{ key: string; orders: number; revenue: number }[]>([]);
  const report = imported ?? data.search;
  const products = useMemo(() => auditCatalog(data.products, data.posts, data.pages), [data]);
  const match = (s: string) => s.toLowerCase().includes(query.trim().toLowerCase());
  const items = products.filter(
    (p) => match(p.name + " " + p.slug) && (!filter || p.issues.includes(filter)),
  );
  const days = report?.days ?? [],
    summary = totals(days),
    delta = compareDays(days, windowDays);
  const max = Math.max(1, ...days.map((d) => d.clicks));
  const sales = new Map(data.sales.map((s) => [s.day, s]));
  const attributed = new Map(organic.map((s) => [s.key, s]));
  const rows = [...(tab === 0 ? (report?.queries ?? []) : (report?.pages ?? []))]
    .filter((r) => match(r.key))
    .sort((a, b) => (order === "position" ? a.position - b.position : b[order] - a[order]));
  const issues = (data.search?.issues ?? []).filter(
    (i) => (!filter || i.reason === filter) && match(i.path),
  );
  async function upload(files: File[]) {
    try {
      if (files.length !== 3 || files.some((f) => f.size > 1_000_000)) throw Error();
      const next: Partial<SearchReport> = {};
      for (const f of files) {
        const { kind, rows } = readMetrics(await f.text());
        next[kind] = rows;
      }
      if (!next.days || !next.queries || !next.pages) throw Error();
      setImported({ days: next.days, queries: next.queries, pages: next.pages });
      setMessage("گزارش در این پنجره بارگذاری شد. با بستن صفحه به گزارش سرور برمی‌گردید.");
    } catch {
      setMessage(
        "سه فایل معتبر Chart.csv و Queries.csv و Pages.csv از یک خروجی انگلیسی گوگل انتخاب کنید.",
      );
    }
  }
  async function loadOrganic(file: File) {
    try {
      if (file.size > 50000) throw Error();
      const [header, ...lines] = (await file.text()).trim().split(/\r?\n/);
      if (header !== "Date,Orders,RevenueIRR" || !lines.length) throw Error();
      const seen = new Set<string>();
      const parsed = lines.map((l) => {
        if (!/^\d{4}-\d\d-\d\d,\d{1,8},\d{1,15}$/.test(l)) throw Error();
        const [key, orders, revenue] = l.split(",");
        if (seen.has(key) || new Date(key).toISOString().slice(0, 10) !== key) throw Error();
        seen.add(key);
        return { key, orders: +orders, revenue: +revenue };
      });
      if (!days.some((d) => seen.has(d.key))) throw Error();
      setOrganic(parsed);
      setMessage("فروش منتسب به گوگل از فایل انتخابی خوانده شد.");
    } catch {
      setMessage("قالب یا بازهٔ فایل فروش نامعتبر است.");
    }
  }
  return (
    <div dir="rtl" lang="fa" className={styles.root}>
      <header>
        <div>
          <h1>مرکز سئو</h1>
          <p>
            گزارش جست‌وجوی وب · <bdi>oostaai.store</bdi>
          </p>
        </div>
        <a href={sc + "performance/search-analytics" + site} target="_blank" rel="noreferrer">
          مشاهده در گوگل ↗
        </a>
      </header>
      <nav aria-label="گزارش‌های سئو">
        {tabs.map((t, i) => (
          <button
            key={t}
            aria-pressed={i === tab}
            onClick={() => {
              setTab(i);
              setFilter("");
              setQuery("");
              setMessage("");
            }}
          >
            {t}
          </button>
        ))}
      </nav>
      {tab===5 ? <LinkPanel ranks={data.ranks}/> : tab===4 ? <RankTracker data={data}/> : <>
      {tab < 2 && (
        <>
          <div className={styles.tools}>
            <strong>
              {imported ? "فایل محلی" : "آخرین خروجی ثبت‌شده"} ·{" "}
              <bdi>
                {days[0]?.key} — {days.at(-1)?.key}
              </bdi>
            </strong>
            <label>
              ورود سه فایل CSV گوگل
              <input
                type="file"
                accept=".csv"
                multiple
                onChange={(e) => {
                  if (e.target.files?.length) void upload(Array.from(e.target.files));
                  e.target.value = "";
                }}
              />
            </label>
            {imported && (
              <button
                onClick={() => {
                  setImported(null);
                  setMessage("");
                  setOrganic([]);
                }}
              >
                بازگشت به گزارش سرور
              </button>
            )}
          </div>
          <details>
            <summary>روش به‌روزرسانی</summary>در گزارش Performance گوگل، Export و سپس Download CSV
            را انتخاب کنید. بعد از استخراج ZIP، سه فایل Chart.csv، Queries.csv و Pages.csv را
            هم‌زمان انتخاب کنید. اطلاعات فایل‌ها در حافظهٔ همین صفحه پردازش می‌شوند. گزارش ایندکس
            جداگانه است.
          </details>
          {message && <p role="status">{message}</p>}
          {!report ? (
            <p>هنوز گزارشی ثبت نشده است.</p>
          ) : (
            <>
              <section className={styles.cards}>
                {[
                  ["کلیک", n(summary.clicks)],
                  ["نمایش", n(summary.impressions)],
                  ["نرخ کلیک", n(summary.ctr) + "٪"],
                  ["میانگین جایگاه", summary.impressions ? n(summary.position) : "—"],
                ].map(([label, v]) => (
                  <div key={label}>
                    {label}
                    <strong>{v}</strong>
                  </div>
                ))}
              </section>
              <section className={styles.box}>
                <div className={styles.tools}>
                  <h2>کلیک‌های روزانه</h2>
                  <select
                    aria-label="دورهٔ مقایسه"
                    value={windowDays}
                    onChange={(e) => setWindowDays(+e.target.value)}
                  >
                    <option value={1}>روزانه</option>
                    <option value={7}>هفتگی</option>
                  </select>
                </div>
                <div dir="ltr" className={styles.bars}>
                  {days.map((d) => (
                    <span
                      key={d.key}
                      title={d.key + " · " + d.clicks + " clicks"}
                      style={{ height: Math.max(2, (100 * d.clicks) / max) + "%" }}
                    />
                  ))}
                </div>
                {delta ? (
                  <p>
                    آخرین {n(windowDays)} روز در مقایسه با بازهٔ قبلی · کلیک از{" "}
                    {n(delta.previous.clicks)} به {n(delta.current.clicks)} · نمایش از{" "}
                    {n(delta.previous.impressions)} به {n(delta.current.impressions)} · جایگاه از{" "}
                    {delta.previous.impressions ? n(delta.previous.position) : "—"} به{" "}
                    {delta.current.impressions ? n(delta.current.position) : "—"}
                  </p>
                ) : (
                  <p>روزهای پیوسته برای مقایسه کافی نیست.</p>
                )}
              </section>
              {tab === 1 && (
                <details>
                  <summary>فروش روزانه و ورودی گوگل</summary>
                  <p>
                    فروش کل فروشگاه پس از کسر بازپرداخت، به ریال و در محدودهٔ ۹۰ روز گذشته است.
                    تاریخ‌ها بر اساس زمان کالیفرنیا هستند. برای فروش منتسب به جست‌وجوی طبیعی گوگل،
                    گزارش جداگانه‌ای با سرستون <bdi>Date,Orders,RevenueIRR</bdi> و تاریخ میلادی
                    YYYY-MM-DD بارگذاری کنید. هم‌زمانی کلیک و سفارش به‌تنهایی منشأ فروش را نشان
                    نمی‌دهد.
                  </p>
                  <input
                    aria-label="فایل فروش طبیعی"
                    type="file"
                    accept=".csv"
                    onChange={(e) => {
                      if (e.target.files?.[0]) void loadOrganic(e.target.files[0]);
                      e.target.value = "";
                    }}
                  />
                  <div className={styles.scroll}>
                    <table>
                      <thead>
                        <tr>
                          {[
                            "روز",
                            "کلیک",
                            "سفارش کل",
                            "فروش کل",
                            "سفارش از گوگل",
                            "فروش از گوگل",
                          ].map((h) => (
                            <th key={h}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {days
                          .slice()
                          .reverse()
                          .map((d) => {
                            const s = sales.get(d.key),
                              a = attributed.get(d.key);
                            return (
                              <tr key={d.key}>
                                <td>{d.key}</td>
                                <td>{n(d.clicks)}</td>
                                <td>{s ? n(s.orders) : "—"}</td>
                                <td>{s ? n(s.revenue) : "—"}</td>
                                <td>{a ? n(a.orders) : "—"}</td>
                                <td>{a ? n(a.revenue) : "—"}</td>
                              </tr>
                            );
                          })}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}
            </>
          )}
        </>
      )}

      {tab === 3 && (
        <>
          <p>
            همهٔ آدرس‌های شناخته‌شده در گوگل تا <bdi>{data.search?.coverage.date ?? "—"}</bdi> ·
            ایندکس‌شده {n(data.search?.coverage.indexed ?? 0)} · خارج از ایندکس{" "}
            {n(data.search?.coverage.excluded ?? 0)}
          </p>
          <p>
            نمونه‌های ثبت‌شدهٔ گوگل ممکن است پس از انتشار تغییر کرده باشند.{" "}
            <a href={sc + "index" + site}>گزارش کامل ایندکس ↗</a>
          </p>
        </>
      )}
      <div className={styles.tools}>
        <input
          type="search"
          aria-label="جست‌وجو در گزارش"
          placeholder="جست‌وجو در گزارش…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {tab < 2 ? (
          <select
            aria-label="مرتب‌سازی"
            value={order}
            onChange={(e) => setOrder(e.target.value as typeof order)}
          >
            <option value="impressions">بیشترین نمایش</option>
            <option value="clicks">بیشترین کلیک</option>
            <option value="position">بهترین جایگاه</option>
          </select>
        ) : (
          <select
            value={filter}
            aria-label="فیلتر وضعیت"
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="">همهٔ موارد</option>
            {tab === 2
              ? Object.entries(labels).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v} ({n(products.filter((p) => p.issues.includes(k)).length)})
                  </option>
                ))
              : Array.from(new Set(data.search?.issues.map((i) => i.reason))).map((r) => (
                  <option key={r}>{r}</option>
                ))}
          </select>
        )}
        <span>{n(tab < 2 ? rows.length : tab === 2 ? items.length : issues.length)} مورد</span>
      </div>
      {tab < 2 && (
        <div className={styles.scroll}>
          <table>
            <thead>
              <tr>
                {[
                  tab === 0 ? "عبارت" : "صفحه",
                  "کلیک",
                  "نمایش",
                  "نرخ کلیک",
                  "جایگاه",
                  "پیشنهاد بررسی",
                ].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <td dir="auto">
                    {tab === 0 ? r.key : r.key.replace("https://oostaai.store", "")}
                  </td>
                  <td>{n(r.clicks)}</td>
                  <td>{n(r.impressions)}</td>
                  <td>{r.impressions ? n((100 * r.clicks) / r.impressions) + "٪" : "—"}</td>
                  <td>{n(r.position)}</td>
                  <td>
                    {r.position <= 10 && r.impressions >= 5 && r.clicks / r.impressions < 0.03
                      ? "عنوان و توضیح را با نیاز جست‌وجو تطبیق بده"
                      : r.position > 10 && r.position <= 20
                        ? "پیوند از مقالهٔ مرتبط"
                        : r.position > 20
                          ? "پوشش موضوع و رقبا را بررسی کن"
                          : "روند کلیک را دنبال کن"}
                    {tab === 0 && r.impressions >= 5 && r.position > 10 && (
                      <small>ایدهٔ مقاله · {r.key}، راهنمای انتخاب و مقایسهٔ گزینه‌ها</small>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {tab === 2 && (
        <>
          <p>
            امتیاز داخلی کیفیت محتوا از ۱۰۰ است. تغییر متن فقط در ویرایشگر محصول و با تأیید شما
            ذخیره می‌شود.
          </p>
          {items.map((p) => (
            <details key={p.id}>
              <summary>
                <bdi>{p.name}</bdi> · {n(p.score)} از ۱۰۰ ·{" "}
                {p.issues.map((i) => labels[i]).join("، ") || "بدون هشدار اصلی"}
              </summary>
              <p>عنوان فعلی · {p.metaTitle}</p>
              <p>پیشنهاد عنوان · {p.suggestedTitle}</p>
              <p>پیش‌نویس توضیح · {p.suggestedDescription}</p>
              <p>راهنماهای مرتبط · {p.guides.map((a) => a.title).join("، ") || "—"}</p>
              {p.suggestion && (
                <p>
                  پیشنهاد پیوند از مقالهٔ «{p.suggestion.title}» به {p.name}
                </p>
              )}
              {p.broken.map((l, i) => (
                <p key={i}>
                  پیوند نیازمند بررسی · <bdi>{l}</bdi>
                </p>
              ))}
              <Link href={"/" + locale + "/admin/products/" + p.id} prefetch={false}>
                ویرایش محصول و بررسی متن ←
              </Link>
            </details>
          ))}
        </>
      )}
      {tab === 3 && (
        <div className={styles.scroll}>
          <table>
            <thead>
              <tr>
                <th>مسیر</th>
                <th>علت ثبت‌شده در گوگل</th>
              </tr>
            </thead>
            <tbody>
              {issues.map((i, k) => (
                <tr key={k}>
                  <td dir="ltr">{i.path}</td>
                  <td dir="ltr">{i.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      </>}
    </div>
  );
}
