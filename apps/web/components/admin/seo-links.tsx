"use client";
import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/use-api";
import { shift, measures, type RankData } from "@/lib/seo-ranks";
import styles from "./seo-center.module.css";

const endpoint = "/admin/seo/links";
const states = {
  prospect: "فرصت تماس",
  live: "مشاهده شد",
  lost: "حذف شد",
  broken: "خراب",
  archived: "بایگانی",
};
const relations = {
  unknown: "نامشخص",
  plain: "عادی",
  nofollow: "nofollow",
  sponsored: "sponsored",
  ugc: "ugc",
};
type Entry = {
  source: string;
  target: string;
  status: keyof typeof states;
  rel: keyof typeof relations;
  day: string;
  cost: number;
  revision: number;
};
const prospects = [
  ["کاوش سایت", "https://kavoshsite.com/best-chatgpt-account-sites/", "/fa/ai-prices"],
  ["جی‌بوم", "https://jeyboom.com/iran-ai-account-market/", "/fa/ai-prices"],
  ["نظرکده", "https://nazarkade.com/بهترین-سایت-پرداخت-ارزی", "/fa/currency-payment"],
  ["زومیت", "https://www.zoomit.ir/contact-us/", "/fa/ai-finder"],
  ["دیجیاتو", "https://digiato.com/contact", "/fa/ai-prices"],
];
const today = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tehran" }).format(new Date());
const blank = (): Entry => ({
  source: "",
  target: "/fa/ai-prices",
  status: "prospect",
  rel: "unknown",
  day: today(),
  cost: 0,
  revision: 0,
});
const domain = (entry: Entry) => new URL(entry.source).hostname.replace(/^www\./, "");
const fmt = (n: number) => n.toLocaleString("fa-IR", { maximumFractionDigits: 2 });

