# ثبت بازبینی بک‌اند و کارایی (۲۰۲۶-۱۲-۰۵)

گزارش کامل: [docs/audit/2026-12-05/backend-performance-review-fa.md](../../audit/2026-12-05/backend-performance-review-fa.md)

موارد مرتبط با امنیت و دسترس‌پذیری، که هنوز رفع نشده‌اند:
- C1: پس از یک شکست، تلاش مجدد نرخ ارز تا ۸ ساعت ممکن نیست. این ممکن است قیمت‌گذاری همهٔ پلن‌های تأمین‌کننده را چند ساعت متوقف کند.
- C2: limiter سراسری ۱۲۰ درخواست در دقیقه به‌ازای IP شامل تصاویر هم می‌شود. limiter مشترک ورود و ثبت‌نام ۱۰ درخواست در ۱۵ دقیقه است و درخواست‌های موفق را هم می‌شمارد. پشت CGNAT خطر رد شدن کاربران واقعی وجود دارد.
- I3: مسیرهای سفارش بلاب تصویر محصول و رسیدها را بار می‌کنند. ریسک OOM در کانتینر ۲۵۶MB وجود دارد.
- I10: کانفیگ Nginx مخزن با سرور زنده هم‌خوان نیست. `server_tokens` نسخهٔ Nginx را افشا می‌کند.
- S6: اعتبارنامه‌های تحویلی در `inventory_items` به‌صورت متن خام ذخیره می‌شوند. بکاپ‌ها رمزشده‌اند.

آزمون‌ها: `npm run verify` و `npm run lint` با exit 0. کدی تغییر نکرد.
محدودیت: بدون دسترسی به DB یا کانفیگ سرور. هیچ حساب یا پرداختی ساخته نشد. این ثبت ادعای امن بودن کل سیستم نیست.

---

## وضعیت پس از اجرای فاز ۱ و ۲ (۱۵ آذر ۱۴۰۵ / 2026-12-05)

commit کد و تست‌ها: `f91e816` (`codex/oosta-redesign-security-checkpoint`) · نسخهٔ مستقر روی سرور: `/opt/oostaAI/releases/20261205-perf-phase1-2`

### اصلاحات اعمال‌شده و تأییدشده
- **C1 (نرخ ارز):** در [navasan.ts](../../../apps/api/src/modules/suppliers/navasan.ts) و [fx.service.ts](../../../apps/api/src/modules/suppliers/fx.service.ts) پس از شکست دریافت، تلاش مجدد با backoff (`۵`، `۱۵` و `۶۰` دقیقه داخل سقف ماهانهٔ `۱۰۰`) و هشدار تلگرامی با cooldown دو ساعته در خطا یا عمر بالای ۶ ساعت اضافه شد (عمر ۱۰ ساعتهٔ `usableFxRates` طبق تست‌های `fx-regressions.ts` دست‌نخورده ماند).
- **C2 (محدودیت درخواست CGNAT):** در [rateLimit.ts](../../../apps/api/src/middleware/rateLimit.ts) و [auth.routes.ts](../../../apps/api/src/modules/auth/auth.routes.ts) سقف سراسری به `300` در دقیقه رسید و `GET/HEAD` تصویر محصول (`/products/:id/image`، `/product-images/:id`) و `/auth/session` معاف شدند؛ محدودیت `/auth/login` به کلید `IP + email/phone` و `skipSuccessfulRequests: true` تغییر کرد و `/auth/signup` محدودکنندهٔ جداگانه (`20` در ۱۵ دقیقه) گرفت.
- **C3 (کش تصویر محصول):** در [catalog.controller.ts](../../../apps/api/src/modules/catalog/catalog.controller.ts) تصاویر نسخه‌دار (`?v=...`) هدر `Cache-Control: public, max-age=31536000, immutable` برمی‌گردانند.
- **I3 (حذف بلاب از سفارش و ادمین):** در [orders.service.ts](../../../apps/api/src/modules/orders/orders.service.ts)، [blu-invoice.ts](../../../apps/api/src/modules/orders/blu-invoice.ts)، [admin.service.ts](../../../apps/api/src/modules/admin/admin.service.ts) و [live-adapters.ts](../../../apps/api/src/modules/suppliers/live-adapters.ts) خواندن `Product.imageData` و `Receipt.imageData` حذف شد (`omit: { imageData: true }` / `select` صریح) و گارد استاتیک جلوگیری از `product: true` و `receipts: true` به [security-regression.cjs](../../../scripts/security-regression.cjs) اضافه شد.
- **I4 و I5 (مسیر خواندنی سبد خرید):** `releaseExpiredCart()` از `GET /cart` و `POST /cart/items` در [cart.routes.ts](../../../apps/api/src/modules/orders/cart.routes.ts) حذف شد و پیش‌نمایش قیمت در `GET /cart` با `{ allowSync: false }` در [suppliers.service.ts](../../../apps/api/src/modules/suppliers/suppliers.service.ts) از همگام‌سازی زندهٔ HTTP داخل درخواست `GET` جلوگیری می‌کند.
- **I7 (آمادگی و لاگ خطا):** مسیر `GET /health/ready` (`private, no-store`) در [health.ts](../../../apps/api/src/routes/health.ts) سن نرخ ارز و کاتالوگ تأمین‌کننده‌ها را برمی‌گرداند و لاگ خطای پس‌زمینه در `checkout.ts`، `suppliers.service.ts` و `stock-alerts.ts` کد/نوع خطا را بدون افشای دادهٔ حساس ثبت می‌کند.
- **I10 (امنیت Nginx):** `server_tokens off;` در [default.conf](../../../deploy/nginx/default.conf) و `/etc/nginx/nginx.conf` سرور زنده اعمال و ریلود شد.

