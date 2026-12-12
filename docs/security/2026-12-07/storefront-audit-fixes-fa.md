# چک‌لیست اصلاح ممیزی فروشگاه — ۲۰۲۶-۱۲-۰۷

منبع: گزارش ممیزی جامع فرانت/بک/سئو/امنیت (۶ بحرانی، ۲۳ مهم، ۱۰ پیشنهادی). هر ادعا پیش از اصلاح در کد بررسی شد. برای باگ‌های منطقی/امنیتی ابتدا رگرسیون نوشته و شکست آن دیده شد، سپس اصلاح انجام شد (موارد استثنا ذکر شده‌اند).

نماد: ✅ اصلاح و تست شد · 🟡 اصلاح جزئی · ⏸️ عمداً انجام نشد (دلیل ذکر شده)

## بحرانی

- ✅ **قفل ۳۰ دقیقه‌ای سبد/موجودی در خطای تیکت دیجی‌پی** — `cart-checkout.ts` حالا `DIGIPAY` را به `expireOnlineCartOrder` می‌دهد. رگرسیون در `cart-regressions.ts` (خطای HTTP 500 مصنوعی از دیجی‌پی): پیش از اصلاح موجودی `RESERVED` ماند؛ پس از اصلاح موجودی `AVAILABLE`، خط سبد آزاد و تلاش دوباره `PAYMENT_INITIALIZING` نمی‌گیرد. مسیر تأمین‌کننده (`online-order-expiry.ts`) از قبل `DIGIPAY` را داشت.
- ✅ **`rejectReceipt`** — رد دوبارهٔ رسید `REJECTED` ← `409 ALREADY_REVIEWED`؛ رد رسید تأییدشده روی سفارش غیر `PAID` (مثل `PAID_PENDING_FULFILLMENT`) ← `409 ORDER_NOT_REJECTABLE` بدون تغییر وضعیت؛ در `undo` حالا `refundedAmount/refundedAt` هر قلم ثبت و ایمیل `ORDER_REFUNDED` در صف قرار می‌گیرد؛ مسیر تأمین‌کنندهٔ دستی پس از آزادسازی موجودی `invalidateCatalogCache()` صدا می‌زند. رسید **PENDING کهنه** روی سفارش پرداخت‌شده همچنان قابل رد است (smoke این را بررسی می‌کند؛ نسخهٔ اول نگهبان این را اشتباهاً بسته بود و smoke آن را گرفت). موجودی افشاشده همچنان به انبار برنمی‌گردد. رگرسیون: `regressions.ts`.
- ✅ **متن دکمهٔ پرداخت دیجی‌پی** — شاخهٔ صریح «تأیید و پرداخت با دیجی‌پی».
- ✅ **بن‌بست مرحلهٔ ۲ ثبت‌نام** — دکمهٔ «فعلاً رد شو و به سبد خرید برو» که `finish()` را صدا می‌زند. بک‌اند برای پرداخت تأیید ایمیل بازیابی نمی‌خواهد (بررسی شد).
- ✅ **CSP واقعی** — `proxy.ts` برای هر درخواست HTML یک nonce می‌سازد؛ `lib/content-security-policy.ts`: `script-src 'self' 'nonce-…' 'strict-dynamic'` + GA، `connect-src` فقط self/API/GA، `form-action 'self'`، `frame-src` فقط YouTube/Aparat، `object-src 'none'`، `upgrade-insecure-requests`؛ `unsafe-eval` فقط در dev. `Permissions-Policy` اضافه شد. لایهٔ locale با خواندن `x-nonce` همهٔ صفحات را dynamic نگه می‌دارد (build تأیید کرد). در مرورگر پیش‌نمایش: صفحه hydrate شد، هیچ خطای CSP در کنسول نبود. محدودیت: `style-src` هنوز `'unsafe-inline'` دارد (استایل‌های inline ری‌اکت/تم ادمین) و `img-src` هر `https:` را می‌پذیرد (تصاویر خارجی وبلاگ).
- 🟡 **بهینه‌سازی تصویر** — ابعاد صریح، `loading="lazy"` و `decoding="async"` برای تامبنیل گالری و کارت محصول. `next/image`/تبدیل WebP سمت API و حذف `scale(2.15)` انجام **نشد**: `scale` بخشی از طراحی تأییدشدهٔ لوگوهاست و resize سمت سرور تغییر زیرساختی جدا لازم دارد.

