"use client";

import Link from "next/link";
import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/use-api";
import { formatDate } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { QueryError } from "@/components/query-error";
import { PaginationControls } from "@/components/pagination-controls";
import type { Locale } from "@/lib/i18n";
import type { Dictionary } from "@/app/[locale]/dictionaries";
import type { AdminAuditLogItem, AdminAuditLogResponse } from "@/lib/types";
import styles from "./admin.module.css";

const ENTITY_OPTIONS: Array<{ value: string; fa: string; en: string }> = [
  { value: "", fa: "همه موجودیت‌ها", en: "All entities" },
  { value: "order", fa: "سفارش", en: "Order" },
  { value: "user", fa: "کاربر و کیف پول", en: "User & wallet" },
  { value: "custom_invoice", fa: "فاکتور ارزی", en: "Custom invoice" },
  { value: "wallet_topup", fa: "شارژ همکار", en: "Wallet top-up" },
  { value: "discount_code", fa: "کد تخفیف", en: "Discount code" },
  { value: "reseller_config", fa: "تنظیمات همکاری", en: "Reseller config" },
];

const ACTION_LABELS: Record<string, [string, string]> = {
  "invoice.create": ["صدور فاکتور ارزی", "Custom invoice created"],
  "invoice.complete": ["تکمیل پرداخت ارزی فاکتور", "Custom invoice completed"],
  "invoice.cancel": ["لغو فاکتور ارزی", "Custom invoice cancelled"],
  "invoice.receipt.approve": ["تأیید رسید فاکتور", "Invoice receipt approved"],
  "invoice.receipt.reject": ["رد رسید فاکتور", "Invoice receipt rejected"],
  "invoice.late_payment": ["پرداخت دیرهنگام فاکتور", "Late invoice payment"],
  "reseller.config.update": ["تغییر تنظیمات همکاری", "Reseller config updated"],
  "reseller.user.update": ["ویرایش کاربر همکار", "Reseller user updated"],
  "wallet.adjust": ["تعدیل دستی کیف پول", "Wallet adjusted"],
  "topup.approve": ["تأیید رسید شارژ", "Top-up approved"],
  "topup.reject": ["رد رسید شارژ", "Top-up rejected"],
  "discount_code.create": ["ساخت کد تخفیف", "Discount code created"],
  "discount_code.update": ["ویرایش کد تخفیف", "Discount code updated"],
  "discount_code.delete": ["حذف کد تخفیف", "Discount code deleted"],
  "order.snapppay.update": ["بروزرسانی سفارش اسنپ‌پی", "Snapp! Pay order updated"],
  "order.snapppay.cancel": ["لغو سفارش اسنپ‌پی", "Snapp! Pay order cancelled"],
  "order.admin_cancel": ["لغو سفارش توسط مدیر", "Order cancelled by admin"],
  "order.payment_check": ["بررسی پرداخت در درگاه", "Gateway payment check"],
  "order.item_replace": ["تعویض قلم تحویل‌شده", "Delivered unit replaced"],
  "order.note.update": ["ویرایش یادداشت سفارش", "Order note updated"],
  "order.refund": ["ثبت بازپرداخت", "Refund recorded"],
  "user.note.update": ["ویرایش یادداشت کاربر", "User note updated"],
  "user.sessions.revoke_all": ["خروج از همهٔ نشست‌ها", "All sessions revoked"],
};

function actorTone(actorType: string): "primary" | "muted" | "success" {
  if (actorType === "ADMIN") return "primary";
  if (actorType === "SYSTEM") return "muted";
  return "success";
}

function entityHref(locale: Locale, item: AdminAuditLogItem): string | null {
  const base = `/${locale}/admin`;
  if (item.entityType === "order") return `${base}/orders/${item.entityId}`;
  if (item.entityType === "user") return `${base}/users/${item.entityId}`;
  if (item.entityType === "custom_invoice") return `${base}/invoices`;
  if (item.entityType === "discount_code") return `${base}/discount-codes`;
  if (item.entityType === "wallet_topup" || item.entityType === "reseller_config") {
    return `${base}/resellers`;
  }
  return null;
}