### نتایج بررسی‌ها پس از آخرین تغییر
- `npm run lint` (ریشه و `@oosta/web`): `exit 0` (`0` خطا).
- `npm run build --workspace=@oosta/api`: موفق.
- `npm audit --omit=dev`: `found 0 vulnerabilities`.
- `npm run verify` (`typecheck`، `test:dependencies`، ۲۴ اسکریپت `test:contracts`، `test:security` و `test:isolated` روی دیتابیس یک‌بارمصرف): پاس کامل (`exit 0`).
- **سرور زنده (`https://oostaai.store`):**
  - `GET /api/health/ready` ← `200` (`{"status":"ok","database":"connected","fx":{"ageSeconds":8492},"suppliers":{"configuredCount":6,"staleCount":0,"maxAgeSeconds":36}}`).
  - `GET /api/products/:id/image?v=...` ← `HTTP/2 200` با `cache-control: public, max-age=31536000, immutable` (هدر CDN هنوز `x-cache: BYPASS` است).
  - صفحهٔ خطای Nginx فقط `nginx` را نشان می‌دهد (بدون `nginx/1.24.0`).
  - `/fa/products` و `/fa/products/chatgpt` ← `HTTP 200`.

### به‌روزرسانی تکمیلی C3 (ابر آروان)
- دو Page Rule محدود در پنل ArvanCloud برای `oostaai.store` ثبت و فعال شدند (`Weight: 100` و `105`، بالاتر از `Default`، با `Cache Level: Apply QueryString` و `Cache Max Age: 30 Days` و `Browser Cache: Default`):
  - `*oostaai.store/api/products/*/image*`
  - `*oostaai.store/api/product-images/*`
- کش عمومی `/api/*` فعال نشد؛ تست زنده پس از ثبت قانون:
  - `GET /api/products/cmwfqkled0006nj01dffhn1b4/image?v=1795877269339` در درخواست اول `x-cache: MISS` و در درخواست دوم `x-cache: HIT` با `cache-control: public, max-age=31536000, immutable` برگرداند.
  - `GET /api/auth/session` همچنان `cache-control: private, no-store` و `x-cache: BYPASS` برمی‌گرداند.

### اجرای فاز ۳ (I1, I2, S10 — کامیت `d3f1098` و استقرار `20261205-perf-phase3`)
- **مسیر مقایسهٔ سبک و کش خواندن کاتالوگ (I1):**
  - افزودن `GET /api/products/compare?slugs=...` (حداکثر ۸ اسلاگ تکراری‌زدایی‌شده با بازگشت فقط `id`، `name`، `slug` و `plans` و حذف `description`، `specs`، `reviews`، `ratingAgg` و `getRelated`) در `catalog.schemas.ts`، `catalog.controller.ts`، `catalog.routes.ts` و `catalog.service.ts`.
  - جایگزینی ۳ درخواست موازی `/products/:slug` در `apps/web/components/home-sections.tsx` با یک درخواست `GET /products/compare?slugs=chatgpt,gemini,claude` (`revalidate=0`).
  - افزودن کش خواندنِ درون‌حافظه با TTL کوتاه فقط در `NODE_ENV === "production"` (`60` ثانیه برای `listCategories` و `getBestselling`، `15` ثانیه برای `listProducts`، `getProductBySlug` و `getCompareProducts`، سقف ۱۰۰ ورودی و هم‌جوش‌سازی درخواست‌های هم‌زمان) به‌همراه `invalidateCatalogCache()` در تغییرات ادمین (`admin.service.ts`) و همگام‌سازی/قیمت‌گذاری تأمین‌کننده (`suppliers.routes.ts`).
