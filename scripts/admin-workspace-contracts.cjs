/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const path = require("node:path");
const Module = require("node:module");
process.env.TSX_TSCONFIG_PATH = path.resolve(__dirname, "../apps/web/tsconfig.json");
require("tsx/cjs");

const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const fa = require("../apps/web/app/[locale]/dictionaries/fa.json");
const en = require("../apps/web/app/[locale]/dictionaries/en.json");
const today = new Date().toISOString();
let pathname = "/fa/admin";
let mode = "success";
let evidence = "waiting";
let receiptOrderStatus = "PENDING_REVIEW";
let emptyLastPage = false;
const stats = {
  currency: "IRR",
  revenueTotal: 1000000,
  revenue30: 100000,
  paidOrders: 2,
  totalOrders: 5,
  pendingReview: 3,
  customers: 1,
  salesByDay: [
    {
      day: new Date(Date.parse(today) - 13 * 86400000).toISOString().slice(0, 10),
      count: 1,
      revenue: 8000000,
    },
    { day: today.slice(0, 10), count: 1, revenue: 100000 },
  ],
  recentOrders: [
    {
      id: "sample-order-abc123",
      paymentStatus: "PAID",
      totalAmount: 100000,
      currency: "IRR",
      createdAt: today,
      user: { name: "مشتری آزمایشی", email: "private@example.invalid", phone: "09000000000" },
    },
  ],
  topProducts: [{ id: "test-product", name: "Canva Pro", unitsSold: 9 }],
  lowStock: [{ id: "test-product", name: "Canva Pro", stock: 1 }],
};

