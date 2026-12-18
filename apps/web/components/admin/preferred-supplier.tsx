"use client";

import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { useApi } from "@/lib/use-api";

type Source = {
  supplier: string;
  externalId: string;
  name: string;
  cost: string;
  currency: string;
  gap: string | null;
  eligible: boolean;
};
type Sources = {
  maxGap: string;
  preferred: { supplier: string; externalId: string } | null;
  sources: Source[];
};

// Lets the admin choose which supplier fulfils a plan with several sources.
export function PreferredSupplier({
  planId,
  token,
  fa,
}: {
  planId: string;
  token: string | undefined;
  fa: boolean;
}) {
  const path = `/admin/suppliers/plans/${planId}/preferred`;
  const { data, refetch } = useApi<Sources>(token ? path : null, token);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  if (!data || data.sources.length < 2) return null;
  const current = data.preferred ? data.preferred.supplier + ":" + data.preferred.externalId : "";
  async function choose(value: string) {
    setBusy(true);
    setMessage("");
    try {
      const [supplier, ...rest] = value.split(":");
      await api.post(
        path,
        value ? { supplier, externalId: rest.join(":") } : { clear: true },
        token,
      );
      refetch();
    } catch (error) {
      setMessage(
        error instanceof ApiError && error.code === "PREFERRED_SUPPLIER_TOO_EXPENSIVE"
          ? fa
            ? `این منبع بیش از ${data!.maxGap} دلار گران‌تر از ارزان‌ترین منبع است.`
            : `This source costs more than ${data!.maxGap} USD above the cheapest.`
          : error instanceof Error
            ? error.message
            : fa
              ? "ذخیره نشد."
              : "Not saved.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <label className="block text-sm">
      {fa ? "تأمین‌کنندهٔ ترجیحی برای خرید و تحویل" : "Preferred supplier for purchase"}
      <select
        className="mt-1 block w-full rounded-lg border border-border bg-card p-2"
        value={current}
        disabled={busy}
        onChange={(e) => void choose(e.target.value)}
      >
        <option value="">{fa ? "خودکار (ارزان‌ترین)" : "Automatic (cheapest)"}</option>
        {data.sources.map((source) => (
          <option
            key={source.supplier + ":" + source.externalId}
            value={source.supplier + ":" + source.externalId}
            disabled={!source.eligible}
          >
            {source.supplier} · {source.name} · {source.cost} {source.currency}
            {source.gap && source.gap !== "0" ? ` (+${source.gap})` : ""}
            {!source.eligible ? (fa ? " — بیش از سقف اختلاف" : " — above gap") : ""}
          </option>
        ))}
      </select>
      <span className="mt-1 block text-xs leading-6 text-muted">
        {fa
          ? `منبع انتخابی فقط تا وقتی استفاده می‌شود که حداکثر ${data.maxGap} دلار از ارزان‌ترین منبع گران‌تر باشد؛ در غیر این صورت خرید خودکار از ارزان‌ترین انجام می‌شود. قیمت مشتری همیشه از ارزان‌ترین منبع حساب می‌شود.`
          : `The chosen source is used only while it costs at most ${data.maxGap} USD above the cheapest; otherwise the cheapest is bought. Customers always pay the cheapest source's price.`}
      </span>
      {message && (
        <span role="alert" className="mt-1 block text-xs text-danger">
          {message}
        </span>
      )}
    </label>
  );
}
