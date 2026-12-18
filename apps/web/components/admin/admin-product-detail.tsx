"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/use-api";
import { api, ApiError, assetUrl } from "@/lib/api";
import { Container } from "@/components/ui/container";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { SeoAssistant } from "@/components/admin/seo-assistant";
import { PlanRow, type EditablePlan } from "@/components/admin/plan-row";
import { QueryError } from "@/components/query-error";
import styles from "./admin.module.css";
import type { Locale } from "@/lib/i18n";
import type { Category, ProductType, SpecRow } from "@/lib/types";
import type { Dictionary } from "@/app/[locale]/dictionaries";

type AdminProductDetailDto = {
  id: string;
  name: string;
  slug: string;
  shortDescription: string | null;
  description: string;
  metaTitle: string | null;
  metaDescription: string | null;
  specs: SpecRow[];
  isFeatured: boolean;
  image: string | null;
  hasImage: boolean;
  galleryImageIds: string[];
  type: ProductType;
  isActive: boolean;
  category: { id: string; name: string; slug: string };
  plans: EditablePlan[];
};

const selectClass = "h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm";
const productTypes: ProductType[] = ["ACCOUNT", "LICENSE", "GIFTCARD"];

export function AdminProductDetail({
  locale,
  productId,
  dict,
}: {
  locale: Locale;
  productId: string;
  dict: Dictionary;
}) {
  const { token } = useAuth();
  const t = dict.admin;
  const fa = locale === "fa";
  const [reload, setReload] = useState(0);
  const { data, loading, refetch } = useApi<{ product: AdminProductDetailDto }>(
    token ? `/admin/products/${productId}?_r=${reload}` : null,
    token ?? undefined,
  );
  const categories = useApi<{ categories: Category[] }>(
    token ? "/admin/categories" : null,
    token ?? undefined,
  );

  // Editable product details (synced from the loaded product).
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [shortDesc, setShortDesc] = useState("");
  const [desc, setDesc] = useState("");
  const [metaTitle, setMetaTitle] = useState("");
  const [metaDescription, setMetaDescription] = useState("");
  const [specs, setSpecs] = useState<SpecRow[]>([]);
  const [featured, setFeatured] = useState(false);
  const [type, setType] = useState<ProductType>("ACCOUNT");
  const [catId, setCatId] = useState("");
  const [active, setActive] = useState(true);
  const [savingDetails, setSavingDetails] = useState(false);
  const [detailsMsg, setDetailsMsg] = useState<string | null>(null);

  useEffect(() => {
    if (data?.product) {
      const p = data.product;
      queueMicrotask(() => {
        setName(p.name);
        setSlug(p.slug);
        setShortDesc(p.shortDescription ?? "");
        setDesc(p.description);
        setMetaTitle(p.metaTitle ?? "");
        setMetaDescription(p.metaDescription ?? "");
        setSpecs(p.specs.length ? p.specs : []);
        setFeatured(p.isFeatured);
        setType(p.type);
        setCatId(p.category.id);
        setActive(p.isActive);
      });
    }
  }, [data]);

  const [imgFile, setImgFile] = useState<File | null>(null);
  const [galFile, setGalFile] = useState<File | null>(null);
  const [imgBusy, setImgBusy] = useState(false);
  const [imgMsg, setImgMsg] = useState<string | null>(null);

  const [plLabel, setPlLabel] = useState("");
  const [plPrice, setPlPrice] = useState("");
  const [plSale, setPlSale] = useState("");
  const [plBusy, setPlBusy] = useState(false);
  const [plErr, setPlErr] = useState<string | null>(null);

  const [bulkPlan, setBulkPlan] = useState("");
  const [bulkText, setBulkText] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkMsg, setBulkMsg] = useState<string | null>(null);

  if (loading) {
    return (
      <Container className="py-20 text-center">
        <Spinner className="size-6" />
      </Container>
    );
  }
  if (!data) {
    return (
      <Container className="py-20">
        <QueryError message={dict.common.somethingWrong} onRetry={refetch} />
      </Container>
    );
  }
  const product = data.product;
  const internalPlans = product.plans.filter((plan) => plan.source !== "SUPPLIER");
  const selectedBulkPlan = internalPlans.some((plan) => plan.id === bulkPlan)
    ? bulkPlan
    : !bulkPlan && internalPlans.length === 1
      ? internalPlans[0].id
      : "";
  const imageUrl = product.hasImage
    ? `${assetUrl(`/products/${product.id}/image`)}?v=${reload}`
    : null;

  async function saveDetails(event: FormEvent) {
    event.preventDefault();
    setSavingDetails(true);
    setDetailsMsg(null);
    try {
      await api.patch(
        `/admin/products/${product.id}`,
        {
          name,
          slug,
          shortDescription: shortDesc.trim() || null,
          description: desc,
          metaTitle: metaTitle.trim() || null,
          metaDescription: metaDescription.trim() || null,
          specs: specs.filter((s) => s.label.trim() || s.value.trim()),
          isFeatured: featured,
          type,
          categoryId: catId,
          isActive: active,
        },
        token ?? undefined,
      );
      setDetailsMsg(t.saved);
      setReload((r) => r + 1);
    } catch (err) {
      setDetailsMsg(err instanceof ApiError ? err.message : dict.common.somethingWrong);
    } finally {
      setSavingDetails(false);
    }
  }

  async function uploadPrimary() {
    if (!imgFile || !token) return;
    setImgBusy(true);
    setImgMsg(null);
    try {
      const form = new FormData();
      form.append("image", imgFile);
      await api.upload(`/admin/products/${product.id}/image`, form, token);
      setImgFile(null);
      setReload((r) => r + 1);
    } catch (err) {
      setImgMsg(err instanceof ApiError ? err.message : dict.common.somethingWrong);
    } finally {
      setImgBusy(false);
    }
  }

  async function removePrimary() {
    if (!token) return;
    setImgBusy(true);
    try {
      await api.del(`/admin/products/${product.id}/image`, token);
      setReload((r) => r + 1);
    } catch {
      setImgMsg(dict.common.somethingWrong);
    } finally {
      setImgBusy(false);
    }
  }

  async function addGalleryImage() {
    if (!galFile || !token) return;
    setImgBusy(true);
    setImgMsg(null);
    try {
      const form = new FormData();
      form.append("image", galFile);
      await api.upload(`/admin/products/${product.id}/images`, form, token);
      setGalFile(null);
      setReload((r) => r + 1);
    } catch (err) {
      setImgMsg(err instanceof ApiError ? err.message : dict.common.somethingWrong);
    } finally {
      setImgBusy(false);
    }
  }

  async function removeGalleryImage(imageId: string) {
    if (!token) return;
    try {
      await api.del(`/admin/product-images/${imageId}`, token);
      setReload((r) => r + 1);
    } catch {
      setImgMsg(dict.common.somethingWrong);
    }
  }

  async function addPlan(event: FormEvent) {
    event.preventDefault();
    setPlBusy(true);
    setPlErr(null);
    try {
      const payload: Record<string, unknown> = { label: plLabel, price: Number(plPrice) };
      if (plSale.trim()) payload.salePrice = Number(plSale);
      await api.post(`/admin/products/${product.id}/plans`, payload, token ?? undefined);
      setPlLabel("");
      setPlPrice("");
      setPlSale("");
      setReload((r) => r + 1);
    } catch (err) {
      setPlErr(err instanceof ApiError ? err.message : dict.common.somethingWrong);
    } finally {
      setPlBusy(false);
    }
  }

  function parseBulk(): Array<{
    accountEmail?: string;
    accountPassword?: string;
    licenseKey?: string;
    giftCardCode?: string;
  }> {
    return bulkText
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        if (product.type === "ACCOUNT") {
          const [email, ...rest] = line.split(",");
          return { accountEmail: (email ?? "").trim(), accountPassword: rest.join(",").trim() };
        }
        if (product.type === "LICENSE") return { licenseKey: line };
        return { giftCardCode: line };
      });
  }

  async function importBulk(event: FormEvent) {
    event.preventDefault();
    if (!selectedBulkPlan || bulkBusy || !token) return;
    setBulkBusy(true);
    setBulkMsg(null);
    try {
      const res = await api.post<{ created: number }>(
        "/admin/inventory/bulk",
        { planId: selectedBulkPlan, items: parseBulk() },
        token ?? undefined,
      );
      setBulkMsg(`${t.imported}: ${res.created}`);
      setBulkText("");
      setReload((r) => r + 1);
    } catch (err) {
      setBulkMsg(err instanceof ApiError ? err.message : dict.common.somethingWrong);
    } finally {
      setBulkBusy(false);
    }
  }

  const bulkHelp =
    product.type === "ACCOUNT"
      ? t.bulkAccountHelp
      : product.type === "LICENSE"
        ? t.bulkLicenseHelp
        : t.bulkGiftcardHelp;

  return (
    <div className={styles.dashboard}>
      <header className={styles.dashboardHeader}>
        <div>
          <Link href={`/${locale}/admin/products`} className={styles.backLink}>
            {fa ? "→" : "←"} {t.back}
          </Link>
          <h1 className="min-w-0 break-words">{product.name}</h1>
          <p className={styles.today} dir="ltr">
            /{product.slug}
          </p>
        </div>
        <div className={styles.headerActions}>
          {product.isFeatured && <Badge tone="primary">{t.featured}</Badge>}
          <Badge tone={product.isActive ? "success" : "muted"}>
            {product.isActive ? t.active : t.inactive}
          </Badge>
          <a
            href={`/${locale}/products/${encodeURIComponent(product.slug)}`}
            target="_blank"
            rel="noopener noreferrer"
            className={styles.secondaryLink}
          >
            {fa ? "مشاهده در سایت" : "View on site"}
          </a>
        </div>
      </header>
      <div className={styles.editorGrid}>
        <div className={styles.editorMain}>
          <Card id="product-details" className="space-y-3 scroll-mt-24">
            <h2 className="font-semibold">{t.editDetails}</h2>
            <form onSubmit={saveDetails} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block">
                    <span className="mb-1 block text-sm text-muted">{t.name}</span>
                    <Input value={name} onChange={(e) => setName(e.target.value)} required />
                  </label>
                </div>
                <div>
                  <label className="block">
                    <span className="mb-1 block text-sm text-muted">{t.slug}</span>
                    <Input
                      value={slug}
                      onChange={(e) => setSlug(e.target.value)}
                      required
                      dir="ltr"
                    />
                  </label>
                </div>
              </div>
              <div>
                <label className="block">
                  <span className="mb-1 block text-sm text-muted">{t.shortDescription}</span>
                  <Input value={shortDesc} onChange={(e) => setShortDesc(e.target.value)} />
                </label>
              </div>
              <div>
                <label className="block">
                  <span className="mb-1 block text-sm text-muted">{t.description}</span>
                  <textarea
                    value={desc}
                    onChange={(e) => setDesc(e.target.value)}
                    rows={6}
                    required
                    className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-primary"
                  />
                </label>
                <p className="mt-1 text-xs text-muted">{t.markdownHint}</p>
              </div>

              {/* SEO */}
              <div className="rounded-lg border border-border p-3">
                <p className="mb-2 text-sm font-medium">{t.seo}</p>
                <div className="space-y-2">
                  <Input
                    placeholder={t.metaTitle}
                    value={metaTitle}
                    onChange={(e) => setMetaTitle(e.target.value)}
                  />
                  <textarea
                    placeholder={t.metaDescription}
                    value={metaDescription}
                    onChange={(e) => setMetaDescription(e.target.value)}
                    rows={2}
                    className="w-full rounded-xl border border-border bg-surface px-3.5 py-2.5 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/30"
                  />
                  <p className="text-xs text-muted">{t.seoHint}</p>
                </div>
              </div>

              {/* Specifications editor */}
              <div>
                <label className="mb-1 block text-sm text-muted">{t.specifications}</label>
                <div className="space-y-2">
                  {specs.map((row, i) => (
                    <div key={i} className="flex gap-2">
                      <Input
                        placeholder={t.specLabel}
                        value={row.label}
                        onChange={(e) =>
                          setSpecs((s) =>
                            s.map((r, j) => (j === i ? { ...r, label: e.target.value } : r)),
                          )
                        }
                        className="w-1/3"
                      />
                      <Input
                        placeholder={t.specValue}
                        value={row.value}
                        onChange={(e) =>
                          setSpecs((s) =>
                            s.map((r, j) => (j === i ? { ...r, value: e.target.value } : r)),
                          )
                        }
                        className="flex-1"
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setSpecs((s) => s.filter((_, j) => j !== i))}
                      >
                        ✕
                      </Button>
                    </div>
                  ))}
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="mt-2"
                  onClick={() => setSpecs((s) => [...s, { label: "", value: "" }])}
                >
                  + {t.addSpec}
                </Button>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block">
                    <span className="mb-1 block text-sm text-muted">{t.category}</span>
                    <select
                      value={catId}
                      onChange={(e) => setCatId(e.target.value)}
                      required
                      className={selectClass}
                    >
                      {categories.data?.categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <div>
                  <label className="block">
                    <span className="mb-1 block text-sm text-muted">{t.type}</span>
                    <select
                      value={type}
                      onChange={(e) => setType(e.target.value as ProductType)}
                      className={selectClass}
                    >
                      {productTypes.map((tp) => (
                        <option key={tp} value={tp}>
                          {tp}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>
              <div className="flex flex-wrap gap-4">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={active}
                    onChange={(e) => setActive(e.target.checked)}
                    className="accent-primary"
                  />
                  {t.active}
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={featured}
                    onChange={(e) => setFeatured(e.target.checked)}
                    className="accent-primary"
                  />
                  {t.featured}
                </label>
              </div>
              {detailsMsg && <p className="text-sm text-muted">{detailsMsg}</p>}
              <Button type="submit" disabled={savingDetails}>
                {savingDetails ? t.saving : t.save}
              </Button>
            </form>
          </Card>
          {/* Plans with sale price */}
          <Card id="product-plans" className="scroll-mt-24">
            <h2 className="mb-3 font-semibold">{t.plans}</h2>
            <div className="space-y-2">
              {product.plans.map((pl) => (
                <PlanRow
                  key={pl.id}
                  plan={pl}
                  dict={dict}
                  token={token ?? undefined}
                  onChanged={() => setReload((r) => r + 1)}
                />
              ))}
            </div>
            <form onSubmit={addPlan} className="mt-4 flex flex-wrap items-end gap-2">
              <Input
                placeholder={t.planLabel}
                value={plLabel}
                onChange={(e) => setPlLabel(e.target.value)}
                required
                className="min-w-32 flex-1"
              />
              <Input
                placeholder={t.price}
                type="number"
                value={plPrice}
                onChange={(e) => setPlPrice(e.target.value)}
                required
                className="w-32"
              />
              <Input
                placeholder={t.salePrice}
                type="number"
                value={plSale}
                onChange={(e) => setPlSale(e.target.value)}
                className="w-32"
              />
              <Button type="submit" disabled={plBusy}>
                {plBusy ? t.saving : t.addPlan}
              </Button>
            </form>
            {plErr && <p className="mt-2 text-sm text-danger">{plErr}</p>}
          </Card>

          <div className={styles.editorPair}>
            <Card id="product-inventory" className="scroll-mt-24">
              <h2 className="font-semibold">{t.bulkImport}</h2>
              {internalPlans.length === 0 ? (
                <p className="mt-2 text-sm text-muted">
                  {fa
                    ? "برای افزودن موجودی، ابتدا یک پلن با منبع داخلی بساز."
                    : "Create an internal plan before adding stock."}
                </p>
              ) : (
                <>
                  <p className="mb-3 mt-1 text-xs text-muted">{bulkHelp}</p>
                  <form onSubmit={importBulk} className="space-y-2">
                    <select
                      value={selectedBulkPlan}
                      onChange={(e) => setBulkPlan(e.target.value)}
                      required
                      aria-label={t.selectPlan}
                      className={selectClass}
                    >
                      <option value="" disabled>
                        {t.selectPlan}
                      </option>
                      {internalPlans.map((pl) => (
                        <option key={pl.id} value={pl.id}>
                          {pl.label}
                          {!pl.isActive ? ` · ${t.inactive}` : ""}
                        </option>
                      ))}
                    </select>
                    <textarea
                      value={bulkText}
                      onChange={(e) => {
                        if (e.target.value.trim() && selectedBulkPlan && !bulkPlan)
                          setBulkPlan(selectedBulkPlan);
                        setBulkText(e.target.value);
                      }}
                      rows={5}
                      required
                      aria-label={t.bulkImport}
                      spellCheck={false}
                      autoComplete="off"
                      className="w-full rounded-lg border border-border bg-surface px-3 py-2 font-mono text-sm outline-none focus:border-primary"
                      dir="ltr"
                    />
                    {bulkMsg && <p className="text-sm text-muted">{bulkMsg}</p>}
                    <Button
                      type="submit"
                      disabled={bulkBusy || !selectedBulkPlan || !bulkText.trim()}
                    >
                      {bulkBusy ? t.saving : t.import}
                    </Button>
                  </form>
                </>
              )}
            </Card>
            <Card className="space-y-4">
              <h2 className="font-semibold">{t.productImage}</h2>
              <div className="flex aspect-square items-center justify-center overflow-hidden rounded-lg border border-border bg-surface">
                {imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={imageUrl} alt={product.name} className="h-full w-full object-cover" />
                ) : (
                  <span className="text-sm text-muted">{t.noImage}</span>
                )}
              </div>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                onChange={(e) => setImgFile(e.target.files?.[0] ?? null)}
                className="block w-full text-sm text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-primary file:px-3 file:py-2 file:text-sm file:font-medium file:text-white hover:file:opacity-90"
              />
              {imgMsg && <p className="text-sm text-danger">{imgMsg}</p>}
              <div className="flex gap-2">
                <Button size="sm" onClick={uploadPrimary} disabled={!imgFile || imgBusy}>
                  {imgBusy ? <Spinner /> : product.hasImage ? t.changeImage : t.uploadImage}
                </Button>
                {product.hasImage && (
                  <Button size="sm" variant="outline" onClick={removePrimary} disabled={imgBusy}>
                    {t.removeImage}
                  </Button>
                )}
              </div>

              <div className="border-t border-border pt-3">
                <p className="mb-2 text-sm font-medium">{t.gallery}</p>
                {product.galleryImageIds.length > 0 && (
                  <div className="mb-2 grid grid-cols-3 gap-2">
                    {product.galleryImageIds.map((gid) => (
                      <div
                        key={gid}
                        className="group relative aspect-square overflow-hidden rounded-md border border-border"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={assetUrl(`/product-images/${gid}`)}
                          alt=""
                          className="h-full w-full object-cover"
                        />
                        <button
                          onClick={() => removeGalleryImage(gid)}
                          className="absolute end-1 top-1 rounded bg-danger px-1.5 text-xs text-white opacity-0 transition-opacity group-hover:opacity-100"
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  onChange={(e) => setGalFile(e.target.files?.[0] ?? null)}
                  className="block w-full text-sm text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-surface file:px-3 file:py-2 file:text-sm hover:file:opacity-90"
                />
                <Button
                  size="sm"
                  variant="outline"
                  className="mt-2"
                  onClick={addGalleryImage}
                  disabled={!galFile || imgBusy}
                >
                  {t.addImage}
                </Button>
              </div>
            </Card>
          </div>
        </div>
        <aside className={styles.editorAside}>
          <nav aria-label={fa ? "بخش‌های محصول" : "Product sections"} className={styles.editorNav}>
            <a href="#product-details">{fa ? "اطلاعات پایه و توضیحات" : "Details"}</a>
            <a
              href="#product-plans"
              className="inline-flex min-h-11 items-center rounded-lg border border-border px-3 text-sm"
            >
              {t.plans}
            </a>
            {internalPlans.length > 0 && (
              <a
                href="#product-inventory"
                className="inline-flex min-h-11 items-center rounded-lg border border-border px-3 text-sm"
              >
                {fa ? "افزودن موجودی داخلی" : "Add internal stock"}
              </a>
            )}
          </nav>

          {/* SEO assistant */}
          <SeoAssistant
            locale={locale}
            dict={dict}
            token={token ?? undefined}
            values={{
              name,
              slug,
              shortDescription: shortDesc,
              description: desc,
              metaTitle,
              metaDescription,
              hasImage: product.hasImage,
              planCount: product.plans.length,
              specCount: specs.filter((s) => s.label.trim() || s.value.trim()).length,
              category: product.category.name,
              type,
            }}
            onApply={(r) => {
              setMetaTitle(r.metaTitle);
              setMetaDescription(r.metaDescription);
              if (r.shortDescription) setShortDesc(r.shortDescription);
            }}
          />
        </aside>
      </div>
    </div>
  );
}
