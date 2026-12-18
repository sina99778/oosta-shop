"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/use-api";
import type { Locale } from "@/lib/i18n";
import type { AdminQueues } from "@/lib/types";
import styles from "./admin.module.css";

// Figma "07 — پنل مدیریت" sidebar icons, keyed by section path.
const icons: Record<string, string> = {
  "": "M4 19V5 M4 19h16 M8 15l3-4 3 2 5-6",
  "/orders": "m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z M4 7.5l8 4.5 8-4.5 M12 12v9",
  "/invoices": "M12 2v20 M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6",
  "/resellers": "M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z M23 21v-2a4 4 0 0 0-3-3.87 M16 3.13a4 4 0 0 1 0 7.75",
  "/orders#supplier-orders":
    "M3 7h11v9H3z M14 10h4l3 3v3h-7 M7.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z M17.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z",
  "/receipts": "M6 3h12v18l-3-2-3 2-3-2-3 2V3Z M9 8h6 M9 12h6",
  "/refunds": "M3 12a9 9 0 1 0 2.6-6.4 M3 4v4h4 M12 8v4l3 2",
  "/visits": "M4 19h16 M7 15v-4 M12 15V8 M17 15V5",
  "/tickets": "M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z",
  "/users":
    "M16 20v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z M22 20v-2a4 4 0 0 0-3-3.9 M16 3.2a4 4 0 0 1 0 7.6",
  "/products": "M4 9h16l-1 11H5L4 9Z M8 9V7a4 4 0 0 1 8 0v2",
  "/suppliers":
    "M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1 M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z M22 19v-1a4 4 0 0 0-3-3.9 M16 4.1a3 3 0 0 1 0 5.8",
  "/discount-codes":
    "M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82Z M7 7h.01",
  "/reviews": "m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3Z",
  "/blog": "M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3V4Z M9 8h6 M9 12h6",
  "/audit-logs": "M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2 M9 5a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2 M9 5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2 M9 12h6 M9 16h4",
  "/settings":
    "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z M4 12h2 M18 12h2 M12 4v2 M12 18v2 M6.3 6.3l1.4 1.4 M16.3 16.3l1.4 1.4 M6.3 17.7l1.4-1.4 M16.3 7.7l1.4-1.4",
  "/api-keys": "M15 7a4 4 0 1 1-3.9 4.9L3 20v-3h3v-3h3l2.1-2.1A4 4 0 0 1 15 7Z",
};

function NavIcon({ path }: { path: string }) {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={icons[path] ?? icons[""]} />
    </svg>
  );
}