## مهم — بک‌اند

- ✅ **رندشدن تخفیف برای زرین‌پال IRT** — تخفیف ریالی مضرب ۱۰ ریال (کف به پایین)؛ سقف ریالی هم مضرب ۱۰. تست: `500050 × 15%` ← `75000` (قبلاً `75007`).
- ✅ **پاک‌شدن `digipayTracking` در پرداخت دیرهنگام** — ثبت `lateCartPayment` حالا داخل تراکنش با `lockOrder` و روی متادیتای تازه merge می‌شود. رگرسیون پیش از اصلاح شکست خورد.
- ✅ **کش توکن دیجی‌پی پس از 401** — حذف توکن و یک بار تلاش مجدد. `digipay-contracts.cjs` بدون اصلاح با `HTTP 401` شکست خورد.
- ✅ **`notifyAdmin` مسدودکننده در `flagDigipayReview`** — fire-and-forget.
- ✅ **نگاشت خطای Prisma** — `P2034` ← `409 TRANSACTION_CONFLICT` (لاگ می‌شود)، `P2024/P2028` ← `503 SERVICE_UNAVAILABLE` (لاگ می‌شود)؛ سایر کدها مثل قبل `400`. (این رگرسیون پیش از اصلاح اجرا نشد؛ رفتار قبلی آشکارا `400` بود.)
- ✅ **ایندکس‌های دیتابیس** — migration `20261207000100_hot_path_indexes` (OrderItem، InventoryItem، SupplierFulfillment، CartLine، Order). `test-isolated.cjs` حالا پس از migrate با `prisma migrate diff --exit-code` اختلاف schema/migration را رد می‌کند؛ با حذف عمدی یک ایندکس شکست آن دیده شد. `EXPLAIN ANALYZE` روی دادهٔ تولیدی اجرا نشد.
- ✅ **`Cache-Control: private, no-store` روی `/payments/digipay/callback`** — با تست.
- ✅ **DoS کپچای مهمان** — حداکثر ۵ چالش زنده برای هر IP (قدیمی‌ترین جایگزین می‌شود). `api-audit-contracts.cjs` پیش از اصلاح شکست خورد.
- ✅ **Rate limit اختصاصی** — `/track` (۱۲۰/دقیقه)، ثبت نظر (۱۰/۱۵ دقیقه)، `POST /auth/stock-alerts` (۳۰/۱۵ دقیقه)؛ کلید حساب کاربری یا IP. تست برای `/track`. محدودیت: MemoryStore بین replicaها مشترک نیست.
- ✅ **تحمل غلط املایی برندهای کوتاه** — آستانه از ۵ به ۴ حرف و فاصلهٔ OSA (جابه‌جایی دو حرف = یک ویرایش). تست `gork`←Grok و `cluade`←Claude پیش از اصلاح شکست خورد. جستجوی چندکلمه‌ای توکنی و `pg_trgm` انجام نشد.
- ⏸️ **ریدایرکت `/fa` ثابت در بازگشت دیجی‌پی** — نیاز به عبور locale از سه مسیر checkout یا افزودن query به callbackUrl درگاه دارد که بدون آزمون با درگاه واقعی تأیید‌پذیر نیست.
- ⏸️ **`deliverDigipayPurchase` برای سفارش pending** — تغییر آن می‌تواند تسویهٔ دیجی‌پی را تحت تأثیر قرار دهد؛ تصمیم کسب‌وکاری لازم است.
- ⏸️ **`recover()` سنکرون در callback، N+1 سبد، استعلام موازی تأمین‌کننده، `autoApplyWelcomeGift`، ستون‌های denormalized قیمت، صفحه‌بندی `/orders` و `/admin/products`، `connection_limit`** — تغییرات معماری/کارایی که بدون اندازه‌گیری بار واقعی انجام نشدند.
- ⏸️ **Scope و انقضای کلید API** — نیاز به migration، UI ادمین و تعیین scopeها توسط مالک.
- ⏸️ **ریدایرکت HTTP→HTTPS در Nginx** — بلوک HTTPS به گواهی سرور وابسته است؛ تغییر بدون دسترسی به VPS ممکن است سایت را از کار بیندازد.