const load = Module._load;
Module._load = function (request, ...args) {
  if (request.endsWith(".module.css"))
    return { __esModule: true, default: new Proxy({}, { get: (_, key) => String(key) }) };
  if (request === "next/link")
    return ({ children, ...props }) => React.createElement("a", props, children);
  if (request === "next/image") return (props) => React.createElement("img", props);
  if (request === "next/navigation")
    return {
      usePathname: () => pathname,
      useParams: () => ({ locale: pathname.split("/")[1] }),
      useRouter: () => ({ push: () => {} }),
    };
  if (request === "@/lib/auth")
    return { useAuth: () => ({ token: "test-session", logout: () => {} }) };
  if (request === "@/lib/use-api")
    return {
      useApi: (url, token) => {
        assert.equal(token, "test-session");
        const pagination = { page: emptyLastPage ? 2 : 1, pageSize: 50, total: 1, totalPages: 1 };
        // The sidebar polls the manual supplier queue; jobs lists render empty here.
        if (url === "/admin/suppliers/manual/pending")
          return { data: { enabled: true, count: 3 }, loading: false, refetch: () => {} };
        if (url === "/admin/queues")
          return {
            data: {
              receiptsPending: 3,
              ticketsOpen: 2,
              topupsPending: 1,
              invoicesAction: 4,
              reviewsPending: 1,
            },
            loading: false,
            refetch: () => {},
          };
        if (url === "/admin/discount-codes")
          return {
            data: {
              discountCodes: [
                {
                  id: "dc-1",
                  code: "OOSTA15",
                  percent: 15,
                  maxUses: 50,
                  usedCount: 12,
                  perUserLimit: 1,
                  expiresAt: null,
                  isActive: true,
                  note: "کمپین",
                  createdAt: today,
                  updatedAt: today,
                },
              ],
            },
            loading: false,
            refetch: () => {},
          };
        if (url.startsWith("/admin/audit-logs?"))
          return {
            data: {
              items: [
                {
                  id: "al-1",
                  actorId: "adm-1",
                  actorType: "ADMIN",
                  actor: { id: "adm-1", name: "ادمین", email: "admin@example.invalid" },
                  action: "discount_code.create",
                  entityType: "discount_code",
                  entityId: "dc-1",
                  before: null,
                  after: { code: "OOSTA15" },
                  ip: "127.0.0.1",
                  createdAt: today,
                },
              ],
              pagination,
            },
            loading: false,
            refetch: () => {},
          };
        if (url?.startsWith("/admin/suppliers/manual"))
          return { data: { jobs: [] }, loading: false, refetch: () => {} };
        if (url === "/admin/blu/status")
          return { data: { state: "idle", checkedAt: today }, loading: false, refetch: () => {} };
        if (url.startsWith("/admin/orders?"))
          return {
            data: {
              items: emptyLastPage ? [] : [{ ...stats.recentOrders[0], paymentProvider: "SNAPPPAY" }],
              pagination,
            },
            loading: false,
          };
        if (url.startsWith("/admin/receipts?")) {
          assert.match(url, /status=PENDING/);
          return {
            data: {
              items: emptyLastPage
                ? []
                : [
                    {
                      id: "preview-receipt",
                      status: "PENDING",
                      bankEvidence: evidence,
                      createdAt: today,
                      mimeType: "image/png",
                      reference: "001234",
                      order: { ...stats.recentOrders[0], paymentStatus: receiptOrderStatus },
                    },
                  ],
              pendingCount: 1,
              pagination,
            },
            loading: false,
            refetch: () => {},
          };
        }
        if (url.startsWith("/admin/products?"))
          return {
            data: {
              products: [
                {
                  id: "test-product",
                  name: "Canva Pro",
                  slug: "canva-pro",
                  isActive: true,
                  category: { name: "طراحی" },
                  planCount: 2,
                  inventoryCount: 3,
                  inventory: { available: 1, reserved: 1, sold: 1, paused: 2 },
                  sources: { internal: 1, supplier: 1 },
                },
              ],
            },
            loading: false,
          };
        if (url === "/admin/visits")
          return {
            data: {
              stats: {
                today: { views: 20, visitors: 12 },
                week: { views: 100, visitors: 60 },
                month: { views: 400, visitors: 220 },
                daily: [{ day: today.slice(0, 10), views: 20, visitors: 12 }],
                countriesMonth: [{ country: "IR", views: 350 }],
                stepsWeek: [
                  { step: "product_viewed", count: 100 },
                  { step: "payment_succeeded", count: 25 },
                ],
              },
            },
            loading: false,
            refetch: () => {},
          };
        if (url.startsWith("/admin/tickets?"))
          return {
            data: {
              openCount: 1,
              items: [
                {
                  id: "tk-1",
                  subject: "مشکل فعال‌سازی",
                  status: "OPEN",
                  updatedAt: today,
                  guestEmail: null,
                  user: { name: "سارا", email: "sara@example.invalid", phone: null },
                },
              ],
              pagination,
            },
            loading: false,
            refetch: () => {},
          };
        if (url.startsWith("/admin/users?"))
          return {
            data: {
              total: 1,
              page: 1,
              pageSize: 50,
              customerCount: 1,
              suspendedCount: 0,
              items: [
                {
                  id: "u-1",
                  name: "سارا",
                  email: "sara@example.invalid",
                  phone: null,
                  role: "USER",
                  createdAt: today,
                  suspendedAt: null,
                },
              ],
            },
            loading: false,
            refetch: () => {},
          };
        assert.equal(url, "/admin/stats");
        return {
          data: mode === "success" ? stats : null,
          loading: mode === "loading",
          error: mode === "error" ? new Error("Fixture error") : null,
          refetch: () => {},
        };
      },
    };
  return load.call(this, request, ...args);
};
const { AdminNav } = require("../apps/web/components/admin/admin-nav.tsx");
const { AdminDashboard } = require("../apps/web/components/admin/admin-dashboard.tsx");
const { AdminOrders } = require("../apps/web/components/admin/admin-orders.tsx");
const { AdminReceipts } = require("../apps/web/components/admin/admin-receipts.tsx");
const { AdminProducts } = require("../apps/web/components/admin/admin-products.tsx");
const { AdminDiscountCodes } = require("../apps/web/components/admin/admin-discount-codes.tsx");
const { AdminAuditLogs } = require("../apps/web/components/admin/admin-audit-logs.tsx");
const { AdminTickets } = require("../apps/web/components/admin/admin-tickets.tsx");
const { AdminVisits } = require("../apps/web/components/admin/admin-visits.tsx");
const { AdminUsers } = require("../apps/web/components/admin/admin-users.tsx");
const { toCsv } = require("../apps/web/lib/csv-export.ts");
Module._load = load;

const labels = {
  products: fa.admin.products,
  orders: fa.admin.orders,
  receipts: fa.admin.receipts.tab,
  reviews: fa.admin.reviews.tab,
  tickets: fa.admin.ticketsTab,
  blog: fa.admin.blogTab,
  api: fa.admin.apiTab,
  settings: fa.admin.settingsTab,
};
const nav = () => renderToStaticMarkup(React.createElement(AdminNav, { locale: "fa", labels }));
for (const [route, active] of [
  ["/fa/admin", "/fa/admin"],
  ["/fa/admin/dashboard", "/fa/admin"],
  ["/fa/admin/products/test-product", "/fa/admin/products"],
  ["/fa/admin/receipts", "/fa/admin/receipts"],
]) {
  pathname = route;
  const html = nav();
  const current = html.match(/<a\b[^>]*aria-current="page"[^>]*>/)?.[0];
  assert(current?.includes('href="' + active + '"'));
  assert.equal((html.match(/aria-current="page"/g) || []).length, 1);
  assert(html.includes('aria-controls="admin-navigation"'));
  assert(html.includes('href="/fa/admin/discount-codes"'));
  assert(html.includes('href="/fa/admin/audit-logs"'));
  assert(html.includes("خروج"));
}
const dashboard = (locale, dict) =>
  renderToStaticMarkup(React.createElement(AdminDashboard, { locale, dict }));
