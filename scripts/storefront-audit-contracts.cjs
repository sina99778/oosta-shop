/* eslint-disable @typescript-eslint/no-require-imports */
// Regressions for the 2026-12-07 storefront audit fixes (checkout, signup, CSP, SEO).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
require("tsx/cjs");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

// CSP: nonce-scoped scripts, restricted network targets, no inline/eval in production.
const {
  buildContentSecurityPolicy,
  PERMISSIONS_POLICY,
} = require("../apps/web/lib/content-security-policy.ts");
const csp = buildContentSecurityPolicy({ nonce: "abc123", apiUrl: "https://api.example.test/api" });
const directive = (name) =>
  csp
    .split("; ")
    .find((part) => part.startsWith(name + " "))
    ?.slice(name.length + 1)
    .split(" ") ?? [];
assert.deepEqual(directive("default-src"), ["'self'"]);
assert(directive("script-src").includes("'nonce-abc123'"));
assert(!directive("script-src").includes("'unsafe-inline'"), "No inline scripts without a nonce");
assert(!directive("script-src").includes("'unsafe-eval'"), "No eval in production");
assert(directive("connect-src").includes("https://api.example.test"));
assert(!directive("connect-src").includes("https:"), "connect-src must not allow any https host");
assert.deepEqual(directive("frame-ancestors"), ["'none'"]);
assert.deepEqual(directive("object-src"), ["'none'"]);
assert.deepEqual(directive("form-action"), ["'self'"]);
assert(csp.includes("upgrade-insecure-requests"));
assert(
  buildContentSecurityPolicy({ nonce: "x", development: true }).includes("'unsafe-eval'"),
  "Dev needs eval for React tooling",
);
assert(!buildContentSecurityPolicy({ nonce: "x", apiUrl: "/api" }).includes("/api"));
assert.match(PERMISSIONS_POLICY, /camera=\(\)/);
const proxy = read("apps/web/proxy.ts");
assert.match(proxy, /x-nonce/);
assert.match(proxy, /NextResponse\.redirect\(request\.nextUrl, 308\)/);
assert.match(read("apps/web/app/[locale]/layout.tsx"), /nonce=\{nonce\}/);
console.log("PASS: storefront HTML gets a nonce-based CSP, Permissions-Policy and 308 locale redirect");

// Checkout: DigiPay label, inline phone/code validation and specific error messages.
const cart = read("apps/web/components/shopping-cart.tsx");
assert.match(cart, /method === "digipay"\s*\?\s*fa\s*\?\s*"تأیید و پرداخت با دیجی‌پی"/);
assert.match(cart, /useState<string \| null>\(null\)/, "Clearing the phone must not refill it");
assert.match(cart, /cellNumber \?\? user\?\.phone/);
assert.match(cart, /aria-invalid=\{cellInvalid/);
assert.match(cart, /aria-invalid=\{codeInvalid/);
assert.match(cart, /return apiErrorMessage\(/, "Unknown cart errors fall back to shared messages");
assert.match(cart, /if \(cur === "IRR"\) return sum \+ val;\s*return null;/);
const { normalizeCellInput } = require("../apps/web/lib/iran-phone.ts");
assert.equal(normalizeCellInput("۰۹۱۲۳۴۵۶۷۸۹"), "09123456789");
assert.equal(normalizeCellInput("+98 912 345 6789"), "09123456789");
assert.equal(normalizeCellInput("9123456789"), "09123456789");
assert.equal(normalizeCellInput("0912345"), null);
assert.match(
  read("apps/web/components/supplier-quote-panel.tsx"),
  /quote\.methods\?\.online\s*\|\|\s*quote\.methods\?\.digipay\s*\|\|\s*quote\.methods\?\.paystar\s*\|\|\s*quote\.methods\?\.cardToCard/,
);
console.log("PASS: DigiPay checkout label, quote button and inline checkout validation");

// Signup step 2 can be skipped; checkout does not require the recovery email.
const auth = read("apps/web/components/auth-form.tsx");
assert.match(auth, /onVerified=\{finish\}[\s\S]*onClick=\{finish\}/);
assert.match(auth, /فعلاً رد شو و به سبد خرید برو/);
console.log("PASS: signup verification step offers a skip back to the cart");

// Order detail keeps loaded data on transient errors; variants keep a plan selected.
const order = read("apps/web/components/order-detail.tsx");
assert.match(order, /if \(data\?\.order\.id !== orderId\) \{/);
assert.match(order, /\{error && <QueryError/);
const variants = read("apps/web/components/variant-selector.tsx");
assert(!/setFilters\(\{ \.\.\.filters, \[f\]: e\.target\.value \}\);\s*onChange\(null\)/.test(variants));
assert.match(variants, /onChange\(planForFilters\(next\)\)/);
console.log("PASS: order detail survives refetch errors and facet changes keep a priced plan");

// SEO: cached sitemap, private recovery pages, global error boundary, twitter card.
const sitemap = read("apps/web/app/sitemap.ts");
assert(!/fetchJson<[^>]+>\([^)]*,\s*0\)/.test(sitemap), "Sitemap fetches must use the cache");
assert.match(sitemap, /siteInfoSlugs/);
for (const page of ["forgot-password", "reset-password"]) {
  assert.match(read(`apps/web/app/[locale]/${page}/page.tsx`), /\.\.\.PRIVATE_PAGE_METADATA/);
  assert.match(read("apps/web/app/robots.ts"), new RegExp(`"/fa/${page}"`));
}
assert.match(read("apps/web/app/global-error.tsx"), /<html[\s\S]*<body/);
assert.match(read("apps/web/app/[locale]/layout.tsx"), /card: "summary_large_image"/);
console.log("PASS: sitemap caching, private recovery pages, global error page and social cards");

// Touch targets are at least 44px.
assert.match(read("apps/web/components/home.module.css"), /\.tabs button \{\s*min-height: 44px/);
assert.match(read("apps/web/components/product-detail.module.css"), /min-width: 2\.75rem;\s*min-height: 2\.75rem/);
assert(!read("apps/web/components/home-compare.tsx").includes("inline-flex h-9"));
console.log("PASS: touch targets meet 44px");

const sitePolicies = read("apps/web/lib/site-policies.ts");
assert.match(sitePolicies, /indexedPolicySlugs\s*=.*?"api-guide"/);
assert.match(sitePolicies, /slug:\s*"api-guide"/);
assert.match(sitePolicies, /https:\/\/vibi\.top/);
assert.match(sitePolicies, /https:\/\/api\.vibi\.top\/wallet/);
assert.match(sitePolicies, /https:\/\/api\.vibi\.top\/v1/);
assert.match(sitePolicies, /deepseek-v4\.1-flash/);
assert.match(sitePolicies, /Trae/);
assert.match(sitePolicies, /Cursor/);
assert.match(sitePolicies, /Cline/);
assert(!sitePolicies.includes("t.me/vibiapi"));
assert(!sitePolicies.includes("api.vibi.top/docs"));
const markdown = read("apps/web/components/markdown.tsx");
assert.match(markdown, /<pre[\s\S]*<code>/);
const productDetailView = read("apps/web/components/product-detail-view.tsx");
assert.match(productDetailView, /isApiProduct/);
assert.match(productDetailView, /\/p\/api-guide/);
const orderDetail = read("apps/web/components/order-detail.tsx");
assert.match(orderDetail, /isApiProduct/);
assert.match(orderDetail, /\/p\/api-guide/);
console.log("PASS: API guide page and fenced code block Markdown contracts");
