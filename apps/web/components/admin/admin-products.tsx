"use client";

import Link from "next/link";
import { useState } from "react";
import type { FormEvent } from "react";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/use-api";
import { api, ApiError } from "@/lib/api";
import { QueryError } from "@/components/query-error";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { assetUrl } from "@/lib/api";
import { downloadCsv } from "@/lib/csv-export";
import type { Locale } from "@/lib/i18n";
import type { Dictionary } from "@/app/[locale]/dictionaries";
import styles from "./admin.module.css";

type AdminProduct = {
  id: string;
  name: string;
  slug: string;
  type: string;
  isActive: boolean;
  hasImage?: boolean;
  image?: string | null;
  planCount: number;
  inventory: { available: number; reserved: number; sold: number; paused: number };
  sources: { internal: number; supplier: number };
  category: { name: string };
};

export function AdminProducts({ locale, dict }: { locale: Locale; dict: Dictionary }) {
  const { token } = useAuth();
  const t = dict.admin;
  const fa = locale === "fa";
  const number = new Intl.NumberFormat(locale);
  const [search, setSearch] = useState("");
  const [stockFilter, setStockFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toggleErr, setToggleErr] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const bust = `?_r=${reload}`;
  const products = useApi<{ products: AdminProduct[] }>(
    token ? `/admin/products${bust}` : null,
    token ?? undefined,
  );

  const [showCat, setShowCat] = useState(false);
  const [cName, setCName] = useState("");
  const [cSlug, setCSlug] = useState("");
  const [cErr, setCErr] = useState<string | null>(null);
  const [cBusy, setCBusy] = useState(false);
  const normalize = (text: string) =>
    text
      .normalize("NFKC")
      .replace(/[يى]/g, "ی")
      .replace(/ك/g, "ک")
      .toLocaleLowerCase(locale)
      .trim();
  const term = normalize(search);
  const low = (product: AdminProduct) =>
    product.isActive && product.sources.internal > 0 && product.inventory.available <= 5;
  const all = products.data?.products;
  const categoryNames = all
    ? [...new Set(all.map((p) => p.category.name))].sort((a, b) => a.localeCompare(b, locale))
    : [];
  const matching = all?.filter(
    (product) =>
      (!categoryFilter || product.category.name === categoryFilter) &&
      normalize(`${product.name} ${product.slug} ${product.category.name}`).includes(term) &&
      (stockFilter === "all" ||
        (stockFilter === "low" && low(product)) ||
        (stockFilter === "supplier" && product.isActive && product.sources.supplier > 0) ||
        (stockFilter === "inactive" && !product.isActive)),
  );

  async function toggleProductActive(product: AdminProduct) {
    setBusyId(product.id);
    setToggleErr(null);
    try {
      await api.patch(`/admin/products/${product.id}`, { isActive: !product.isActive }, token ?? undefined);
      setReload((r) => r + 1);
    } catch (err) {
      setToggleErr(err instanceof ApiError ? err.message : dict.common.somethingWrong);
    } finally {
      setBusyId(null);
    }
  }

  function exportCsv() {
    if (!matching?.length) return;
    downloadCsv(
      "oosta-products.csv",
      ["Name", "Slug", "Category", "Active", "Plans", "Available", "Reserved", "Sold", "SupplierPlans"],
      matching.map((p) => [
        p.name,
        p.slug,
        p.category.name,
        p.isActive ? "ACTIVE" : "INACTIVE",
        p.planCount,
        p.inventory.available,
        p.inventory.reserved,
        p.inventory.sold,
        p.sources.supplier,
      ]),
    );
  }

  async function createCategory(event: FormEvent) {
    event.preventDefault();
    setCBusy(true);
    setCErr(null);
    try {
      await api.post("/admin/categories", { name: cName, slug: cSlug }, token ?? undefined);
      setCName("");
      setCSlug("");
      setShowCat(false);
      setReload((r) => r + 1);
    } catch (err) {
      setCErr(err instanceof ApiError ? err.message : dict.common.somethingWrong);
    } finally {
      setCBusy(false);
    }
  }

  return (
    <div className={styles.dashboard}>
      <header className={styles.dashboardHeader}>
        <div>
          <h1>{t.products}</h1>
          {all && (
            <p className={styles.today}>
              {number.format(all.length)} {fa ? "محصول" : "products"} ·{" "}
              {number.format(all.filter((product) => product.isActive).length)}{" "}
              {fa ? "فعال" : "active"} · {number.format(all.filter(low).length)}{" "}
              {fa ? "با موجودی داخلی کم" : "low on internal stock"}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={styles.quietButton}
            disabled={!matching?.length}
            onClick={exportCsv}
          >
            {fa ? "خروجی CSV" : "Export CSV"}
          </button>
          <button
            type="button"
            className={styles.quietButton}
            aria-expanded={showCat}
            aria-controls="new-category-form"
            onClick={() => setShowCat((s) => !s)}
          >
            {t.newCategory}
          </button>
          <Link href={`/${locale}/admin/products/new`} className={styles.primaryLink}>
            <span aria-hidden="true">+</span>
            {t.newProduct}
          </Link>
        </div>
      </header>

      {showCat && (
        <section className={styles.panel} id="new-category-form">
          <h3 className="mb-3 font-semibold">{t.newCategory}</h3>
          <form onSubmit={createCategory} className="flex flex-wrap items-end gap-2">
            <label className={`${styles.filterField} min-w-40 flex-1`}>
              <span>{t.name}</span>
              <Input value={cName} onChange={(e) => setCName(e.target.value)} required />
            </label>
            <label className={`${styles.filterField} min-w-40 flex-1`}>
              <span>{t.slug}</span>
              <Input value={cSlug} onChange={(e) => setCSlug(e.target.value)} required dir="ltr" />
            </label>
            <Button type="submit" disabled={cBusy}>
              {cBusy ? t.saving : t.create}
            </Button>
          </form>
          {cErr && (
            <p role="alert" className="mt-2 text-sm text-danger">
              {cErr}
            </p>
          )}
        </section>
      )}

      <div className={styles.orderFilters}>
        <div
          className={styles.pills}
          role="group"
          aria-label={fa ? "فیلتر موجودی" : "Inventory filter"}
        >
          {(
            [
              ["all", dict.common.all],
              ["low", fa ? "موجودی داخلی کم یا صفر" : "Low or empty internal stock"],
              ["supplier", fa ? "دارای پلن تأمین‌کننده" : "Has a supplier plan"],
              ["inactive", t.inactive],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={stockFilter === key}
              onClick={() => setStockFilter(key)}
            >
              {label}
            </button>
          ))}
          {categoryNames.length > 0 && (
            <label className={styles.moreStatus}>
              <span className="sr-only">{fa ? "دسته‌بندی" : "Category"}</span>
              <select
                value={categoryFilter}
                data-active={categoryFilter ? true : undefined}
                onChange={(event) => setCategoryFilter(event.target.value)}
              >
                <option value="">{fa ? "همه دسته‌ها" : "All categories"}</option>
                {categoryNames.map((catName) => (
                  <option key={catName} value={catName}>
                    {catName}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <label className={styles.searchBox}>
          <span className="sr-only">{fa ? "جست‌وجوی محصول" : "Find a product"}</span>
          <svg
            aria-hidden="true"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <Input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={fa ? "جست‌وجوی نام، شناسه یا دسته‌بندی" : "Name, slug or category"}
          />
        </label>
      </div>
      {matching && (
        <p aria-live="polite" className="sr-only">
          {number.format(matching.length)} {dict.products.results}
        </p>
      )}
      {toggleErr && (
        <p role="alert" className="text-sm text-danger">
          {toggleErr}
        </p>
      )}

      <section className={`${styles.panel} ${styles.tablePanel}`}>
        {products.loading ? (
          <div role="status" className={styles.empty}>
            <Spinner className="size-5" />
            <span className="sr-only">{dict.common.loading}</span>
          </div>
        ) : products.error ? (
          <QueryError message={dict.common.somethingWrong} onRetry={products.refetch} />
        ) : !matching?.length ? (
          <p className={styles.empty}>
            {term || stockFilter !== "all" ? dict.products.empty : dict.home.noProducts}
          </p>
        ) : (
          <table className={styles.ordersTable}>
            <thead>
              <tr>
                <th scope="col">{fa ? "محصول" : "Product"}</th>
                <th scope="col">{fa ? "دسته‌بندی" : "Category"}</th>
                <th scope="col">{fa ? "پلن‌ها" : "Plans"}</th>
                <th scope="col">{fa ? "موجودی" : "Inventory"}</th>
                <th scope="col">{fa ? "وضعیت" : "Status"}</th>
                <th scope="col">
                  <span className="sr-only">{t.manage}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {matching.map((p) => (
                <tr key={p.id}>
                  <td data-label={fa ? "محصول" : "Product"}>
                    <div className={styles.productIdentity}>
                      <span className={styles.productTile} aria-hidden="true">
                        {p.hasImage ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={`${assetUrl(`/products/${p.id}/image`)}?v=${reload}`}
                            alt=""
                            loading="lazy"
                          />
                        ) : (
                          p.name.slice(0, 2)
                        )}
                      </span>
                      <span className="min-w-0 [overflow-wrap:anywhere]">
                        <strong className={styles.customerName} dir="auto">
                          {p.name}
                        </strong>
                        <small className={styles.customerContact} dir="ltr">
                          /{p.slug}
                        </small>
                      </span>
                    </div>
                  </td>
                  <td data-label={fa ? "دسته‌بندی" : "Category"} dir="auto">
                    {p.category.name}
                  </td>
                  <td data-label={fa ? "پلن‌ها" : "Plans"}>{number.format(p.planCount)}</td>
                  <td data-label={fa ? "موجودی" : "Inventory"}>
                    <span className={styles.productCounts}>
                      <span
                        className={styles.stockCount}
                        data-level={
                          p.sources.internal > 0 && p.inventory.available <= 2
                            ? "low"
                            : p.sources.internal > 0 && p.inventory.available <= 5
                              ? "warn"
                              : undefined
                        }
                      >
                        {number.format(p.inventory.available)}{" "}
                        {fa ? "آزاد داخلی" : "available internally"}
                      </span>
                      <small>
                        {number.format(p.inventory.reserved)} {fa ? "رزرو" : "reserved"} ·{" "}
                        {number.format(p.inventory.sold)} {fa ? "فروخته‌شده" : "sold"}
                        {p.inventory.paused > 0 && (
                          <>
                            {" "}
                            · {number.format(p.inventory.paused)}{" "}
                            {fa ? "در پلن غیرفعال" : "on inactive plans"}
                          </>
                        )}
                      </small>
                      {p.sources.supplier > 0 && (
                        <small className="text-primary">
                          {number.format(p.sources.supplier)}{" "}
                          {fa ? "پلن تأمین‌کننده" : "supplier plans"}
                        </small>
                      )}
                    </span>
                  </td>
                  <td data-label={fa ? "وضعیت" : "Status"}>
                    <span className={styles.statusPill} data-tone={p.isActive ? "paid" : "neutral"}>
                      <span aria-hidden="true" />
                      {p.isActive ? t.active : t.inactive}
                    </span>
                  </td>
                  <td className={styles.orderAction}>
                    <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                      <button
                        type="button"
                        className={styles.quietButton}
                        disabled={busyId === p.id}
                        onClick={() => void toggleProductActive(p)}
                      >
                        {p.isActive ? (fa ? "توقف" : "Pause") : fa ? "فعال‌سازی" : "Enable"}
                      </button>
                      <Link
                        href={`/${locale}/admin/products/${p.id}`}
                        className={styles.rowButton}
                        aria-label={`${t.manage} ${p.name}`}
                      >
                        {t.manage}
                      </Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