export function AdminNav({
  locale,
  labels,
}: {
  locale: Locale;
  labels: Record<
    "products" | "orders" | "receipts" | "reviews" | "tickets" | "blog" | "api" | "settings",
    string
  >;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { logout, token, user } = useAuth();
  const { data: supplierQueue, refetch: refetchSupplier } = useApi<{
    enabled: boolean;
    count: number;
  }>(token ? "/admin/suppliers/manual/pending" : null, token ?? undefined);
  const { data: queues, refetch: refetchQueues } = useApi<AdminQueues>(
    token ? "/admin/queues" : null,
    token ?? undefined,
  );
  useEffect(() => {
    if (!token) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        refetchSupplier();
        refetchQueues();
      }
    }, 30000);
    return () => clearInterval(timer);
  }, [token, refetchSupplier, refetchQueues]);
  const [open, setOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((prev) => !prev);
      } else if (event.key === "Escape") {
        setPaletteOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const fa = locale === "fa";
  const base = `/${locale}/admin`;
  const groups: {
    label: string;
    links: { path: string; label: string; count?: number; alert?: boolean }[];
  }[] = useMemo(
    () => [
      {
        label: fa ? "عملیات روزانه" : "Operations",
        links: [
          { path: "", label: fa ? "نمای کلی" : "Overview" },
          { path: "/orders", label: labels.orders },
          {
            path: "/receipts",
            label: labels.receipts,
            count: queues?.receiptsPending,
            alert: (queues?.receiptsPending ?? 0) > 0,
          },
          {
            path: "/tickets",
            label: labels.tickets,
            count: queues?.ticketsOpen,
            alert: (queues?.ticketsOpen ?? 0) > 0,
          },
          {
            path: "/invoices",
            label: fa ? "فاکتورهای ارزی" : "Custom invoices",
            count: queues?.invoicesAction,
            alert: (queues?.invoicesAction ?? 0) > 0,
          },
          ...(supplierQueue?.enabled
            ? [
                {
                  path: "/orders#supplier-orders",
                  label: fa ? "سفارش‌های تأمین‌کننده" : "Supplier orders",
                  count: supplierQueue.count,
                  alert: supplierQueue.count > 0,
                },
              ]
            : []),
          { path: "/refunds", label: fa ? "بازپرداخت‌ها" : "Refunds" },
          { path: "/visits", label: fa ? "بازدید سایت" : "Site traffic" },
          { path: "/seo", label: fa ? "مرکز سئو" : "SEO Center" },
        ],
      },
      {
        label: fa ? "فروشگاه و رشد" : "Store & growth",
        links: [
          { path: "/products", label: labels.products },
          { path: "/suppliers", label: fa ? "تأمین‌کننده‌ها" : "Suppliers" },
          { path: "/discount-codes", label: fa ? "کدهای تخفیف" : "Discount codes" },
          {
            path: "/resellers",
            label: fa ? "همکاری در فروش" : "Resellers",
            count: queues?.topupsPending,
            alert: (queues?.topupsPending ?? 0) > 0,
          },
          { path: "/users", label: fa ? "کاربران" : "Users" },
          {
            path: "/reviews",
            label: labels.reviews,
            count: queues?.reviewsPending,
          },
          { path: "/blog", label: labels.blog },
        ],
      },
      {
        label: fa ? "مدیریت سیستم" : "System",
        links: [
          { path: "/audit-logs", label: fa ? "لاگ حسابرسی" : "Audit log" },
          { path: "/settings", label: labels.settings },
          { path: "/api-keys", label: labels.api },
        ],
      },
    ],
    [fa, labels, queues, supplierQueue],
  );
  const jumpItems = useMemo(() => {
    const items = groups.flatMap((group) =>
      group.links.map((item) => ({ ...item, group: group.label })),
    );
    items.splice(1, 0, {
      path: "/products/new",
      label: fa ? "افزودن محصول جدید" : "Add new product",
      group: fa ? "اقدام سریع" : "Quick action",
    });
    const q = paletteQuery.trim().toLowerCase();
    return q
      ? items.filter(
          (item) =>
            item.label.toLowerCase().includes(q) ||
            item.path.toLowerCase().includes(q) ||
            item.group.toLowerCase().includes(q),
        )
      : items;
  }, [fa, groups, paletteQuery]);

  const matches = (path: string) => {
    const href = base + path;
    return path
      ? pathname === href || pathname.startsWith(href + "/")
      : pathname === base || pathname === base + "/dashboard";
  };
  const activeLabel = groups.flatMap(({ links }) => links).find(({ path }) => matches(path))?.label;
  const storefront = fa ? "فروشگاه" : "Storefront";

  return (
    <>
      <div className={styles.topbar}>
        <Link href={base} className={styles.brand}>
          <Image src="/brand/oosta-mark-v1-96.webp" width={38} height={38} alt="" />
          <span>{fa ? "مدیریت اوستا" : "Oosta admin"}</span>
        </Link>
        <div className={styles.topActions}>
          <button
            type="button"
            className={styles.topJumpBtn}
            onClick={() => {
              setPaletteQuery("");
              setPaletteOpen(true);
            }}
          >
            <span>{fa ? "پرش سریع" : "Quick jump"}</span>
          </button>
          <Link href={`/${locale}`} className={styles.storeLink}>
            {storefront} <span aria-hidden="true">↗</span>
          </Link>
          <button type="button" className={styles.logout} onClick={() => void logout()}>
            {fa ? "خروج" : "Sign out"}
          </button>
        </div>
      </div>
      <aside className={styles.sidebar}>
        <Link href={base} className={styles.sideBrand}>
          <Image src="/brand/oosta-mark-v1-96.webp" width={40} height={40} alt="" />
          <span>
            <strong>{fa ? "مدیریت اوستا" : "Oosta admin"}</strong>
            {user?.email && (
              <small>
                <bdi>{user.email}</bdi>
              </small>
            )}
          </span>
        </Link>
        <button
          type="button"
          className={styles.sideSearchBtn}
          onClick={() => {
            setPaletteQuery("");
            setPaletteOpen(true);
          }}
        >
          <span>{fa ? "جستجوی بخش‌ها..." : "Jump to section..."}</span>
          <span className={styles.kbdHint} dir="ltr">
            Ctrl K
          </span>
        </button>
        <button
          type="button"
          className={styles.menuToggle}
          aria-expanded={open}
          aria-controls="admin-navigation"
          onClick={() => setOpen(!open)}
        >
          <span>{fa ? "منوی مدیریت" : "Admin menu"}</span>
          <span className={styles.menuCurrent}>{activeLabel}</span>
          <span className={styles.chevron} aria-hidden="true">
            {open ? "−" : "+"}
          </span>
        </button>
        <nav
          id="admin-navigation"
          aria-label={fa ? "بخش‌های مدیریت" : "Admin navigation"}
          className={styles.navigation}
          data-open={open}
        >
          {groups.map((group) => (
            <div className={styles.navGroup} key={group.label}>
              <p>{group.label}</p>
              {group.links.map(({ path, label, count, alert }) => (
                <Link
                  key={path}
                  href={base + path}
                  aria-current={matches(path) ? "page" : undefined}
                  onClick={() => setOpen(false)}
                >
                  <NavIcon path={path} />
                  <span className={styles.navText}>{label}</span>
                  {count ? (
                    <span className={styles.navCount} data-tone={alert ? "alert" : undefined}>
                      {count.toLocaleString(fa ? "fa-IR" : "en-US")}
                      <span className="sr-only">{fa ? " در صف" : " waiting"}</span>
                    </span>
                  ) : null}
                </Link>
              ))}
            </div>
          ))}
        </nav>
        <div className={styles.sideFoot}>
          <Link href={`/${locale}`} className={styles.backToStore}>
            <svg
              aria-hidden="true"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M14 4h6v6 M20 4l-9 9 M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
            </svg>
            {fa ? "بازگشت به فروشگاه" : "Back to the store"}
          </Link>
          <button type="button" className={styles.sideLogout} onClick={() => void logout()}>
            {fa ? "خروج" : "Sign out"}
          </button>
        </div>
      </aside>
      {paletteOpen && (
        <div
          className={styles.paletteBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label={fa ? "پرش سریع مدیریت" : "Quick jump"}
          onClick={(event) => {
            if (event.target === event.currentTarget) setPaletteOpen(false);
          }}
        >
          <div className={styles.paletteDialog}>
            <div className={styles.paletteInputRow}>
              <input
                type="search"
                autoFocus
                value={paletteQuery}
                onChange={(event) => setPaletteQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && jumpItems[0]) {
                    setPaletteOpen(false);
                    router.push(base + jumpItems[0].path);
                  }
                }}
                placeholder={fa ? "نام بخش یا مسیر را تایپ کنید..." : "Type section name or route..."}
              />
              <button
                type="button"
                className={styles.quietButton}
                onClick={() => setPaletteOpen(false)}
              >
                Esc
              </button>
            </div>
            <ul className={styles.paletteList}>
              {jumpItems.length ? (
                jumpItems.map((item) => (
                  <li key={`${item.group}:${item.path}`}>
                    <Link
                      href={base + item.path}
                      className={styles.paletteItem}
                      onClick={() => setPaletteOpen(false)}
                    >
                      <span>{item.label}</span>
                      <small>{item.group}</small>
                    </Link>
                  </li>
                ))
              ) : (
                <li className={styles.empty} style={{ padding: "12px" }}>
                  {fa ? "موردی پیدا نشد." : "No matching section."}
                </li>
              )}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}