export function AdminAuditLogs({ locale, dict }: { locale: Locale; dict: Dictionary }) {
  const fa = locale === "fa";
  const { token } = useAuth();
  const [entityType, setEntityType] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const query = new URLSearchParams({ page: String(page), pageSize: "25" });
  if (entityType) query.set("entityType", entityType);
  if (search.trim()) query.set("q", search.trim());

  const { data, loading, error, refetch } = useApi<AdminAuditLogResponse>(
    token ? `/admin/audit-logs?${query}` : null,
    token ?? undefined,
  );

  return (
    <div className={styles.dashboard}>
      <header className={styles.dashboardHeader}>
        <div>
          <h1>{fa ? "لاگ حسابرسی و تغییرات حساس" : "Audit logs"}</h1>
          <p className={styles.today}>
            {fa
              ? "تاریخچه غیرقابل تغییر عملیات مدیریتی روی کیف پول، فاکتور ارزی، کدهای تخفیف و اسنپ‌پی همراه با نام ادمین و تغییرات قبل/بعد."
              : "Immutable trail of admin and system changes across wallets, custom invoices, discount codes, and Snapp! Pay."}
          </p>
        </div>
        <button type="button" className={styles.quietButton} onClick={refetch} disabled={loading}>
          {fa ? "به‌روزرسانی" : "Refresh"}
        </button>
      </header>

      <div className={styles.orderFilters}>
        <div className={styles.pills} role="group" aria-label={fa ? "فیلتر بخش" : "Entity filter"}>
          {ENTITY_OPTIONS.map((opt) => (
            <button
              key={opt.value || "all"}
              type="button"
              aria-pressed={entityType === opt.value}
              onClick={() => {
                setEntityType(opt.value);
                setPage(1);
              }}
            >
              {fa ? opt.fa : opt.en}
            </button>
          ))}
        </div>
        <div className={styles.orderSearch}>
          <div className={styles.searchBox}>
            <Input
              type="search"
              placeholder={fa ? "جستجوی شناسه یا عملیات..." : "Search ID, actor, action..."}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>
        </div>
      </div>

      {loading ? (
        <div className={styles.panel} role="status">
          <Spinner className="size-5" />
        </div>
      ) : error || !data ? (
        <QueryError
          message={fa ? "خطا در بارگذاری لاگ حسابرسی." : "Failed to load audit logs."}
          onRetry={refetch}
        />
      ) : (
        <div className={`${styles.panel} ${styles.tablePanel}`}>
          {data.items.length === 0 ? (
            <p className={styles.empty}>
              {fa ? "رکوردی با این فیلتر یافت نشد." : "No audit entries found."}
            </p>
          ) : (
            <div style={{ overflowX: "auto", margin: 0 }}>
              <table className={styles.ordersTable}>
                <thead>
                  <tr>
                    <th scope="col">{fa ? "زمان" : "Time"}</th>
                    <th scope="col">{fa ? "انجام‌دهنده" : "Actor"}</th>
                    <th scope="col">{fa ? "عملیات" : "Action"}</th>
                    <th scope="col">{fa ? "هدف" : "Entity"}</th>
                    <th scope="col">{fa ? "تغییرات (قبل / بعد)" : "Payload diff"}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((item) => {
                    const actionTitle = ACTION_LABELS[item.action]
                      ? ACTION_LABELS[item.action][fa ? 0 : 1]
                      : item.action;
                    const href = entityHref(locale, item);
                    const hasDiff = item.before !== null || item.after !== null;

                    return (
                      <tr key={item.id}>
                        <td className={styles.orderDate}>
                          {formatDate(item.createdAt, locale)}
                          {item.ip && (
                            <small className={styles.customerContact} dir="ltr">
                              {item.ip}
                            </small>
                          )}
                        </td>
                        <td>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge tone={actorTone(item.actorType)}>{item.actorType}</Badge>
                            {item.actor ? (
                              <span className={styles.customerName}>
                                {item.actor.name}
                                {item.actor.email && (
                                  <small className={styles.customerContact} dir="ltr">
                                    {item.actor.email}
                                  </small>
                                )}
                              </span>
                            ) : (
                              <span className={styles.customerContact} dir="ltr">
                                {item.actorId ?? "—"}
                              </span>
                            )}
                          </div>
                        </td>
                        <td>
                          <strong>{actionTitle}</strong>
                          <small className={styles.customerContact} dir="ltr">
                            {item.action}
                          </small>
                        </td>
                        <td>
                          <span className={styles.customerContact} dir="ltr">
                            {item.entityType}
                          </span>
                          {href ? (
                            <Link href={href} className={styles.orderId} dir="ltr">
                              #{item.entityId.slice(-8)} ↗
                            </Link>
                          ) : (
                            <span dir="ltr">#{item.entityId.slice(-8)}</span>
                          )}
                        </td>
                        <td>
                          {hasDiff ? (
                            <details className={styles.chartDetails}>
                              <summary>{fa ? "مشاهده جزئیات" : "Inspect diff"}</summary>
                              <pre className={styles.diffBox} dir="ltr">
                                {JSON.stringify(
                                  {
                                    ...(item.before !== null ? { before: item.before } : {}),
                                    ...(item.after !== null ? { after: item.after } : {}),
                                  },
                                  null,
                                  2,
                                )}
                              </pre>
                            </details>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {data.pagination.totalPages > 1 && (
            <div style={{ margin: "12px 16px" }}>
              <PaginationControls
                pagination={data.pagination}
                onPage={setPage}
                labels={dict.common}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
