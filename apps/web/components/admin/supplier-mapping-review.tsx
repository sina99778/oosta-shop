"use client";
import { useMemo, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

type ReviewOffer = {
  name: string;
  description: string;
  cost: string;
  currency: string;
  stock: number | null;
  onRequest: boolean;
  delivery: string;
  warranty: { kind: string; days: number };
  flags: string[];
  fingerprint: string;
};
type ReviewItem = {
  planId: string;
  planLabel: string;
  productName: string;
  productSlug: string;
  durationDays: number | null;
  supplier: string;
  supplierLabel: string;
  externalId: string;
  automaticVerified: boolean;
  kind: "TEXT_ONLY" | "CRITICAL" | "UNKNOWN";
  changedFields: string[];
  blocker: string | null;
  previous: ReviewOffer | null;
  current: ReviewOffer;
  catalogFetchedAt: string;
};
type Filter = "ALL" | ReviewItem["kind"];

const kindLabel: Record<ReviewItem["kind"], [string, string]> = {
  TEXT_ONLY: ["فقط متن توضیح", "Description only"],
  CRITICAL: ["تغییر شرایط", "Terms changed"],
  UNKNOWN: ["نسخهٔ قبلی ثبت نشده", "Previous version unknown"],
};
const blockerLabel: Record<string, [string, string]> = {
  OFFER_REQUIRES_REVIEW: [
    "فرایند حساس یا محصول متفاوت؛ از اینجا قابل تأیید نیست.",
    "Sensitive flow or different product; can't be approved here.",
  ],
  WARRANTY_MISMATCH: ["ضمانت پیشنهاد با پلن نمی‌خواند.", "Warranty no longer matches the plan."],
  DELIVERY_NOT_VERIFIED: [
    "نوع تحویل پیشنهاد با پلن نمی‌خواند.",
    "Delivery no longer matches the plan.",
  ],
  MAPPING_STALE: [
    "پلن بعد از این نگاشت تغییر کرده؛ در ویرایش محصول دوباره نگاشت کنید.",
    "The plan changed; remap it in the product editor.",
  ],
};
const errorLabel: Record<string, [string, string]> = {
  ...blockerLabel,
  OFFER_CHANGED: [
    "پیشنهاد دوباره تغییر کرده؛ فهرست تازه شد، دوباره بررسی کنید.",
    "The offer changed again; the list was refreshed, review it again.",
  ],
  MAPPING_CURRENT: ["این نگاشت قبلاً تأیید شده است.", "This mapping is already current."],
  NOT_FOUND: ["پلن یا نگاشت پیدا نشد.", "Plan or mapping not found."],
};

function OfferBlock({ offer, fa, title }: { offer: ReviewOffer; fa: boolean; title: string }) {
  return (
    <div className="min-w-0 rounded-xl bg-surface p-4">
      <p className="mb-2 text-xs font-semibold text-muted">{title}</p>
      <p className="text-sm font-medium" dir="auto">
        {offer.name}
      </p>
      <p className="mt-2 text-xs tabular-nums" dir="ltr">
        {offer.cost} {offer.currency} · {offer.delivery} · {offer.warranty.kind}
        {offer.warranty.days ? ` ${offer.warranty.days}d` : ""}
      </p>
      <p
        className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-words text-xs leading-6 text-muted"
        dir="auto"
      >
        {offer.description || (fa ? "بدون توضیح" : "No description")}
      </p>
      {offer.flags.length > 0 && (
        <p className="mt-2 text-xs text-danger">{offer.flags.join(" / ")}</p>
      )}
    </div>
  );
}

export function SupplierMappingReview({
  token,
  fa,
  locale,
  onApproved,
}: {
  token: string;
  fa: boolean;
  locale: string;
  onApproved?: () => void;
}) {
  const { data, error, loading, refetch } = useApi<{ items: ReviewItem[] }>(
    "/admin/suppliers/mapping-review",
    token,
  );
  const [filter, setFilter] = useState<Filter>("ALL");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const t = (pair: [string, string]) => (fa ? pair[0] : pair[1]);
  const allItems = useMemo(() => (Array.isArray(data?.items) ? data.items : []), [data]);
  const items = useMemo(
    () => allItems.filter((item) => filter === "ALL" || item.kind === filter),
    [allItems, filter],
  );
  const approvable = items.filter((item) => !item.blocker);
  const keyOf = (item: ReviewItem) => `${item.planId}:${item.supplier}:${item.externalId}`;

  async function approve(list: ReviewItem[]) {
    if (busy || !list.length) return;
    setMessage("");
    let done = 0;
    for (const item of list) {
      setBusy(keyOf(item));
      try {
        await api.post(
          "/admin/suppliers/mapping-review/approve",
          {
            planId: item.planId,
            supplier: item.supplier,
            externalId: item.externalId,
            fingerprint: item.current.fingerprint,
          },
          token,
        );
        done++;
      } catch (e) {
        const code = e instanceof ApiError ? e.code : undefined;
        setMessage(
          `${item.productName} — ${item.planLabel}: ${
            code && errorLabel[code]
              ? t(errorLabel[code])
              : fa
                ? "تأیید ناموفق بود."
                : "Approval failed."
          }`,
        );
        break;
      }
    }
    setBusy("");
    if (done) onApproved?.();
    refetch();
  }

  function approveAllShown() {
    const prompt = fa
      ? `${approvable.length.toLocaleString(locale)} نگاشت دوباره فعال و فروش آن‌ها باز می‌شود. هر مورد را بررسی کرده‌اید؟`
      : `${approvable.length} mappings will go back on sale. Have you reviewed each one?`;
    if (window.confirm(prompt)) void approve(approvable);
  }

  if (loading && !data) return null;
  if (error)
    return (
      <Card>
        <Button variant="outline" size="sm" onClick={refetch}>
          {fa ? "تلاش دوباره برای فهرست بازبینی" : "Retry mapping review"}
        </Button>
      </Card>
    );
  if (!allItems.length) return null;
  const counts = allItems.reduce<Record<string, number>>((acc, item) => {
    acc[item.kind] = (acc[item.kind] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <Card>
      <div id="mapping-review">
        <h2 className="font-semibold">
          {fa ? "بازبینی نگاشت‌های تغییرکرده" : "Changed mapping review"} (
          {allItems.length.toLocaleString(locale)})
        </h2>
        <p className="mt-2 max-w-3xl text-sm leading-7 text-muted">
          {fa
            ? "این پلن‌ها تا تأیید شما فروخته نمی‌شوند. نسخهٔ فعلی پیشنهاد را با پلن مقایسه کنید؛ تأیید فقط همین نسخهٔ نمایش‌داده‌شده را می‌پذیرد."
            : "These plans stay off sale until approved. Compare the current offer with the plan; approval accepts only the exact version shown."}
        </p>
        <div className="mt-4 flex flex-wrap gap-2" role="group">
          {(["ALL", "TEXT_ONLY", "CRITICAL", "UNKNOWN"] as const).map((key) => (
            <Button
              key={key}
              size="sm"
              variant={filter === key ? "primary" : "outline"}
              onClick={() => setFilter(key)}
              aria-pressed={filter === key}
            >
              {key === "ALL" ? (fa ? "همه" : "All") : t(kindLabel[key])} (
              {(key === "ALL" ? allItems.length : (counts[key] ?? 0)).toLocaleString(locale)})
            </Button>
          ))}
          {filter !== "ALL" && approvable.length > 1 && (
            <Button size="sm" variant="outline" disabled={!!busy} onClick={approveAllShown}>
              {fa
                ? `تأیید همهٔ ${approvable.length.toLocaleString(locale)} مورد این فهرست`
                : `Approve all ${approvable.length} shown`}
            </Button>
          )}
        </div>
        {message && (
          <p role="alert" className="mt-3 text-sm text-danger">
            {message}
          </p>
        )}
        <div className="mt-4 grid gap-4">
          {items.map((item) => (
            <details key={keyOf(item)} className="rounded-xl border border-border p-4">
              <summary className="cursor-pointer text-sm">
                <span className="font-medium" dir="auto">
                  {item.productName} — {item.planLabel}
                </span>{" "}
                · {item.supplierLabel} · {t(kindLabel[item.kind])}
                {item.changedFields.length > 0 && ` (${item.changedFields.join(", ")})`} ·{" "}
                {fa ? "موجودی" : "Stock"}:{" "}
                {item.current.stock ??
                  (item.current.onRequest ? (fa ? "استعلامی" : "On request") : "—")}
              </summary>
              <div className="mt-4 grid gap-3 md:grid-cols-2">
                {item.previous ? (
                  <OfferBlock
                    offer={item.previous}
                    fa={fa}
                    title={fa ? "نسخهٔ تأییدشدهٔ قبلی" : "Previously approved"}
                  />
                ) : (
                  <p className="rounded-xl bg-surface p-4 text-xs leading-6 text-muted">
                    {fa
                      ? "نسخهٔ قبلی پیش از فعال شدن این ابزار تغییر کرده و ذخیره نشده است. نسخهٔ فعلی را مستقیم با مشخصات پلن مقایسه کنید."
                      : "This offer changed before snapshots were kept. Compare the current offer with the plan attributes directly."}
                  </p>
                )}
                <OfferBlock
                  offer={item.current}
                  fa={fa}
                  title={fa ? "نسخهٔ فعلی" : "Current offer"}
                />
              </div>
              {item.automaticVerified && (
                <p className="mt-3 text-xs text-muted">
                  {fa
                    ? "تحویل خودکار این نگاشت قبلاً دستی تأیید شده و با تأیید دوباره حفظ می‌شود."
                    : "Automatic delivery was manually verified and stays verified after approval."}
                </p>
              )}
              <div className="mt-4 flex flex-wrap items-center gap-3">
                {item.blocker ? (
                  <p className="text-sm text-danger">
                    {t(blockerLabel[item.blocker] ?? ["مسدود", "Blocked"])}
                  </p>
                ) : (
                  <Button size="sm" disabled={!!busy} onClick={() => void approve([item])}>
                    {busy === keyOf(item)
                      ? fa
                        ? "در حال تأیید…"
                        : "Approving…"
                      : fa
                        ? "تأیید این نسخه و بازگشت به فروش"
                        : "Approve this version"}
                  </Button>
                )}
                <a
                  className="text-xs underline"
                  href={`/${locale}/products/${item.productSlug}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {fa ? "صفحهٔ محصول" : "Product page"}
                </a>
              </div>
            </details>
          ))}
        </div>
      </div>
    </Card>
  );
}
