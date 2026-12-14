import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { api } from "@/lib/api";
import { type Overview } from "@/lib/seo-center";
import {
  rankSummary,
  measures,
  segment,
  shift,
  type RankData,
  type RankRow,
} from "@/lib/seo-ranks";
import styles from "./seo-center.module.css";

const f = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 2 });
const n = (x: number) => f.format(x);
const pos = (x: number) => (x ? n(x) : "—");
const tracked = [
  "اوستا", "هوش مصنوعی اوستا", "اوستا هوش مصنوعی", "oosta", "oosta ai",
  "جیپیتی", "خرید اکانت هوش مصنوعی", "خرید جیپیتی", "خرید جمنای", "پرداخت ارزی",
  "چت جی پی تی", "خرید چت جی پی تی", "خرید اشتراک chatgpt", "خرید جمینای", "خرید اکانت gemini",
];

export function RankTracker({ data }: { data: Overview }) {
  if (!data.ranks) return <p role="status">هنوز دادهٔ تفکیکی رتبه از گوگل دریافت نشده است.</p>;
  return <Tracker data={data} report={data.ranks} />;
}
function Tracker({ data, report }: { data: Overview; report: RankData }) {
  const { token } = useAuth();
  const [country, setCountry] = useState("irn"),
    [device, setDevice] = useState("");
  const [term, setTerm] = useState(tracked[1]),
    [query, setQuery] = useState("");
  const [history, setHistory] = useState(data.changes ?? []);
  const [event, setEvent] = useState("");
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const [size, setSize] = useState(7);
  const { start, end, rows } = report;
  const filtered = segment(rows, country, device);
  const terms = [...new Set([...tracked, ...rows.filter((r) => !r[7]).map((r) => r[1])])];
  const from = event ? shift(event, -size) : shift(end, 1 - size * 2);
  const to = event ? shift(event, size) : end;
  const ready = from >= start && to <= end;
  const stats = rankSummary(rows, end, country, device, size, event);
  const list = [...stats].sort((a, b) => b[1].after.impressions - a[1].after.impressions);
  const drops = list.filter(
    ([, v]) =>
      v.change !== null &&
      v.change >= 2 &&
      Math.min(v.before.impressions, v.after.impressions) >= 3,
  );
  const near = list.filter(
    ([, v]) => v.after.position > 3 && v.after.position <= 10 && v.after.impressions >= 3,
  );
  const selected = filtered.filter((r) => r[1] === term);
  const dates = Array.from({ length: 28 }, (_, i) => shift(end, i - 27));
  const daily = dates.map((key) => measures(selected.filter((r) => r[0] === key && !r[7])));
  const total = measures(selected.filter((r) => !r[7] && r[0] >= dates[0]));
  const max = Math.max(3, ...daily.map((d) => d.position));
  const pages = new Map<string, RankRow[]>();
  for (const r of selected)
    if (r[7] && r[0] >= dates[0]) {
      const bucket = pages.get(r[7]) ?? [];
      bucket.push(r);
      pages.set(r[7], bucket);
    }
  const paths = [...pages]
    .map(([path, items]) => ({ path, ...measures(items) }))
    .sort((a, b) => b.impressions - a.impressions);
  const today = new Intl.DateTimeFormat("sv-SE", {timeZone:"America/Los_Angeles"}).format(new Date());
  return (
    <>
      <section className={styles.box}>
        <div className={styles.tools}>
          <h2>جایگاه در جست‌وجوی وب</h2>
          <bdi>
            {start} — {end}
          </bdi>
        </div>
        <p>
          داده‌های نهایی گوگل به وقت کالیفرنیا. خط تیره یعنی داده‌ای ثبت نشده یا گوگل عبارت را گزارش
          نکرده است.
        </p>
        {data.search?.days.at(-1)?.key !== end && (
          <p role="alert">تاریخ گزارش رتبه و عملکرد متفاوت است.</p>
        )}
        <div className={styles.tools}>
          <select aria-label="کشور" value={country} onChange={(e) => setCountry(e.target.value)}>
            <option value="irn">ایران</option>
            <option value="other">خارج از ایران</option>
            <option value="">کل جهان</option>
          </select>
          <select aria-label="دستگاه" value={device} onChange={(e) => setDevice(e.target.value)}>
            <option value="">همهٔ دستگاه‌ها</option>
            <option value="MOBILE">موبایل</option>
            <option value="DESKTOP">دسکتاپ</option>
            <option value="TABLET">تبلت</option>
          </select>
          <select aria-label="عبارت نمودار" value={term} onChange={(e) => setTerm(e.target.value)}>
            {terms.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </div>
      </section>
      <div className={styles.cards}>
        {[
          ["میانگین جایگاه", pos(total.position)],
          ["نمایش", total.impressions ? n(total.impressions) : "—"],
          ["کلیک", total.impressions ? n(total.clicks) : "—"],
          ["نرخ کلیک", total.impressions ? n(total.ctr) + "٪" : "—"],
        ].map(([label, v]) => (
          <div key={label}>
            {label}
            <strong>{v}</strong>
          </div>
        ))}
      </div>
      <section className={styles.box}>
        <h2 id="rank-chart">رتبهٔ روزانهٔ «{term}» در ۲۸ روز اخیر</h2>
        {total.impressions ? (
          <>
            <p>
              رتبهٔ بهتر بالاتر است. روزهای بدون داده خالی‌اند. برای دیدن مقدار، روز را انتخاب کنید.
            </p>
            <div dir="ltr" className={styles.rankPlot}>
              <small>۱</small>
              <small>{n(max)}</small>
              {daily.map((d, i) => (
                <div key={dates[i]}>
                  {d.position > 0 && (
                    <button
                      type="button"
                      style={{ top: ((d.position - 1) / (max - 1)) * 100 + "%" }}
                      title={dates[i] + " · " + n(d.position)}
                      aria-label={dates[i] + " رتبه " + n(d.position)}
                    >
                      <span>
                        {dates[i]} · {n(d.position)}
                      </span>
                    </button>
                  )}
                </div>
              ))}
            </div>
            <div dir="ltr" className={styles.tools}>
              <bdi>{dates[0]}</bdi>
              <bdi>{end}</bdi>
            </div>
          </>
        ) : (
          <p>برای این عبارت در بازه و فیلتر انتخابی داده‌ای وجود ندارد.</p>
        )}
        {paths.length > 0 && (
          <details>
            <summary>صفحات نمایش‌داده‌شده برای این عبارت ({n(paths.length)})</summary>
            <p>
              ممکن است گوگل چند صفحه را در یک جست‌وجو نشان دهد. نمایش صفحه‌ها را با هم جمع نکنید.
            </p>
            {paths.map((p) => (
              <p key={p.path}>
                <bdi>{p.path}</bdi> · {n(p.impressions)} نمایش · {n(p.clicks)} کلیک · جایگاه{" "}
                {n(p.position)}
              </p>
            ))}
          </details>
        )}
      </section>
      <section className={styles.box}>
        <h2>مقایسهٔ رتبه‌ها</h2>
        <div className={styles.tools}>
          <select aria-label="تغییر سئو" value={event} onChange={(e) => setEvent(e.target.value)}>
            <option value="">دو بازهٔ اخیر</option>
            {history.map((h, i) => (
              <option key={i} value={h.day}>
                {h.day} · {h.note}
              </option>
            ))}
          </select>
          <select
            aria-label="روزهای هر بازه"
            value={size}
            onChange={(e) => setSize(Number(e.target.value))}
          >
            {[7, 14, 28].map((x) => (
              <option key={x} value={x}>
                {n(x)} روز
              </option>
            ))}
          </select>
        </div>
        <p>
          <bdi>
            {from} — {event ? shift(event, -1) : shift(end, -size)}
          </bdi>{" "}
          در برابر{" "}
          <bdi>
            {event ? shift(event, 1) : shift(end, 1 - size)} — {to}
          </bdi>
          {event && " · روز تغییر حذف شده است."}
        </p>
        {!ready ? (
          <p role="status">برای مقایسه، هر دو بازه باید کامل و در محدودهٔ گزارش باشند.</p>
        ) : (
          <>
            <p>
              با حداقل ۳ نمایش در هر دو دوره، افت ۲ پله یا بیشتر هشدار می‌گیرد. فرصت‌ها رتبه‌های
              بالای ۳ تا ۱۰ با حداقل ۳ نمایش اخیر هستند.
            </p>
            <p role="status">
              هشدار افت ({n(drops.length)}) · {drops.map(([t]) => t).join("، ") || "ندارد"}
            </p>
            <p>
              نزدیک به سه نتیجهٔ اول ({n(near.length)}) ·{" "}
              {near.map(([t]) => t).join("، ") || "ندارد"}
            </p>
            <input
              type="search"
              aria-label="جست‌وجوی عبارت"
              placeholder="جست‌وجوی عبارت"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className={styles.scroll}>
              <table>
                <thead>
                  <tr>
                    {[
                      "عبارت",
                      "رتبهٔ قبل",
                      "رتبهٔ بعد",
                      "تغییر",
                      "نمایش قبل",
                      "نمایش بعد",
                      "کلیک بعد",
                    ].map((x) => (
                      <th key={x}>{x}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {list
                    .filter(([t]) => t.toLowerCase().includes(query.trim().toLowerCase()))
                    .map(([t, v]) => (
                      <tr key={t}>
                        <td>
                          <button onClick={() => {
                            setTerm(t);
                            document.getElementById("rank-chart")?.scrollIntoView({block:"center"});
                          }} aria-pressed={term === t}>
                            {t}
                          </button>
                        </td>
                        <td>{pos(v.before.position)}</td>
                        <td>{pos(v.after.position)}</td>
                        <td>
                          {v.change === null
                            ? "—"
                            : Math.abs(v.change) < 0.005
                              ? "ثابت"
                              : (v.change > 0 ? "افت " : "رشد ") + n(Math.abs(v.change))}
                        </td>
                        <td>{pos(v.before.impressions)}</td>
                        <td>{pos(v.after.impressions)}</td>
                        <td>{v.after.impressions ? n(v.after.clicks) : "—"}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
              {!list.length && <p>داده‌ای برای این فیلتر موجود نیست.</p>}
            </div>
          </>
        )}
      </section>
      <details>
        <summary>ثبت تغییر سئو و تاریخچه</summary>
        <form
          className={styles.tools}
          onSubmit={async (e) => {
            e.preventDefault();
            if (!token || busy) return;
            const form = e.currentTarget,
              fields = new FormData(form);
            const entry = {
              day: String(fields.get("day")),
              note: String(fields.get("note")).trim(),
            };
            setBusy(true);
            try {
              await api.post("/admin/seo/changes", entry, token);
              setHistory([entry, ...history]);
              setEvent(entry.day);
              setMessage("تغییر ثبت شد.");
              form.reset();
            } catch {
              setMessage("ثبت نشد. تاریخ و متن را بررسی کنید.");
            } finally {
              setBusy(false);
            }
          }}
        >
          <input
            name="day"
            type="date"
            aria-label="تاریخ تغییر"
            required
            max={today}
            defaultValue={today}
          />
          <input
            name="note"
            aria-label="شرح تغییر"
            placeholder="شرح تغییر و صفحه"
            required
            minLength={3}
            maxLength={180}
          />
          <button disabled={busy}>ثبت تغییر</button>
        </form>
        <p role="status">{message}</p>
        {history.map((h, i) => (
          <p key={i}>
            <bdi>{h.day}</bdi> · {h.note}
          </p>
        ))}
      </details>
    </>
  );
}