## مهم — فرانت‌اند

- ✅ دکمهٔ خرید `SupplierQuotePanel` وقتی فقط دیجی‌پی فعال است.
- ✅ شمارهٔ موبایل دیجی‌پی دیگر با پاک‌کردن دوباره پر نمی‌شود؛ اعتبارسنجی inline موبایل (`lib/iran-phone.ts`، هم‌رفتار با API) و کد تخفیف با `aria-invalid`؛ دکمهٔ پرداخت دیجی‌پی تا شمارهٔ معتبر غیرفعال است.
- ✅ `failure()` سبد برای کدهای ناشناخته به `apiErrorMessage` (شبکه، rate limit، اعتبارسنجی، `PAYMENT_INITIALIZING`…) برمی‌گردد.
- ✅ جمع سبد مهمان ارزهای غیر ریال/تومان را جمع نمی‌زند (برآورد پنهان می‌شود).
- ✅ `OrderDetail` در خطای گذرا دادهٔ لودشده را نگه می‌دارد و بنر تلاش مجدد نشان می‌دهد.
- ✅ تغییر فیلتر پلن، پلن فعلی (اگر هنوز منطبق است) یا اولین پلن موجود منطبق را انتخاب می‌کند. باز ماندن پیش‌فرض `<details>` انجام **نشد** چون قرارداد طراحی (`variant-ui-contracts.cjs`) بسته‌بودن آن را الزام می‌کند.
- ✅ خطای ایمیل دعوت: اسکرول و فوکوس روی `#invite-email`.
- ✅ `localizeCategoryName` مشترک برای کارت، فیلتر و breadcrumb؛ نام فارسی ناشناخته در `/en` به slug انسانی تبدیل می‌شود.
- ✅ `app/global-error.tsx` (دوزبانه)؛ مرز خطای locale به `retry()` نکست ۱۶ منتقل شد. `app/not-found.tsx` ریشه ساخته نشد چون همهٔ مسیرها به locale ریدایرکت می‌شوند و `[locale]/not-found.tsx` وجود دارد.
- ✅ Tap target ها: ستاره‌ها، میان‌برهای Hero، تب‌ها، لینک‌های مقایسه، فیلترها و دکمهٔ خروج موبایل ≥ ۴۴px.
- ✅ گرید تبلت ۲ ستونه (در پیش‌نمایش ۷۶۸px بررسی شد)؛ جدول مقایسه `overflow-x: auto`؛ تب‌ها `flex-wrap`.
- ✅ CLS کاور مقاله: `width/height`، `aspect-ratio: 16/9`، `fetchPriority="high"`.
- ⏸️ جستجوی هدر و Autocomplete، گالری/Lightbox، دکمهٔ «خرید فوری»، هشدار سبد ترکیبی، همگام‌سازی بین تب‌ها (`BroadcastChannel`)، `AbortController`/Retry در `useApi`، تفکیک Timeout/Offline، حذف درخواست‌های تکراری، تقسیم PDP به Server Component — قابلیت‌ها/بازطراحی‌های جدا که در این دور انجام نشد.

## سئو

- ✅ `sitemap.ts` از کش ۱ ساعته استفاده می‌کند و صفحات کاتالوگ را موازی می‌گیرد؛ `about`/`contact` اضافه شد.
- ✅ `forgot/reset-password`: `PRIVATE_PAGE_METADATA` (بدون canonical/OG صفحهٔ اصلی) و `disallow` در `robots.ts`.
- ✅ ریدایرکت ریشه `308`؛ کارت `twitter: summary_large_image`.
- ⏸️ ISR صفحات عمومی: با CSP مبتنی بر nonce ناسازگار است (nonce رندر dynamic لازم دارد). امنیت CSP ترجیح داده شد.
- ⏸️ `FAQPage` JSON-LD، Regex Nginx برای `oosta-hero-v1-480.webp`، fallback مرورگرهای قدیمی CSS، اسکلتون `loading.tsx`، نشان ساماندهی، شرط تأیید برای هدیهٔ خوش‌آمد — انجام نشد.

