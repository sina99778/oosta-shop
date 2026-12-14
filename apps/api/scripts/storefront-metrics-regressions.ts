import assert from "node:assert/strict";
import { inject } from "light-my-request";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { signAccessToken } from "../src/lib/jwt";
import {
  checkoutSteps,
  funnelStepLabels,
  getVisitStats,
  storefrontSteps,
  visitorHashFor,
} from "../src/modules/analytics/analytics.service";

async function main() {
  assert.equal(process.env.ISOLATED_REGRESSION_DB, "1");
  for (const step of [...storefrontSteps, ...checkoutSteps]) {
    assert(funnelStepLabels[step]?.trim().length > 0, `Missing Persian label for ${step}`);
  }
  const app = createApp();
  const submit = (payload: object, userAgent = "SyntheticBrowser") =>
    inject(app, { method: "POST", url: "/track", headers: { "user-agent": userAgent }, payload });
  await Promise.all([submit({ step: "plan_selected" }), submit({ step: "plan_selected" })]);
  await submit({ step: "quote_received" }, "synthetic crawler");
  await submit({ step: "unknown" });
  await submit({ step: "plan_restored", email: "sample@example.invalid" });
  await submit({ step: "signup_completed" });
  await submit({ step: "cart_invoice_reviewed" });
  await submit({ step: "cart_payment_started" });
  await submit({ step: "payment_succeeded" });
  const report = await getVisitStats();
  assert.deepEqual(report.stepsWeek, [{ step: "plan_selected", count: 2 }]);
  for (const step of ["add_to_cart", "cart_viewed", "payment_method_selected"] as const) {
    assert.equal((await submit({ step })).statusCode, 204);
  }
  const afterFunnel = await getVisitStats();
  assert.deepEqual(
    Object.fromEntries(afterFunnel.stepsWeek.map((entry) => [entry.step, entry.count])),
    {
      plan_selected: 2,
      add_to_cart: 1,
      cart_viewed: 1,
      payment_method_selected: 1,
    },
  );
  assert.equal(report.week.views, 0);
  const remoteAddress = "198.18.0.10";
  for (const path of [
    "/fa/dashboard/orders/synthetic-order",
    "/fa/cart/review/synthetic-invoice",
    "/en/support/synthetic-ticket",
    "/fa/reset-password",
  ]) {
    assert.equal((await submit({ path })).statusCode, 204);
  }
  for (const forwardedAddress of ["198.18.0.11", "198.18.0.12"]) {
    const visit = await inject(app, {
      method: "POST",
      url: "/track",
      remoteAddress,
      headers: {
        "user-agent": "SyntheticBrowser",
        "ar-real-ip": forwardedAddress,
        "x-real-ip": forwardedAddress,
        "x-forwarded-for": forwardedAddress,
        "x-country-code": "IR",
        "cf-ipcountry": "US",
      },
      payload: { path: "/fa/products?discard=fixture" },
    });
    assert.equal(visit.statusCode, 204);
  }
  const visits = await prisma.visit.findMany({
    select: { path: true, country: true, visitorHash: true },
  });
  assert.deepEqual(
    visits,
    Array.from({ length: 2 }, () => ({
      path: "/fa/products",
      country: "??",
      visitorHash: visitorHashFor(remoteAddress, "SyntheticBrowser"),
    })),
  );
  assert.equal((await getVisitStats()).week.visitors, 1);

  const buyer = await prisma.user.create({ data: { name: "Fixture", passwordHash: "unused" } });
  const paidAt = new Date(Date.now() - 2 * 86400000);
  paidAt.setUTCHours(21, 0, 0, 0);
  const tehranDay = new Date(paidAt.getTime() + 3.5 * 3600000).toISOString().slice(0, 10);
  await prisma.order.createMany({
    data: [
      { userId: buyer.id, totalAmount: 101, currency: "IRT", paymentStatus: "PAID", paidAt },
      { userId: buyer.id, totalAmount: 300, currency: "IRR", paymentStatus: "REFUNDED", paidAt },
    ],
  });
  const readStats = (id: string, role: "USER" | "ADMIN") =>
    inject(app, {
      method: "GET",
      url: "/admin/stats",
      headers: { authorization: `Bearer ${signAccessToken({ sub: id, role })}` },
    });
  assert.equal((await readStats(buyer.id, "ADMIN")).statusCode, 403);
  const admin = await prisma.user.create({
    data: { name: "Dashboard admin", role: "ADMIN", passwordHash: "unused" },
  });
  const readVisits = (token?: string) =>
    inject(app, {
      method: "GET",
      url: "/admin/visits",
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
  assert.equal((await readVisits()).statusCode, 401);
  assert.equal(
    (await readVisits(signAccessToken({ sub: buyer.id, role: "ADMIN" }))).statusCode,
    403,
  );
  const traffic = await readVisits(signAccessToken({ sub: admin.id, role: "ADMIN" }));
  assert.equal(traffic.statusCode, 200, traffic.body);
  assert.match(String(traffic.headers["cache-control"]), /no-store/);
  assert.deepEqual(traffic.json().stats.week, { views: 2, visitors: 1 });
  assert.deepEqual(traffic.json().stats.countriesMonth, []);
  assert.equal(traffic.body.includes("visitorHash"), false);
  const response = await readStats(admin.id, "ADMIN");
  assert.equal(response.statusCode, 200, response.body);
  assert.match(String(response.headers["cache-control"]), /no-store/);
  const stats = response.json();
  assert.deepEqual(stats.salesByDay, [{ day: tehranDay, count: 1, revenue: 1010 }]);
  assert.equal(stats.paidOrders, 1);
  // One pass over paid orders feeds every revenue figure; refunded orders stay out.
  assert.equal(stats.revenueTotal, 1010);
  assert.equal(stats.revenue30, 1010);
  assert.deepEqual(stats.paymentBreakdown30, [{ provider: "UNKNOWN", count: 1, revenueIrr: 1010 }]);
  console.log(
    "PASS: anonymous funnel counters aggregate concurrent events, reject unexpected fields and keep page views separate",
  );
}
main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