export function LinkPanel({ ranks }: { ranks?: RankData | null }) {
  const { token } = useAuth();
  const { data, error, refetch } = useApi<{ links: Entry[] }>(
    token ? endpoint : null,
    token ?? undefined,
  );
  const [entry, set] = useState(blank);
  const [busy, working] = useState(false),
    [message, say] = useState("");
  const [filter, select] = useState("");
  const [date] = useState(today);
  if (error) return <button onClick={refetch}>دریافت ناموفق، تلاش دوباره</button>;
  if (!data || !token) return <p role="status">در حال دریافت پیوندها…</p>;
  const all = data.links;
  const live = all.filter((x) => x.status === "live");
  const domains = new Set(live.map(domain)).size;
  const days = Array.from({ length: 28 }, (_, i) => shift(date, i - 27));
  const timeline = days.map((day) => live.filter((x) => x.day === day).length);
  const peak = Math.max(1, ...timeline);
  const matched = ranks?.rows.filter((x) => x[2] === "irn" && x[7] === entry.target) ?? [];
  const day = entry.day || date;
  const first = shift(day, -28),
    last = shift(day, 28);
  const before = measures(matched.filter((x) => x[0] >= first && x[0] < day));
  const after = measures(matched.filter((x) => x[0] > day && x[0] <= last));
  function pick(value: Entry) {
    set(value);
    say("");
  }
  return (
    <>
      <div className={styles.cards}>
        {[
          ["دامنهٔ فعال", domains],
          ["پیوند فعال", live.length],
          [
            "خراب یا حذف‌شده",
            all.filter((x) => x.status === "broken" || x.status === "lost").length,
          ],
          ["هزینه ثبت‌شده (تومان)", all.reduce((v, x) => v + x.cost, 0)],
        ].map(([label, count]) => (
          <div key={label}>
            {label}
            <strong>{fmt(Number(count))}</strong>
          </div>
        ))}
      </div>
      <section className={styles.box}>
        <h2>روز مشاهدهٔ پیوندهای فعال در ۲۸ روز گذشته</h2>
        <p>
          منبع این گزارش ثبت دستی مدیر است. دامنه‌ها با نام میزبان بدون www شمرده می‌شوند. برای
          بررسی مستقل،{" "}
          <a
            href="https://search.google.com/search-console/links?resource_id=https%3A%2F%2Foostaai.store%2F"
            target="_blank"
            rel="noreferrer"
          >
            گزارش لینک‌های گوگل
          </a>{" "}
          را ببینید.
        </p>
        {timeline.some(Boolean) ? (
          <div className={styles.bars} dir="ltr">
            {days.map((day, i) => (
              <span
                key={day}
                title={day + " · " + timeline[i]}
                style={{ height: (100 * timeline[i]) / peak + "%" }}
              />
            ))}
          </div>
        ) : (
          <p>پیوند فعالی با تاریخ مشاهده در این بازه ثبت نشده است.</p>
        )}
        <h2>پیشنهاد تماس برای بررسی تحریریه</h2>
        <div className={styles.tools}>
          {prospects.map(([name, source, target]) => (
            <button key={name} onClick={() => pick({ ...blank(), source, target })}>
              {name}
            </button>
          ))}
        </div>
        <p>
          انتخاب رسانه فقط فرم را پر می‌کند. هیچ پیامی ارسال نمی‌شود. پس از انتشار، نشانی دقیق مقاله
          را ثبت کنید.
        </p>
      </section>
      <form
        className={styles.box}
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          working(true);
          say("");
          try {
            await api.post(endpoint, entry, token);
            refetch();
            set(blank());
            say("پیوند ثبت شد.");
          } catch (err) {
            say(
              err instanceof ApiError && err.status === 409
                ? "رکورد تکراری یا تغییرکرده است یا ظرفیت پر شده. فهرست را تازه کنید."
                : "ثبت نشد. نشانی عمومی بدون پارامتر، مقصد، تاریخ و هزینه را بررسی کنید.",
            );
          } finally {
            working(false);
          }
        }}
      >
        <h2>{entry.revision ? "ویرایش پیوند" : "ثبت فرصت یا پیوند"}</h2>
        <p>
          نشانی مبدأ باید عمومی و بدون پارامتر باشد. اطلاعات شخصی یا محرمانه وارد نکنید. برای تغییر
          مقصد، ردیف قبلی را بایگانی کنید.
        </p>
        <div className={styles.tools}>
          <label>
            نشانی مبدأ{" "}
            <input
              type="url"
              required
              dir="ltr"
              readOnly={!!entry.revision}
              value={entry.source}
              placeholder="https://example.org/article"
              onChange={(e) => set({ ...entry, source: e.target.value })}
            />
          </label>
          <label>
            مسیر مقصد در اوستا{" "}
            <input
              required
              dir="ltr"
              readOnly={!!entry.revision}
              value={entry.target}
              onChange={(e) => set({ ...entry, target: e.target.value })}
            />
          </label>
          <label>
            وضعیت{" "}
            <select
              value={entry.status}
              onChange={(e) => set({ ...entry, status: e.target.value as Entry["status"] })}
            >
              {Object.entries(states).map(([v, n]) => (
                <option key={v} value={v}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label>
            نوع لینک{" "}
            <select
              value={entry.rel}
              onChange={(e) => set({ ...entry, rel: e.target.value as Entry["rel"] })}
            >
              {Object.entries(relations).map(([v, n]) => (
                <option key={v} value={v}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label>
            روز مشاهده{" "}
            <input
              required
              type="date"
              max={date}
              value={entry.day}
              onChange={(e) => set({ ...entry, day: e.target.value })}
            />
          </label>
          <label>
            هزینه (تومان){" "}
            <input
              required
              type="number"
              min="0"
              max="1000000000"
              value={entry.cost}
              onChange={(e) => set({ ...entry, cost: Number(e.target.value) })}
            />
          </label>
          <button disabled={busy}>ذخیره</button>
          <button type="button" onClick={() => pick(blank())}>
            فرم تازه
          </button>
        </div>
        <p role="status">{message}</p>
        {entry.day && /^\d{4}-\d{2}-\d{2}$/.test(entry.day) && ranks && (
          <>
            <h2>جست‌وجوی ایران برای مقصد انتخابی</h2>
            <p>
              ۲۸ روز قبل و بعد از روز مشاهده، تا {ranks.end}. پوشش عبارت‌های قابل گزارش کامل نیست و
              تغییر رتبه را نمی‌توان صرفاً به پیوند نسبت داد.
            </p>
            {[before, after].map((x, i) => (
              <p key={i}>
                {i ? "بعد" : "قبل"} ·{" "}
                {x.impressions
                  ? fmt(x.impressions) +
                    " نمایش، " +
                    fmt(x.clicks) +
                    " کلیک، جایگاه " +
                    fmt(x.position)
                  : "داده‌ای موجود نیست"}
              </p>
            ))}
          </>
        )}
      </form>
      <div className={styles.tools}>
        <h2>سوابق ثبت‌شده</h2>
        <select aria-label="فیلتر وضعیت" value={filter} onChange={(e) => select(e.target.value)}>
          <option value="">همه</option>
          {Object.entries(states).map(([v, n]) => (
            <option key={v} value={v}>
              {n}
            </option>
          ))}
        </select>
        <button onClick={refetch}>تازه‌سازی</button>
      </div>
      <div className={styles.scroll}>
        <table>
          <thead>
            <tr>
              {["منبع", "مقصد", "تاریخ", "نوع", "وضعیت", "عملیات"].map((x) => (
                <th key={x}>{x}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {all
              .filter((x) => !filter || x.status === filter)
              .map((x) => (
                <tr key={x.source + " " + x.target}>
                  <td>
                    <a href={x.source} target="_blank" rel="noreferrer">
                      {domain(x)}
                    </a>
                  </td>
                  <td dir="ltr">
                    <a href={x.target}>{x.target}</a>
                  </td>
                  <td>{x.day}</td>
                  <td>{relations[x.rel]}</td>
                  <td>{states[x.status]}</td>
                  <td>
                    <button onClick={() => pick(x)}>بررسی و ویرایش</button>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