- **مسیر سبک قیمت/موجودی صفحهٔ محصول (I2, S10):**
  - افزودن `GET /api/products/:slug/prices` (بدون کشِ حافظه‌ای تا `expiresAt` کهنه نشود، ولی بدون خواندن تصویر، دیدگاه و محصولات مرتبط).
  - به‌روزرسانی `apps/web/components/product-detail-view.tsx` برای استفاده از `/products/:slug/prices` هم در زمان انقضای قیمت استعلامی و هم در بازبینی ۳۰ثانیه‌ای موجودی جمینای (جایگزین `router.refresh()` روی کلاینت).
- **راستی‌آزمایی و نتایج زنده:**
  - تست‌های محلی: `npm run build --workspace=@oosta/api`، `npx tsc --noEmit -p apps/web/tsconfig.json`، `npm run lint`، `npm audit --omit=dev` (۰ آسیب‌پذیری)، و `npm run verify` (پس از یک خطای موقت `ECONNRESET` در اجرای هم‌زمان، در اجرای مستقل با کد ۰ پاس شدند). بیلد تولیدی `@oosta/web` (`next build`) داخل کانتینر Docker روی سرور انجام و سبز شد.
  - اندازه‌گیری روی مبدا و HTTPS (`oostaai.store`):
    - `GET /products/compare?slugs=chatgpt,gemini,claude`: وضعیت `200`، حجم `67,944B`، زمان مبدا `56ms` (سرد) → `12ms` (کش گرم)، از طریق HTTPS حدود `0.32s`.
    - `GET /products/chatgpt/prices`: وضعیت `200`، حجم `10,420B` در برابر `52,994B` برای `/products/chatgpt` (~۸۰٪ کاهش حجم)، `29ms` روی مبدا (`0.44s` روی HTTPS).
    - `GET /fa`: روی مبدا پس از درخواست اولِ پس از راه‌اندازی (`3.29s`) به `0.20s` / `0.17s` رسید (`0.45s` روی HTTPS)؛ `GET /fa/products/chatgpt` با وضعیت `200` در `0.38s` مبدا (`0.46s` HTTPS).

### رفع یافته‌های بازبینی دوم (N1 تا N10 — کامیت `d76851a` و استقرار `20261205-audit-fixes`)
- **N1 (کلید واقعی محدودکنندهٔ ورود + سقف IP):**
  - در `apps/api/src/middleware/rateLimit.ts` تابع `normalizeLoginIdentifier` اضافه شد تا کلید `loginRateLimiter` از `body.identifier` (با پشتیبانی جایگزین از `email`/`phone`) ساخته شود، ایمیل را کوچک و ارقام فارسی/عربی را لاتین کند و پیش‌شماره‌های `+98`/`0098`/`98` موبایل را به `09...` یکسان سازد.
  - یک محدودکنندهٔ درشت به‌ازای هر IP (`createLoginIpRateLimiter`، سقف ۱۰۰ شکست در ۱۵ دقیقه با `skipSuccessfulRequests: true`) روی `POST /auth/login` پیش از محدودکنندهٔ هر حساب اضافه شد تا از credential stuffing جلوگیری کند.
  - تست رگرسیون در `scripts/security-regression.cjs` به بدنهٔ واقعی `identifier`، یکسان‌سازی شماره موبایل و آزمایش سقف ۱۰۰ خطای IP به‌روزرسانی شد.
- **N2 (هشدار تغییر پیشنهاد تأمین‌کننده و شمارش در آمادهٔ‌به‌کار):**
  - در `apps/api/src/modules/suppliers/suppliers.service.ts` هنگام همگام‌سازی کاتالوگ، تبدیل وضعیت mappingهای فعال به `changed` با نمایش نام محصول/پلن و diff فیلدها (با cooldown ۶۰ دقیقه‌ای) به ادمین در تلگرام اطلاع داده می‌شود.
  - شمارندهٔ `countChangedMappings` اضافه شد که در پاسخ داخلی `/health/ready` گزارش می‌شود (روی سرور زنده در لحظهٔ استقرار مقدار `51` ثبت شد). تغییر ساختار fingerprint و نگاشت دستی پلن‌ها دست‌نخورده ماند.
