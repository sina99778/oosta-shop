"use client";
import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ProductVariant } from "@/lib/product-variant";

type Settings = {
  enabled: boolean;
  maxPerRun: number;
  exclusions: string[];
  brands: { slug: string; pattern: string }[];
};
type QueueItem = {
  id: string;
  offer: string;
  name: string;
  reason: string;
  slug: string | null;
  label: string;
  days: number | null;
  variant: ProductVariant;
  cost: string;
  currency: string;
};
type LogEntry = {
  at: string;
  action: string;
  offer?: string;
  name?: string;
  product?: string;
  reason?: string;
};
type Status = {
  settings: Settings;
  lastRunAt: string | null;
  lastReportAt: string | null;
  queue: QueueItem[];
  log: LogEntry[];
};
type ProductOption = { id: string; name: string; slug: string };

const reasonLabel: Record<string, [string, string]> = {
  UNKNOWN_BRAND: ["برند شناخته نشد", "Unknown brand"],
  UNCLEAR_DURATION: ["مدت اشتراک مشخص نیست", "Unclear duration"],
  UNKNOWN_PRODUCT: ["محصولش در سایت نیست", "No storefront product yet"],
};
const actionLabel: Record<string, [string, string]> = {
  LISTED: ["پلن جدید", "New plan"],
  APPENDED: ["اضافه به پلن موجود", "Added to plan"],
  REAPPROVED: ["تأیید خودکار تغییر", "Change re-approved"],
  DELIVERY_SWITCHED: ["تحویل خودکار شد", "Switched to automatic"],
  QUEUED: ["در صف تأیید", "Queued"],
  APPROVED: ["تأیید شما", "Approved by you"],
  DISMISSED: ["رد شد", "Dismissed"],
  FAILED: ["ناموفق", "Failed"],
};

