"use client";

import type { CSSProperties } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { monogram } from "@/components/product-card";
import { api, productImageUrl } from "@/lib/api";
import { brandThemeFor } from "@/lib/brand-themes";
import { localizeCategoryName } from "@/lib/category-names";
import { formatPrice } from "@/lib/format";
import type { Locale } from "@/lib/i18n";
import type { Paginated, ProductSummary } from "@/lib/types";
import styles from "./header-search.module.css";

function productPriceLabel(item: ProductSummary, locale: Locale, fa: boolean): string {
  if (item.priceFrom != null) {
    return formatPrice(item.priceFrom, item.currency, locale);
  }
  if (item.indicativePriceFrom) {
    return formatPrice(
      item.indicativePriceFrom.amount,
      item.indicativePriceFrom.currency,
      locale,
    );
  }
  return fa ? "استعلام قیمت" : "Quote";
}

export function HeaderSearch({
  locale,
  buttonClassName,
}: {
  locale: Locale;
  buttonClassName: string;
}) {
  const fa = locale === "fa";
  const pathname = usePathname();
  const router = useRouter();
  const dialogId = useId();
  const labelId = useId();
  const inputId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const popularCacheRef = useRef<ProductSummary[] | null>(null);
  const requestIdRef = useRef(0);

  const [openPath, setOpenPath] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ProductSummary[]>([]);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  const open = openPath === pathname;

  const openModal = useCallback(() => {
    setQuery("");
    setActiveIndex(-1);
    setError(false);
    if (popularCacheRef.current) {
      setResults(popularCacheRef.current);
      setLoading(false);
    }
    setOpenPath(pathname);
  }, [pathname]);

  const closeModal = useCallback((restoreFocus = true) => {
    setOpenPath(null);
    if (restoreFocus) {
      requestAnimationFrame(() => triggerRef.current?.focus());
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setQuery("");
        setActiveIndex(-1);
        setError(false);
        setOpenPath((prev) => {
          if (prev === pathname) {
            requestAnimationFrame(() => triggerRef.current?.focus());
            return null;
          }
          if (popularCacheRef.current) {
            setResults(popularCacheRef.current);
            setLoading(false);
          }
          return pathname;
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusTimer = requestAnimationFrame(() => inputRef.current?.focus());
    return () => {
      cancelAnimationFrame(focusTimer);
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    const delay = trimmed ? 200 : 0;

    const timer = window.setTimeout(async () => {
      if (!trimmed && popularCacheRef.current) {
        setResults(popularCacheRef.current);
        setLoading(false);
        setError(false);
        return;
      }

      const reqId = ++requestIdRef.current;
      setLoading(true);
      setError(false);

      try {
        const params = new URLSearchParams({
          page: "1",
          pageSize: "6",
          sort: trimmed ? "recommended" : "bestselling",
        });
        if (trimmed) params.set("q", trimmed);

        const data = await api.get<Paginated<ProductSummary>>(`/products?${params}`);
        if (requestIdRef.current !== reqId) return;

        const items = Array.isArray(data?.items) ? data.items : [];
        if (!trimmed) popularCacheRef.current = items;
        setResults(items);
        setActiveIndex(-1);
      } catch {
        if (requestIdRef.current !== reqId) return;
        setError(true);
      } finally {
        if (requestIdRef.current === reqId) setLoading(false);
      }
    }, delay);

    return () => window.clearTimeout(timer);
  }, [open, query]);

  const trimmed = query.trim();
  const catalogHref = trimmed
    ? `/${locale}/products?q=${encodeURIComponent(trimmed)}`
    : `/${locale}/products`;

  function handleDialogKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      closeModal(true);
      return;
    }
    if (event.key === "ArrowDown") {
      if (results.length === 0) return;
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % results.length);
      return;
    }
    if (event.key === "ArrowUp") {
      if (results.length === 0) return;
      event.preventDefault();
      setActiveIndex((prev) => (prev <= 0 ? results.length - 1 : prev - 1));
      return;
    }
    if (event.key === "Enter") {
      const target = activeIndex >= 0 ? results[activeIndex] : undefined;
      if (target) {
        event.preventDefault();
        closeModal(false);
        router.push(`/${locale}/products/${target.slug}`);
      } else if (trimmed) {
        event.preventDefault();
        closeModal(false);
        router.push(catalogHref);
      }
    }
  }

  return (
    <>
      <button
        type="button"
        ref={triggerRef}
        className={`oosta-button ${buttonClassName}`}
        data-button-variant="outline"
        aria-label={fa ? "جست‌وجوی محصولات" : "Search products"}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? dialogId : undefined}
        title={fa ? "جست‌وجو (Ctrl+K)" : "Search (Ctrl+K)"}
        onClick={openModal}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          focusable="false"
        >
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className={styles.backdrop}
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) closeModal(true);
            }}
          >
            <div
              id={dialogId}
              role="dialog"
              aria-modal="true"
              aria-labelledby={labelId}
              className={styles.dialog}
              onKeyDown={handleDialogKeyDown}
            >
              <h2 id={labelId} className="sr-only">
                {fa ? "جست‌وجوی سریع محصولات" : "Quick product search"}
              </h2>

              <div className={styles.inputRow}>
                <svg
                  className={styles.inputIcon}
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  focusable="false"
                >
                  <circle cx="11" cy="11" r="7" />
                  <path d="m20 20-3.5-3.5" />
                </svg>

                <label htmlFor={inputId} className="sr-only">
                  {fa ? "نام ابزار یا اشتراک" : "Tool or subscription name"}
                </label>
                <input
                  id={inputId}
                  ref={inputRef}
                  type="search"
                  dir="auto"
                  maxLength={100}
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setActiveIndex(-1);
                  }}
                  placeholder={
                    fa
                      ? "جست‌وجوی سریع (ChatGPT، Claude، Cursor...)"
                      : "Quick search (ChatGPT, Claude, Cursor...)"
                  }
                  className={styles.input}
                  autoComplete="off"
                />

                {query && (
                  <button
                    type="button"
                    className={styles.clearBtn}
                    aria-label={fa ? "پاک کردن جست‌وجو" : "Clear search"}
                    onClick={() => {
                      setQuery("");
                      setActiveIndex(-1);
                      inputRef.current?.focus();
                    }}
                  >
                    <svg
                      width="15"
                      height="15"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      aria-hidden="true"
                      focusable="false"
                    >
                      <path d="M18 6 6 18M6 6l12 12" />
                    </svg>
                  </button>
                )}

                <button
                  type="button"
                  className={styles.escBtn}
                  onClick={() => closeModal(true)}
                  aria-label={fa ? "بستن جست‌وجو" : "Close search"}
                >
                  ESC
                </button>
              </div>

              <div className={styles.body} role="listbox" aria-label={fa ? "نتایج جست‌وجو" : "Search results"}>
                {loading && results.length === 0 ? (
                  <p className={styles.status}>
                    {fa ? "در حال جست‌وجو..." : "Searching..."}
                  </p>
                ) : error ? (
                  <p className={styles.status}>
                    {fa
                      ? "خطا در دریافت نتایج؛ با اینتر در صفحه محصولات ببین."
                      : "Could not load quick results; press Enter to search the catalog."}
                  </p>
                ) : results.length === 0 ? (
                  <p className={styles.empty}>
                    {fa
                      ? "محصولی با این عبارت پیدا نشد."
                      : "No matching products found."}
                  </p>
                ) : (
                  <>
                    <div className={styles.sectionLabel}>
                      {trimmed
                        ? fa
                          ? "نتایج مرتبط"
                          : "Matching products"
                        : fa
                          ? "پرفروش‌ترین سرویس‌ها"
                          : "Popular services"}
                    </div>
                    {results.map((item, idx) => {
                      const img = productImageUrl(item);
                      const theme = brandThemeFor(item);
                      const medallionStyle = {
                        "--brand-from": theme.from,
                        "--brand-mid": theme.mid,
                      } as CSSProperties;
                      return (
                        <Link
                          key={item.id}
                          prefetch={false}
                          href={`/${locale}/products/${item.slug}`}
                          role="option"
                          aria-selected={activeIndex === idx}
                          data-active={activeIndex === idx ? "true" : undefined}
                          className={styles.result}
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => closeModal(false)}
                        >
                          <span className={styles.medallion} style={medallionStyle} aria-hidden="true">
                            {img ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={img} alt="" loading="lazy" />
                            ) : (
                              <span className={styles.monogram}>{monogram(item.name)}</span>
                            )}
                          </span>
                          <span className={styles.meta}>
                            <span className={styles.title}>{item.name}</span>
                            <span className={styles.cat}>
                              {localizeCategoryName(item.category.slug, item.category.name, locale)}
                            </span>
                          </span>
                          <span className={styles.price}>
                            {productPriceLabel(item, locale, fa)}
                          </span>
                        </Link>
                      );
                    })}
                  </>
                )}
              </div>

              <div className={styles.footer}>
                <Link
                  prefetch={false}
                  href={catalogHref}
                  className={styles.allLink}
                  onClick={() => closeModal(false)}
                >
                  {trimmed
                    ? fa
                      ? `مشاهده همه نتایج «${trimmed}»`
                      : `View all results for "${trimmed}"`
                    : fa
                      ? "مشاهده همه محصولات"
                      : "Browse all products"}
                </Link>
                <span className={styles.hints} aria-hidden="true">
                  <span>
                    <kbd>↑↓</kbd> {fa ? "انتخاب" : "Select"}
                  </span>
                  <span>
                    <kbd>↵</kbd> {fa ? "ورود" : "Open"}
                  </span>
                  <span>
                    <kbd>Ctrl+K</kbd>
                  </span>
                </span>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