const html = dashboard("fa", fa);
assert(html.includes("نمای کلی فروشگاه"));
assert(html.includes('href="/fa/admin/receipts"'));
assert(html.includes('href="/fa/admin/products/test-product"'));
assert(html.includes("۱۰٬۰۰۰ تومان"));
assert.equal((html.match(/<tbody>[\s\S]*?<\/tbody>/)?.[0].match(/<tr>/g) || []).length, 7);
assert(!html.includes("۸۰۰٬۰۰۰ تومان"));
assert(html.includes('style="height:100%"'));
assert(!html.includes("private@example.invalid"));
assert(!html.includes("09000000000"));
assert(dashboard("en", en).includes("Store overview"));
mode = "loading";
assert(dashboard("fa", fa).includes('role="status"'));
mode = "error";
const failed = dashboard("fa", fa);
assert(failed.includes('role="alert"'));
assert(failed.includes("تلاش دوباره"));
assert(!failed.includes("Canva Pro"));

const screen = (Component) =>
  renderToStaticMarkup(React.createElement(Component, { locale: "fa", dict: fa }));
const orders = screen(AdminOrders);
assert(orders.includes("وضعیت سفارش"));
assert(orders.includes("private@example.invalid"));
assert(orders.includes("اسنپ‌پی"));
assert(orders.includes("خروجی CSV"));
const approveButton = () => screen(AdminReceipts).match(/<button\b[^>]*>تأیید<\/button>/)?.[0];
assert(approveButton()?.includes('disabled=""'));
evidence = "review";
assert(approveButton()?.includes('disabled=""'));
evidence = "matched";
assert(approveButton() && !approveButton().includes('disabled=""'));
evidence = "manual";
const manualReceipt = screen(AdminReceipts);
assert(manualReceipt.includes("یادداشت بررسی"));
assert(manualReceipt.includes('aria-describedby="receipt-review-'));
assert(manualReceipt.match(/<button\b[^>]*>تأیید دستی<\/button>/)?.[0].includes('disabled=""'));
evidence = "matched";
receiptOrderStatus = "PAID";
assert(approveButton()?.includes('disabled=""'));
const products = screen(AdminProducts);
assert(products.includes('type="search"'));
assert(products.includes("۱ آزاد داخلی"));
assert(products.includes("۱ رزرو"));
assert(products.includes("۲ در پلن غیرفعال"));
assert(products.includes("موجودی داخلی کم یا صفر"));
assert(products.includes('href="/fa/admin/products/test-product"'));
assert(products.includes("خروجی CSV"));
const csvOut = toCsv(["Col", "Formula"], [["plain, text", "=SUM(A1)"]]);
assert(csvOut.startsWith("\uFEFF"));
assert(csvOut.includes('"plain, text"'));
assert(csvOut.includes("'=SUM(A1)"));
emptyLastPage = true;
assert(screen(AdminOrders).includes("بازگشت به صفحهٔ اول"));
assert(screen(AdminReceipts).includes("بازگشت به صفحهٔ اول"));
assert(!screen(AdminReceipts).includes("رسیدی در صف بررسی نیست"));
const discountHtml = renderToStaticMarkup(React.createElement(AdminDiscountCodes, { locale: "fa" }));
assert(discountHtml.includes("OOSTA15"));
assert(discountHtml.includes("ساخت کد تخفیف جدید"));
const auditHtml = renderToStaticMarkup(
  React.createElement(AdminAuditLogs, { locale: "fa", dict: fa }),
);
assert(auditHtml.includes("ساخت کد تخفیف"));
assert(auditHtml.includes("admin@example.invalid"));
assert(auditHtml.includes('href="/fa/admin/discount-codes"'));
assert(auditHtml.includes("کاربر و کیف پول"));
const ticketsHtml = screen(AdminTickets);
assert(ticketsHtml.includes("مشکل فعال‌سازی"));
assert(ticketsHtml.includes('type="search"'));
const visitsHtml = renderToStaticMarkup(React.createElement(AdminVisits, { locale: "fa" }));
assert(visitsHtml.includes("قیف تبدیل خریداران"));
assert(visitsHtml.includes("خروجی CSV"));
const usersHtml = renderToStaticMarkup(React.createElement(AdminUsers, { locale: "fa" }));
assert(usersHtml.includes("خروجی CSV"));
assert(usersHtml.includes("sara@example.invalid"));
console.log(
  "PASS: admin navigation, receipt and stock links, sales data, private display, and load/error states",
);
