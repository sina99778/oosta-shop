"use client";

import Link from "next/link";
import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/use-api";
import { QueryError } from "@/components/query-error";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { formatDate, formatPrice } from "@/lib/format";
import type { Locale } from "@/lib/i18n";
import type { AdminOrderDetail } from "@/lib/types";
import type { Dictionary } from "@/app/[locale]/dictionaries";
import { AdminReceipts } from "./admin-receipts";
import { ManualSupplierJobs } from "./manual-supplier-jobs";
import { PendingFulfilmentActions } from "./pending-fulfilment-actions";
import { SnappPayOrderActions } from "./snapppay-order-actions";
import { OrderPaymentActions, OrderRefundPanel, OrderUnitReplace } from "./admin-order-actions";
import { AdminActivityPanel, AdminNotePanel } from "./admin-user-management";
import styles from "./admin.module.css";

type DeliveryCode = {
  id: string;
  licenseKey: string | null;
  giftCardCode: string | null;
  deliveryInstructions: string | null;
};

export function AdminOrderDetailView({
  locale,
  orderId,
  dict,
}: {
  locale: Locale;
  orderId: string;
  dict: Dictionary;
}) {
  const { token } = useAuth();
  const [activityVersion, setActivityVersion] = useState(0);
  const bumpActivity = () => setActivityVersion((value) => value + 1);
  const { data, loading, error, refetch: refetchOrder } = useApi<{ order: AdminOrderDetail }>(
    token ? `/admin/orders/${orderId}` : null,
    token ?? undefined,
  );
  const fa = locale === "fa";
  const order = data?.order.id === orderId ? data.order : null;
  const refetch = () => {
    refetchOrder();
    bumpActivity();
  };

  return (
    <div className={styles.dashboard}>
      <header className={styles.dashboardHeader}>
        <div>
          <h1>
            {fa ? "جزئیات سفارش" : "Order details"}
            {order && (
              <>
                {" "}
                <bdi>#{order.id.slice(-8)}</bdi>
              </>
            )}
          </h1>
          {order && (
            <p className={styles.today}>
              {fa ? "شمارهٔ کامل سفارش: " : "Full order number: "}
              <bdi className="select-all break-all">{order.id}</bdi>
            </p>
          )}
        </div>
        <Link href={`/${locale}/admin/orders`} className={styles.secondaryLink}>
          {fa ? "بازگشت به سفارش‌ها" : "Back to orders"}
        </Link>
      </header>
      {loading ? (
        <p className={styles.panel} role="status">
          <Spinner />
          <span className="sr-only">{dict.common.loading}</span>
        </p>
      ) : error?.status === 404 ? (
        <p className={styles.panel}>{fa ? "این سفارش پیدا نشد." : "Order not found."}</p>
      ) : error ? (
        <section className={styles.panel}>
          <QueryError message={dict.common.somethingWrong} onRetry={refetch} />
        </section>
      ) : order ? (
        <>
          <OrderFacts order={order} locale={locale} dict={dict} />
          {token &&
            order.paymentStatus === "PAID" &&
            order.items.some((item) => item.fulfilledCount > 0) && (
              <OrderDeliveryCodes
                key={order.id}
                order={order}
                token={token}
                locale={locale}
                dict={dict}
              />
            )}
          {token && order.paymentStatus === "PAID_PENDING_FULFILLMENT" && (
            <PendingFulfilmentActions
              orderId={order.id}
              token={token}
              fa={fa}
              onUpdated={refetch}
            />
          )}
          <ManualSupplierJobs
            key={order.id + ":" + order.paymentStatus}
            locale={locale}
            orderId={order.id}
            onUpdated={refetch}
          />
          {order.paymentProvider === "CARD_TO_CARD" && (
            <AdminReceipts
              locale={locale}
              dict={dict}
              orderId={order.id}
              onOrderUpdated={refetch}
            />
          )}
          {token && order.paymentProvider === "SNAPPPAY" && (
            <SnappPayOrderActions
              order={order}
              token={token}
              locale={locale}
              onUpdated={refetch}
            />
          )}
          {token && (
            <OrderPaymentActions
              key={"payment-actions:" + order.id + ":" + order.paymentStatus}
              order={order}
              token={token}
              locale={locale}
              onUpdated={refetch}
            />
          )}
          {token && (
            <OrderUnitReplace order={order} token={token} locale={locale} onUpdated={refetch} />
          )}
          {token && (
            <OrderRefundPanel
              key={"refund:" + order.id}
              order={order}
              token={token}
              locale={locale}
              onUpdated={refetch}
            />
          )}
          {token && (
            <div className="grid gap-4 lg:grid-cols-2">
              <AdminNotePanel
                key={order.id}
                userId={order.id}
                basePath={`/admin/orders/${order.id}`}
                token={token}
                locale={locale}
                initial={order.adminNote ?? null}
                onChanged={bumpActivity}
              />
              <AdminActivityPanel
                userId={order.id}
                basePath={`/admin/orders/${order.id}`}
                token={token}
                locale={locale}
                version={activityVersion}
              />
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}

function OrderDeliveryCodes({
  order,
  token,
  locale,
  dict,
}: {
  order: AdminOrderDetail;
  token: string;
  locale: Locale;
  dict: Dictionary;
}) {
  const [visible, setVisible] = useState(false);
  const fa = locale === "fa";
  const { data, loading, error, refetch } = useApi<{
    items: { id: string; codes: DeliveryCode[] }[];
  }>(visible ? `/admin/orders/${order.id}/delivery-codes` : null, token);
  const items = data?.items.filter((item) => item.codes.length > 0) ?? [];

  return (
    <section className={styles.panel} aria-labelledby="order-delivery-codes">
      <header className={styles.panelHeader}>
        <h2 id="order-delivery-codes">
          {fa ? "کد و راهنمای تحویل" : "Delivery codes and instructions"}
        </h2>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-expanded={visible}
          aria-controls="order-delivery-codes-content"
          onClick={() => setVisible(!visible)}
        >
          {visible ? (fa ? "پنهان کردن" : "Hide") : fa ? "نمایش کد تحویل" : "Show delivery codes"}
        </Button>
      </header>
      <div id="order-delivery-codes-content" hidden={!visible}>
        {visible &&
          (loading ? (
            <p role="status">{dict.common.loading}</p>
          ) : error ? (
            <QueryError message={dict.common.somethingWrong} onRetry={refetch} />
          ) : items.length ? (
            <ul className="grid gap-3">
              {items.map(({ id, codes }) => (
                <li key={id} className={styles.receipt}>
                  <h3 className="mb-2 font-bold" dir="auto">
                    {order.items.find((item) => item.id === id)?.product.name}
                  </h3>
                  {codes.map((code) => (
                    <dl key={code.id} className="grid gap-2">
                      {[
                        [fa ? "کد فعال‌سازی" : "License key", code.licenseKey],
                        [fa ? "کد هدیه" : "Gift card code", code.giftCardCode],
                        [fa ? "متن تحویل" : "Delivery note", code.deliveryInstructions],
                      ].map(
                        ([label, value]) =>
                          value && (
                            <div key={label}>
                              <dt className="text-sm">{label}</dt>
                              <dd
                                dir="auto"
                                className="select-all whitespace-pre-wrap [overflow-wrap:anywhere]"
                              >
                                {value}
                              </dd>
                            </div>
                          ),
                      )}
                    </dl>
                  ))}
                </li>
              ))}
            </ul>
          ) : data ? (
            <p role="status">
              {fa
                ? "کد یا راهنمای تحویلی برای این سفارش ثبت نشده است."
                : "No delivery code or note was recorded."}
            </p>
          ) : null)}
      </div>
    </section>
  );
}

function OrderFacts({
  order,
  locale,
  dict,
}: {
  order: AdminOrderDetail;
  locale: Locale;
  dict: Dictionary;
}) {
  const fa = locale === "fa";
  const number = new Intl.NumberFormat(locale);
  const copy = dict.dashboard.status as Record<string, string>;
  const paid = order.paymentStatus === "PAID";
  const pendingDelivery = order.paymentStatus === "PAID_PENDING_FULFILLMENT";
  const price = (value: number) =>
    order.currency === "IRT" && fa
      ? formatPrice(value * 10, "IRR", locale)
      : formatPrice(value, order.currency, locale);
  const providers: Record<string, string> = {
    CARD_TO_CARD: fa ? "کارت‌به‌کارت" : "Bank transfer",
    ZARINPAL: fa ? "زرین‌پال" : "Zarinpal",
    DIGIPAY: fa ? "دیجی‌پی" : "DigiPay",
    MANUAL: fa ? "ثبت دستی" : "Manual",
  };

  return (
    <>
      {pendingDelivery && (
        <div className={styles.warnAlert} role="status">
          <strong>
            {fa
              ? "پرداخت ثبت شده و تحویل هنوز کامل نشده است."
              : "Payment has been recorded. Delivery is still pending."}
          </strong>
          <span>
            {fa
              ? "پس از تحویل، اطلاعات در حساب مشتری نمایش داده می‌شود."
              : "Once delivered, the details appear in the customer's account."}
          </span>
        </div>
      )}
      <div className={styles.orderDetailGrid}>
        <section className={styles.panel} aria-labelledby="order-payment">
          <header className={styles.panelHeader}>
            <h2 id="order-payment">{fa ? "پرداخت و مشتری" : "Payment and customer"}</h2>
          </header>
          <dl className={styles.factList}>
            <div>
              <dt>{fa ? "نام مشتری" : "Customer name"}</dt>
              <dd dir="auto">{order.user.name}</dd>
            </div>
            {(order.user.email || order.user.phone) && (
              <div>
                <dt>{fa ? "راه تماس" : "Contact"}</dt>
                <dd className="break-all">
                  <bdi>{order.user.email ?? order.user.phone}</bdi>
                </dd>
              </div>
            )}
            <div>
              <dt>{fa ? "تاریخ ثبت" : "Placed"}</dt>
              <dd>
                <time dateTime={order.createdAt}>{formatDate(order.createdAt, locale)}</time>
              </dd>
            </div>
            {order.paidAt && (
              <div>
                <dt>{fa ? "زمان پرداخت" : "Paid at"}</dt>
                <dd>
                  <time dateTime={order.paidAt}>{formatDate(order.paidAt, locale)}</time>
                </dd>
              </div>
            )}
            {order.paymentProvider && (
              <div>
                <dt>{fa ? "روش پرداخت" : "Payment method"}</dt>
                <dd>{providers[order.paymentProvider] ?? order.paymentProvider}</dd>
              </div>
            )}
            {order.paymentRefId && (
              <div>
                <dt>{fa ? "مرجع پرداخت" : "Payment reference"}</dt>
                <dd className="break-all">
                  <bdi>{order.paymentRefId}</bdi>
                </dd>
              </div>
            )}
            <div>
              <dt>{fa ? "مبلغ سفارش" : "Order total"}</dt>
              <dd>{price(order.totalAmount)}</dd>
            </div>
          </dl>
          <Badge tone={paid ? "success" : "muted"} className="mt-3">
            {copy[order.paymentStatus] ?? order.paymentStatus}
          </Badge>
        </section>
        <section
          className={`${styles.panel} ${styles.tablePanel}`}
          aria-labelledby="order-fulfillment"
        >
          <header className={styles.panelHeader}>
            <h2 id="order-fulfillment">{fa ? "اقلام و وضعیت تحویل" : "Items and delivery"}</h2>
          </header>
          <table className={styles.ordersTable}>
            <thead>
              <tr>
                <th scope="col">{fa ? "محصول و پلن" : "Product and plan"}</th>
                <th scope="col">{fa ? "تعداد" : "Qty"}</th>
                <th scope="col">{fa ? "وضعیت" : "Status"}</th>
                <th scope="col">{fa ? "مبلغ" : "Amount"}</th>
              </tr>
            </thead>
            <tbody>
              {order.items.map((item) => {
                const done = item.fulfilledCount >= item.quantity;
                return (
                  <tr key={item.id}>
                    <td data-label={fa ? "محصول و پلن" : "Product and plan"}>
                      <strong className={styles.customerName} dir="auto">
                        {item.product.name}
                      </strong>
                      <small className={styles.customerContact} dir="auto">
                        {item.plan.label}
                      </small>
                    </td>
                    <td data-label={fa ? "تعداد" : "Qty"}>{number.format(item.quantity)}</td>
                    <td data-label={fa ? "وضعیت" : "Status"}>
                      <span
                        className={styles.statusPill}
                        data-tone={done ? "paid" : item.reservedCount > 0 ? "attention" : "neutral"}
                      >
                        <span aria-hidden="true" />
                        {done
                          ? fa
                            ? "تحویل‌شده"
                            : "Delivered"
                          : item.reservedCount > 0
                            ? fa
                              ? `رزروشده (${number.format(item.reservedCount)})`
                              : `Reserved (${item.reservedCount})`
                            : fa
                              ? `تحویل ${number.format(item.fulfilledCount)} از ${number.format(item.quantity)}`
                              : `${item.fulfilledCount} of ${item.quantity} delivered`}
                      </span>
                    </td>
                    <td data-label={fa ? "مبلغ" : "Amount"} className={styles.orderAmount}>
                      {price(item.lineTotal)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      </div>
    </>
  );
}
