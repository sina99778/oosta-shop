"use client";
import { useState } from "react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { Button } from "@/components/ui/button";

const path = "/admin/suppliers/delivery-guides";
type Row = {
  product: string;
  label: string;
  source: string;
  digest: string | null;
  changed: boolean;
  missingOffer: boolean;
  restricted: boolean;
  planGuide: boolean;
  guide: string | null;
  revision: string | null;
};

export function DeliveryGuides({ token }: { token: string }) {
  const [open, setOpen] = useState(false);
  const { data, error, refetch } = useApi<{ items: Row[] }>(open ? path : null, token);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [picked, setPicked] = useState("");
  const rows = data?.items ?? [];
  const filtered = rows.filter(
    (r) =>
      (filter === "all" || (filter === "missing" ? !r.guide && !r.missingOffer :
        filter === "changed" ? r.changed :
        filter === "absent" ? r.missingOffer :
        filter === "blocked" ? r.restricted : r.planGuide)) &&
      (r.product + " " + r.label).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const selected = (picked && filtered.includes(rows[Number(picked)]) ? rows[Number(picked)] : filtered[0]);
  return (
    <details
      dir="rtl"
      className="rounded-xl border border-border p-4"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="cursor-pointer font-bold">راهنماهای فارسی تحویل سفارش</summary>
      {error ? (
        <Button onClick={refetch}>تلاش مجدد</Button>
      ) : !data ? (
        <p>در حال دریافت…</p>
      ) : (
        <>
          <div className="my-3 grid gap-2 sm:grid-cols-2">
            <input
              aria-label="جست‌وجوی محصول"
              placeholder="جست‌وجوی محصول یا پلن"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="rounded-lg bg-surface p-2"
            />
            <select
              aria-label="وضعیت راهنما"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="rounded-lg bg-surface p-2"
            >
              <option value="all">همه ({rows.length})</option>
              <option value="missing">بدون راهنما ({rows.filter((r) => !r.guide && !r.missingOffer).length})</option>
              <option value="plan">راهنمای اوستا بدون متن منبع ({rows.filter(r => r.planGuide).length})</option>
              <option value="absent">اتصال یافت نشد ({rows.filter(r => r.missingOffer).length})</option>
              <option value="blocked">نیازمند روش امن ({rows.filter(r => r.restricted).length})</option>
              <option value="changed">
                تغییر مشخصات نسبت به اتصال تأییدشده ({rows.filter((r) => r.changed).length})
              </option>
            </select>
          </div>
          {selected ? (
            <>
              <select
                className="w-full min-w-0 rounded-lg bg-surface p-2"
                aria-label="پلن"
                value={filtered.indexOf(selected)}
                onChange={(e) => setPicked(String(rows.indexOf(filtered[Number(e.target.value)])))}
              >
                {filtered.map((r, i) => (
                  <option key={i} value={i}>
                    {r.product} · {r.label} · {r.digest?.slice(0, 7) ?? "بدون متن"}
                  </option>
                ))}
              </select>
              <Editor
                key={String(selected.digest) + selected.revision}
                row={selected}
                token={token}
                refresh={refetch}
                count={rows.filter((r) => r.digest === selected.digest).length}
              />
            </>
          ) : (
            <p>گزینه‌ای یافت نشد.</p>
          )}
        </>
      )}
    </details>
  );
}

function Editor({
  row,
  token,
  refresh,
  count,
}: {
  row: Row;
  token: string;
  refresh: () => void;
  count: number;
}) {
  const [draft, setDraft] = useState(row.guide ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function save() {
    setBusy(true);
    try {
      await api.post(path, { digest: row.digest, revision: row.revision, guide: draft }, token);
      setMessage("ذخیره شد.");
      refresh();
    } catch {
      setMessage("ذخیره نشد. متن فارسی و تغییرات کاتالوگ را بررسی و صفحه را تازه کنید.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mt-4 grid gap-3 text-sm leading-7">
      <h3>توضیحات اصلی کاتالوگ</h3>
      <p dir="auto" className="max-h-60 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]">
        {row.source || "توضیحی ثبت نشده است."}
      </p>
      {row.planGuide && <p>راهنمای اوستا برای همین محصول و عنوان پلن، در صورت نبود متن اختصاصی.</p>}
      {row.missingOffer && <p>این اتصال در کاتالوگ فعلی یافت نشد.</p>}
      {row.restricted && <p>خرید خودکار به دلیل درخواست اطلاعات محرمانهٔ حساب شخصی مسدود است.</p>}
      {row.changed && <p>مشخصات تغییر کرده است. ویرایش ترجمه به‌معنی تأیید اتصال جدید نیست.</p>}
      {row.digest && (
        <>
          <label>
            راهنمای فارسی
            <textarea
              className="block min-h-32 w-full rounded-lg border border-border bg-surface p-3"
              maxLength={4000}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
          </label>
          <h3>پیش‌نمایش متن مشتری</h3>
          <p className="whitespace-pre-line rounded-xl border border-border p-4 [overflow-wrap:anywhere] [unicode-bidi:plaintext]">
            {draft.trim()}
          </p>
          <p>
            این متن برای {count} اتصال و سفارش‌های دارای همین شناسهٔ راهنما نمایش داده می‌شود. هیچ
            اطلاعات حساب یا کلید خصوصی وارد نکنید.
          </p>
          <Button
            disabled={busy || draft.trim().length < 8 || draft.trim() === row.guide}
            onClick={save}
          >
            ذخیره و انتشار راهنما
          </Button>
          <p role="status">{message}</p>
        </>
      )}
    </div>
  );
}