- **N3 (حاشیهٔ امن بودجهٔ نرخ ارز نوسان):**
  - فاصلهٔ عادی دریافت در `navasan.ts` از ۸ ساعت به ۹ ساعت افزایش یافت (حدود ۸۳ تلاش در ۳۱ روز)، سقف تلاش مجدد در هر رخداد خطا به `FX_MAX_RETRIES_PER_INCIDENT = 4` محدود شد و در `fx.service.ts` هنگام افت بودجهٔ باقی‌مانده به کمتر از ۵ درخواست (با cooldown ۱۲ ساعته) هشدار تلگرامی ارسال می‌شود.
- **N4 (بستن دسترسی مستقیم به مبدا خارج از ArvanCloud):**
  - روی فایروال سرور (`ufw`)، قواعد عمومی `Nginx Full`، `80/tcp` و `443/tcp` حذف شدند و دسترسی ورودی پورت‌های `80,443/tcp` فقط برای ۱۴ رنج IP رسمی اعلام‌شده از `https://www.arvancloud.ir/en/ips.txt` باز ماند (دسترسی `OpenSSH` / `22/tcp` حفظ شد).
  - بررسی از بیرون سرور (بدون پروکسی): `https://oostaai.store/fa` پاسخ `200` داد و اتصال مستقیم HTTP/HTTPS به `91.107.254.140` با timeout (کد `000`) مسدود شد.
- **N5 (تست‌پذیری کش کاتالوگ و ابطال هنگام فروش موجودی داخلی):**
  - `cachedRead` در `catalog.service.ts` متغیر `CATALOG_CACHE=on|off` را می‌پذیرد و در `scripts/security-regression.cjs` تست رفتاری برای hit کش، `invalidateCatalogCache()` و کش نشدن خطا اضافه شد.
  - فراخوانی `invalidateCatalogCache()` به `claimAvailableStock` و `releaseExpiredBluStock` (`blu-stock.ts`) و آزادسازی سبد (`cart-state.ts`) اضافه شد.
- **N6 (پذیرش کاهش یا برابری قیمت در لحظهٔ پرداخت):**
  - در `apps/api/src/modules/suppliers/checkout.ts` چک‌های `/pay` و کارت‌به‌کارت تغییر کرد تا فقط **افزایش** قیمت یا هزینهٔ تأمین‌کننده بالاتر از فاکتور تأییدشده (`gt`) موجب خطای `CART_CHANGED` شود (کاهش یا برابری مجاز است). تست `apps/api/scripts/supplier-fulfillment-regressions.ts` برای بررسی هر دو حالت افزایش (`9` → `CART_CHANGED`) و کاهش (`7` → `201`) به‌روزرسانی شد. گرد کردن قیمت به ۱۰۰۰ تومان و شمارش `CART_CHANGED` در قیف فعلاً انجام نشدند.
- **N7، N9 و N10:**
  - `GET /health` فیلد `uptime` را حذف کرد و `GET /health/ready` برای درخواست‌های عمومی فقط `{ status }` برمی‌گرداند و جزئیات عملیاتی (از جمله `changedMappings`) فقط روی loopback یا هدر `X-Internal-Render` قابل‌مشاهده است.
  - در `product-detail-view.tsx` هنگام به‌روزرسانی از `/prices`، پلن‌هایی که دیگر در پاسخ نباشند به‌صورت `OUT_OF_STOCK` علامت می‌خورند (N9).
  - در `apps/web/lib/api-error-message.ts` ترجمهٔ فارسی و انگلیسی هر ۷ کد خطای مشتری‌محور (`SUPPLIER_PRICE_CHANGED`، `QUOTE_ALREADY_USED`، `PAYMENT_WINDOW_CLOSED`، `PAYMENT_INITIALIZING`، `CART_SESSION_CHANGED`، `INVOICE_LIMIT`، `MIXED_CURRENCY`) افزوده شد (N10).

### راستی‌آزمایی این مرحله
- `npm run lint`، `npm audit --omit=dev` (`0 vulnerabilities`) و `npm run verify` (شامل typecheck، contracts، `security-regression.cjs`، و `test:isolated` روی پایگاه‌دادهٔ یک‌بارمصرف) پس از آخرین تغییر کد با کد `0` پاس شدند؛ بیلد تولیدی `oosta-api` و `oosta-web` (`next build`) داخل Docker روی سرور انجام شد.
- بررسی زنده پس از استقرار: `https://oostaai.store/api/health` بدون `uptime`، `https://oostaai.store/api/health/ready` فقط `{"status":"ok"}`، و داخل کانتینر `127.0.0.1:4000/health/ready` خروجی کامل با `changedMappings: 51` برگرداند.

