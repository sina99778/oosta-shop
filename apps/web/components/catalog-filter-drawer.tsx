"use client";

import { type FormEvent, type ReactNode, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { Locale } from "@/lib/i18n";
import styles from "./shop.module.css";

export function CatalogFilterDrawer({
  title,
  activeCount,
  defaultOpen,
  locale,
  children,
}: {
  title: string;
  activeCount: number;
  defaultOpen: boolean;
  locale: Locale;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const fa = locale === "fa";

  function handleChange(event: FormEvent<HTMLDivElement>) {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    const form = target.form;
    if (!form) return;
    const query = new URLSearchParams();
    new FormData(form).forEach((value, key) => {
      if (typeof value === "string" && value !== "") query.append(key, value);
    });
    const base = `/${locale}/products`;
    startTransition(() => router.push(query.size ? `${base}?${query}` : base));
  }

  return (
    <>
      <button
        type="button"
        className={styles.filterToggle}
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span>
          {title}
          {activeCount > 0 ? ` (${activeCount.toLocaleString(locale)})` : ""}
        </span>
        <span aria-hidden="true">{open ? (fa ? "بستن ▲" : "Hide ▲") : fa ? "نمایش ▼" : "Show ▼"}</span>
      </button>
      <div
        className={styles.filterBody}
        data-open={open ? "true" : "false"}
        aria-busy={pending || undefined}
        onChange={handleChange}
      >
        {children}
      </div>
    </>
  );
}