## بررسی‌های اجراشده

- `npm run typecheck`: موفق (api و web).
- ESLint فایل‌های تغییرکردهٔ API/اسکریپت‌ها و `npm run lint -w @oosta/web`: بدون خطا.
- `npm run build -w @oosta/web`: موفق؛ همهٔ مسیرهای `/[locale]` dynamic (ƒ).
- `npm run verify` (typecheck، dependency، contracts، security، isolated روی دیتابیس یک‌بارمصرف): اجرای اول یک شکست smoke داشت (رد رسید PENDING کهنه روی سفارش پرداخت‌شده ← 409)؛ نگهبان اصلاح شد و اجرای نهایی با کد خروج ۰ و «ALL CHECKS PASSED (199 checks)» تمام شد.
- پیش‌نمایش مرورگر (`storefront-preview`، حالت dev): هدرهای CSP/Permissions-Policy دیده شد، hydrate انجام شد، بدون نقض CSP؛ گرید تبلت ۲ ستونه.
- `npm audit --omit=dev`: **۰ آسیب‌پذیری**.
- `npm audit`: **۸ هشدار باز در وابستگی‌های dev** (۷ high، ۱ critical — `cross-spawn`، `minimatch` از زنجیرهٔ `typescript-eslint`). در این تغییر وابستگی‌ای عوض نشد؛ این هشدارها از زمان سند ۲۰۲۶-۱۱-۰۵ جدید هستند و باز می‌مانند.

## محدودیت‌ها

این تغییرات با تست‌های محلی و دیتابیس یک‌بارمصرف بررسی شده‌اند؛ هیچ درگاه، تلگرام یا مدل پولی واقعی فراخوانی نشد. Lighthouse/اندازه‌گیری واقعی LCP/CLS/INP و `EXPLAIN ANALYZE` تولیدی اجرا نشد. این سند ادعای نبود باگ یا امنیت کامل سیستم مستقر را ندارد.

## استقرار — ۲۰۲۶-۱۲-۰۷

- release: `/opt/oostaAI/releases/20261207-storefront-audit` از commit `8dccba4` (git archive)؛ `current` به آن اشاره می‌کند.
- پشتیبان پیش از migration: `/opt/oostaAI/shared/backups/pre-20261207-storefront-audit.dump` (۴٫۲ مگابایت، `pg_restore -l` موفق، مجوز 600).
- ایمیج‌ها: `oosta-api:20261207-storefront-audit` و `oosta-web:20261207-storefront-audit`؛ فقط `api` و `web` با `--no-deps` بازسازی شدند. migration `20261207000100_hot_path_indexes` هنگام شروع API اعمال شد.
- بررسی پس از استقرار: `/` ← 308 به `/fa`؛ `/fa`، `/en`، `/fa/products`، sitemap، robots، `/api/health` و `/api/products` ← 200؛ هدرهای CSP (nonce، `connect-src` فقط self و GA) و `Permissions-Policy` روی HTML؛ callback دیجی‌پی 303 با `private, no-store`؛ در مرورگر صفحهٔ محصولات و صفحهٔ ChatGPT بدون خطای کنسول و نقض CSP بارگذاری شد و GA اجرا شد. شمار restart کانتینرها صفر.
- بازگشت: ایمیج‌های قبلی (`oosta-api:20261206-order-delivery-email`، `oosta-web:20261206-oosta-login-warranty`) هنوز روی سرور هستند؛ migration فقط ایندکس اضافه می‌کند و با نسخهٔ قبلی سازگار است.
- آزمون خرید واقعی، پرداخت درگاه یا ارسال تلگرام در این استقرار انجام نشد.