### رفع پسرفت N3 و ابطال پس از commit در N5 (کامیت `5494bed` و استقرار `20261205-fx-cache-fix`)
- **اصلاح پسرفت نرخ ارز (N3):**
  - در `apps/api/src/modules/suppliers/navasan.ts` بازهٔ عادی `FX_INTERVAL_MS` به ۸ ساعت برگشت تا پیش از انقضای ۱۰ساعته حاشیهٔ امن ۲ساعته حفظ شود.
  - در `mayAttempt()` شرط `FX_MAX_RETRIES_PER_INCIDENT = 4` فقط تا زمانی اعمال می‌شود که نرخ قابل‌استفاده‌ای در snapshot باقی مانده باشد (`hasUsableFx`)؛ با انقضای نرخ قابل‌استفاده (`!hasUsableFx`)، تلاش مجدد ساعتی تا بازیابی (در سقف بودجهٔ ۱۰۰) ادامه می‌یابد تا قطعی ۱٫۵ تا ۶ ساعته به بی‌قیمتی ۹ساعته منجر نشود.
  - در `scripts/fx-contracts.cjs` شبیه‌سازی دقیقه‌ای قطعی برای بازه‌های ۳۰، ۹۰، ۱۸۰ و ۳۶۰ دقیقه اضافه شد (۰ دقیقه بی‌قیمتی در ۳۰ دقیقه، حداکثر ≤۲۵ دقیقه در ۹۰ دقیقه، و بازیابی ظرف ≤۶۰ دقیقه پس از پایان قطعی‌های ۳ و ۶ ساعته).
- **انتقال `invalidateCatalogCache()` به پس از commit تراکنش (N5):**
  - فراخوانی `invalidateCatalogCache()` از داخل تراکنش‌ها در `blu-stock.ts` (`claimAvailableStock`, `releaseExpiredBluStock`) و `cart-state.ts` (`releaseCartLine`, `expireCartOrders`) برداشته شد و پس از پایان موفقیت‌آمیز `$transaction` در `orders.service.ts`، `cart-checkout.ts`، `checkout.ts`، `cart.routes.ts`، `cart-state.ts`، `blu-stock.ts` و `admin.service.ts` (`approveReceipt`) قرار گرفت.
- **راستی‌آزمایی و وضعیت زنده:**
  - `npm run build --workspace=@oosta/api`، `npm run lint`، `npm audit --omit=dev` (۰ آسیب‌پذیری) و `npm run verify` پس از آخرین تغییر کد با کد `0` پاس شدند؛ کانتینر `oosta-api` روی سرور بیلد و بازراه‌اندازی شد.
  - پس از استقرار: `https://oostaai.store/fa` وضعیت `200`، `https://oostaai.store/api/health/ready` مقدار `{"status":"ok"}` (`200`)، و بررسی داخلی کانتینر وضعیت `ok` با `suppliers.staleCount: 0` و **`changedMappings: 52`** را گزارش کرد (فهرست تغییرکرده‌ها شامل محصولاتی مانند `zoom` با ۷ مورد، `chatgpt` با ۶ مورد از جمله `ChatGPT Go – 3 Months (3D Warranty)` و `ChatGPT Plus یک‌ماهه · ضمانت کامل ۳۰ روزه`، `codex-api` با ۴ مورد و `elevenlabs` با ۳ مورد است).

### محدودیت‌های باقی‌مانده
- مورد **N8** (هدر تکراری بی‌خطر `Cache-Control` بین Nginx و API)، گرد کردن به ۱۰۰۰ تومان در **N6** و ثبت آماری `CART_CHANGED` در قیف عمداً در این مرحله انجام نشدند.
- روی محیط زنده ۵۲ نگاشت تغییرکرده (`changedMappings: 52`) در پنل ادمین تأمین‌کننده (`Admin -> Suppliers`) نیاز به بازبینی و تأیید دستی دارند و تغییر ساختار fingerprint به دو بخش حیاتی/متنی هنوز انجام نشده است.
- فاز ۴ (`worker` جدا، ایندکس‌ها، انتقال فایل تصویر به دیسک/S3)، فاز ۵ (اطلاع‌رسانی «خبرم کن» و رمزنگاری اعتبارنامه‌ها) و همگام‌سازی کامل `/etc/nginx/` هنوز باقی مانده‌اند.
- تست پرداخت واقعی کاربر، ارسال واقعی هشدار تلگرام هنگام sync و polling ۳۰ثانیه‌ای مرورگر زنده اجرا نشدند.