function QueueRow({
  item,
  fa,
  token,
  products,
  onDone,
}: {
  item: QueueItem;
  fa: boolean;
  token: string;
  products: ProductOption[];
  onDone: (message: string) => void;
}) {
  const [productId, setProductId] = useState(
    products.find((p) => p.slug === item.slug)?.id ?? "",
  );
  const [label, setLabel] = useState(item.label);
  const [days, setDays] = useState(item.days ? String(item.days) : "");
  const [busy, setBusy] = useState(false);
  const t = (pair: [string, string] | undefined, fallback: string) =>
    pair ? (fa ? pair[0] : pair[1]) : fallback;

  async function act(kind: "approve" | "dismiss") {
    if (busy) return;
    setBusy(true);
    try {
      if (kind === "approve")
        await api.post(
          `/admin/suppliers/auto-listing/queue/${item.id}/approve`,
          {
            productId,
            label: label.trim(),
            durationDays: days.trim() ? Number(days) : null,
            variant: item.variant,
          },
          token,
        );
      else await api.post(`/admin/suppliers/auto-listing/queue/${item.id}/dismiss`, {}, token);
      onDone("");
    } catch (e) {
      onDone(e instanceof ApiError ? e.message : fa ? "انجام نشد." : "Failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="rounded-xl bg-surface p-4">
      <p className="text-sm font-medium" dir="auto">
        {item.name}
      </p>
      <p className="mt-1 text-xs text-muted" dir="auto">
        {t(reasonLabel[item.reason], item.reason)} · {item.offer.split(":")[0]} · {item.cost}{" "}
        {item.currency}
      </p>
      <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_8rem]">
        <select
          className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm"
          value={productId}
          onChange={(e) => setProductId(e.target.value)}
          aria-label={fa ? "محصول" : "Product"}
        >
          <option value="">{fa ? "انتخاب محصول…" : "Choose product…"}</option>
          {products.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <Input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          aria-label={fa ? "عنوان پلن" : "Plan label"}
          dir="auto"
        />
        <Input
          value={days}
          onChange={(e) => setDays(e.target.value.replace(/\D/g, ""))}
          aria-label={fa ? "مدت (روز)" : "Duration (days)"}
          placeholder={fa ? "روز" : "days"}
          inputMode="numeric"
        />
      </div>
      <div className="mt-3 flex gap-2">
        <Button size="sm" disabled={busy || !productId || !label.trim()} onClick={() => act("approve")}>
          {fa ? "تأیید و افزودن" : "Approve and list"}
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => act("dismiss")}>
          {fa ? "رد کردن" : "Dismiss"}
        </Button>
      </div>
    </li>
  );
}

export function SupplierAutoListing({
  token,
  fa,
  locale,
}: {
  token: string;
  fa: boolean;
  locale: string;
}) {
  const { data, error, loading, refetch } = useApi<Status>("/admin/suppliers/auto-listing", token);
  const products = useApi<{ products: ProductOption[] }>("/admin/products", token);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const when = (iso: string | null) =>
    iso
      ? new Intl.DateTimeFormat(fa ? "fa-IR" : "en-US", {
          dateStyle: "short",
          timeStyle: "short",
        }).format(new Date(iso))
      : fa
        ? "هنوز اجرا نشده"
        : "Not run yet";

  async function toggle() {
    if (!data || busy) return;
    setBusy(true);
    setMessage("");
    try {
      await api.put(
        "/admin/suppliers/auto-listing/settings",
        { ...data.settings, enabled: !data.settings.enabled },
        token,
      );
      refetch();
    } catch (e) {
      setMessage(e instanceof ApiError ? e.message : fa ? "ذخیره نشد." : "Not saved.");
    } finally {
      setBusy(false);
    }
  }

  async function runNow() {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const { summary } = await api.post<{
        summary: { listed: number; appended: number; reapproved: number; queued: number };
      }>("/admin/suppliers/auto-listing/run", {}, token);
      setMessage(
        fa
          ? `پلن جدید ${summary.listed.toLocaleString(locale)}، اضافه به پلن ${summary.appended.toLocaleString(locale)}، تأیید خودکار ${summary.reapproved.toLocaleString(locale)}، صف ${summary.queued.toLocaleString(locale)}`
          : `New ${summary.listed}, added ${summary.appended}, re-approved ${summary.reapproved}, queued ${summary.queued}`,
      );
      refetch();
    } catch (e) {
      setMessage(e instanceof ApiError ? e.message : fa ? "اجرا نشد." : "Run failed.");
    } finally {
      setBusy(false);
    }
  }

  if (loading && !data) return null;
  if (error || !data?.settings)
    return (
      <Card>
        <Button variant="outline" size="sm" onClick={refetch}>
          {fa ? "تلاش دوباره برای لیست خودکار" : "Retry auto-listing"}
        </Button>
      </Card>
    );
  const options = products.data?.products ?? [];

  return (
    <Card>
      <div id="auto-listing">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold">
            {fa ? "لیست خودکار محصولات تأمین‌کننده" : "Automatic supplier listing"}
          </h2>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant={data.settings.enabled ? "primary" : "outline"}
              onClick={toggle}
              disabled={busy}
              aria-pressed={data.settings.enabled}
            >
              {data.settings.enabled ? (fa ? "روشن" : "On") : fa ? "خاموش" : "Off"}
            </Button>
            <Button size="sm" variant="outline" onClick={runNow} disabled={busy}>
              {fa ? "اجرای الان" : "Run now"}
            </Button>
          </div>
        </div>
        <p className="mt-2 max-w-3xl text-sm leading-7 text-muted">
          {fa
            ? `هر ۱۰ دقیقه پیشنهادهای موجود و واضح به پلن‌ها اضافه می‌شوند، تغییرهای بی‌خطر خودکار تأیید می‌شوند و موارد نامشخص اینجا منتظر شما می‌مانند. پیشنهادهای بدون ضمانت «ضمانت لاگین اوستا» می‌گیرند. آخرین اجرا: ${when(data.lastRunAt)}`
            : `Every 10 minutes clear in-stock offers are listed, safe changes are re-approved and unclear offers wait here. Offers without a warranty get the Oosta login guarantee. Last run: ${when(data.lastRunAt)}`}
        </p>
        {message && (
          <p role="status" className="mt-2 text-sm">
            {message}
          </p>
        )}
        {Array.isArray(data.queue) && data.queue.length > 0 && (
          <>
            <h3 className="mt-5 text-sm font-semibold">
              {fa ? "منتظر تأیید شما" : "Waiting for you"} (
              {data.queue.length.toLocaleString(locale)})
            </h3>
            <ul className="mt-3 grid gap-3">
              {data.queue.map((item) => (
                <QueueRow
                  key={item.id}
                  item={item}
                  fa={fa}
                  token={token}
                  products={options}
                  onDone={(m) => {
                    setMessage(m);
                    refetch();
                  }}
                />
              ))}
            </ul>
          </>
        )}
        {Array.isArray(data.log) && data.log.length > 0 && (
          <details className="mt-5">
            <summary className="cursor-pointer text-sm font-semibold">
              {fa ? "تغییرهای اخیر" : "Recent changes"}
            </summary>
            <ul className="mt-3 grid gap-1 text-xs">
              {data.log.slice(0, 50).map((entry, i) => (
                <li key={`${entry.at}-${i}`} className="flex flex-wrap gap-2" dir="auto">
                  <span className="tabular-nums text-muted">{when(entry.at)}</span>
                  <span className={entry.action === "FAILED" ? "text-danger" : ""}>
                    {fa
                      ? (actionLabel[entry.action]?.[0] ?? entry.action)
                      : (actionLabel[entry.action]?.[1] ?? entry.action)}
                  </span>
                  <span>
                    {entry.product ? `${entry.product}: ` : ""}
                    {entry.name}
                  </span>
                  {entry.reason && <span className="text-muted">({entry.reason})</span>}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </Card>
  );
}
