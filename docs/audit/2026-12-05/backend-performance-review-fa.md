# بازبینی چندلایهٔ بک‌اند، کارایی و ارتباط فرانت ↔ API (۱۵ آذر ۱۴۰۵ / 2026-12-05)

دامنه: `apps/api` (Express 5 + Prisma 6 + Postgres 16)، مسیر SSR در `apps/web` (Next 16)، کانفیگ استقرار (`docker-compose.*.yml`، `deploy/nginx`) و رفتار سایت زندهٔ `https://oostaai.store`.
روش: خواندن کد در شاخهٔ `codex/oosta-redesign-security-checkpoint` (HEAD `ff1fbc6`)، اندازه‌گیری زمان و هدرهای سایت زنده با درخواست‌های GET عمومی، و شمارش درخواست‌های شبکه در مرورگر.
هیچ حساب، سفارش یا پرداختی ساخته نشد. به پایگاه‌دادهٔ سرور و کانفیگ واقعی Nginx/Arvan دسترسی نبود. پس هر جا نوشته شده «از کد»، یافته با استدلال روی کد است و نه مشاهدهٔ زنده.

> این گزارش ادعای «بدون باگ» یا «امن بودن کل سیستم» ندارد. فقط یافته‌های همین بازبینی است.

---

## ۱. اندازه‌گیری زنده (از ویندوز محلی، از طریق Arvan)

| مسیر | TTFB (دو بار) | حجم فشرده | نکته |
|---|---|---|---|
| `/fa` (خانه) | **۲٫۱۶s / ۱٫۱۴s** | ۱۹KB (HTML خام ۹۰KB) | `Server-Timing: total;dur=752`، `X-Cache: BYPASS` |
| `/fa/products` | ۰٫۴۸s / ۰٫۴۹s | ۱۷KB | |
| `/fa/products/chatgpt` | ۰٫۶۰s / ۰٫۷۰s | ۲۷KB (HTML خام **۱۴۸KB**) | |
| `/api/products/chatgpt` | **۱٫۱۳s / ۰٫۶۸s** | ۴٫۵KB (JSON خام **۵۳KB**) | ۳۰ پلن = ۳۴KB |
| `/api/products/bestselling` | ۰٫۵۳s / ۰٫۷۸s | ۱٫۱KB | همهٔ محصولات را هر بار بار می‌کند |
| `/api/categories`، `/api/site-settings`، `/api/payments/config` | ۰٫۲۹–۰٫۳۸s | < ۶۰۰B | ≈ رفت‌وبرگشت پایهٔ شبکه |
| تصویر محصول `/api/products/:id/image?v=…` | ۰٫۳۵s | ۲۰KB | **سه بار پشت‌سرهم `X-Cache: BYPASS`** |
| `/_next/static/*.css` | — | — | `immutable` و `gzip` درست |

رفت‌وبرگشت پایه حدود ۰٫۳s است. پس `/api/products/chatgpt` حدود ۰٫۴ تا ۰٫۸ ثانیه زمان پردازش سرور دارد و صفحهٔ خانه تا حدود ۱٫۸ ثانیه.

صفحهٔ `/fa/products` در مرورگر **۱۴ درخواست `/api/`** فرستاد: ۱۲ تصویر محصول، `auth/session` و `track`.

---

## ۲. یافته‌ها

### 🔴 بحرانی

**C1. یک بار شکست دریافت نرخ ارز می‌تواند تا چند ساعت همهٔ قیمت‌های تأمین‌کننده را از کار بیندازد (از کد)**
- [navasan.ts:5-6](../../../apps/api/src/modules/suppliers/navasan.ts): `FX_INTERVAL_MS = 8h` و `FX_MAX_AGE_MS = 10h`.
- [navasan.ts:42](../../../apps/api/src/modules/suppliers/navasan.ts): `mayAttempt` تا ۸ ساعت بعد از **هر تلاش**، چه موفق چه ناموفق، تلاش دیگری را اجازه نمی‌دهد.
- عمر نرخ از `updatedAt` نوسان حساب می‌شود، نه از زمان دریافت. نوسان در تعطیلات بازار یا جمعه ممکن است نرخ چندساعته برگرداند.
- سناریو: تلاش ساعت ۸ با timeout یا خطای ۵xx شکست می‌خورد. نرخ قبلی ساعت ۱۰ منقضی می‌شود. تلاش بعدی ساعت ۱۶ است. در این حدود ۶ ساعت، `quotePricing` خطای `PRICING_UNAVAILABLE` می‌دهد.
- اثر این خطا:
  - همهٔ `indicativePrice`ها `null` می‌شوند.
  - استعلام، افزودن به سبد و خرید همهٔ پلن‌های تأمین‌کننده (اکثر کاتالوگ) متوقف می‌شود.
  - صفحهٔ محصول قیمت نشان نمی‌دهد.
  - هیچ هشداری به مدیر نمی‌رسد؛ فقط `console.error("[fx] refresh unavailable")`.
- **رفع:**
  - بازهٔ تلاش را از زمان آخرین **موفقیت** بشمارید.
  - بعد از شکست، تلاش مجدد با backoff کوتاه انجام دهید (مثلاً ۵، ۱۵ و ۶۰ دقیقه، داخل بودجهٔ ماهانهٔ ۱۰۰ تایی).
  - یکی از این دو را انتخاب کنید:
    - `FX_MAX_AGE` را از `fetchedAt` حساب کنید.
    - آخرین نرخ معتبر را با حاشیهٔ ایمنی (مثلاً +۲٪) تا ۲۴ ساعت مصرف کنید.
  - اگر سن نرخ از ۶ ساعت گذشت، هشدار تلگرامی بفرستید.
  - رگرسیون: «شکست در ساعت ۸ → حداکثر X دقیقه بعد تلاش مجدد».

**C2. محدودیت سراسری ۱۲۰ درخواست در دقیقه به‌ازای هر IP، تصاویر را هم می‌شمارد. محدودیت ورود و ثبت‌نام هم ۱۰ درخواست در ۱۵ دقیقه است.**
- [rateLimit.ts:22](../../../apps/api/src/middleware/rateLimit.ts) روی همهٔ مسیرهای API اعمال می‌شود، از جمله `/products/:id/image`.
- یک بار باز شدن فهرست محصولات حدود ۱۴ درخواست است (اندازه‌گیری شده). صفحهٔ محصول هم هر حدود ۵۵ ثانیه یک‌بار دوباره درخواست می‌دهد (C2 → I2). پس هر IP حدود ۸ صفحه در دقیقه جا دارد.
- اپراتورهای موبایل ایران (همراه اول، ایرانسل) از CGNAT استفاده می‌کنند و هزاران کاربر پشت یک IP هستند. نتیجه:
  - خطای 429 روی تصاویر و API برای کاربرانی که هیچ کار غیرعادی نکرده‌اند.
  - تصویر شکسته یا قیمت خالی.
- [rateLimit.ts:34](../../../apps/api/src/middleware/rateLimit.ts): یک شمارندهٔ **مشترک** `authRateLimiter` برای `signup`، `login`، `revoke-others` و غیره وجود دارد. سقف آن ۱۰ درخواست در ۱۵ دقیقه به‌ازای IP است و درخواست‌های **موفق** هم شمرده می‌شوند. روی یک IP مشترک، از نفر یازدهم به بعد نمی‌تواند ثبت‌نام یا ورود کند. این مستقیماً قیف خرید را قطع می‌کند.
- **رفع:**
  - تصاویر و `/auth/session` را از limiter سراسری کنار بگذارید (`skip`)، یا تصاویر را اصلاً از مسیر API خارج کنید (C3).
  - limiter سراسری را به‌ازای کاربر لاگین‌شده بشمارید (کلید `userId`، و برای مهمان IP) و سقف را به حدود ۳۰۰ برسانید.
  - limiter ورود را به‌ازای `IP+ایمیل/تلفن` بشمارید و `skipSuccessfulRequests: true` بگذارید.
  - limiter ثبت‌نام را جدا کنید.
  - رگرسیون: «۱۵ ورود موفق از یک IP با ایمیل‌های مختلف → 429 نمی‌گیرد»، «۶ رمز اشتباه برای یک ایمیل → 429».

**C3. تصاویر محصول از Postgres خوانده می‌شوند و CDN آن‌ها را کش نمی‌کند**
- [catalog.controller.ts:31](../../../apps/api/src/modules/catalog/catalog.controller.ts) هدر `public, max-age=3600` می‌فرستد، ولی Arvan روی هر سه درخواست پشت‌سرهم `X-Cache: BYPASS` برگرداند. احتمالاً قانون CDN مسیر `/api/*` یا URLهای query‌دار را bypass می‌کند.
- اثر: هر تصویر یک `SELECT imageData` از bytea است. فرایند API فقط ۲۵۶MB حافظه دارد و Postgres ۲۵۶MB و نیم هستهٔ CPU ([docker-compose.vps.yml](../../../docker-compose.vps.yml)). هر تصویر از سهم rate-limit (C2) هم کم می‌کند.
- چون URL شامل `?v=updatedAt` است، می‌شود آن را `immutable` کرد.
- **رفع:**
  - کوتاه‌مدت: قانون cache در Arvan برای `^/api/(products/[^/]+/image|product-images/[^/]+)$`، با احترام به query string، و `Cache-Control: public, max-age=31536000, immutable`.
  - میان‌مدت: هنگام آپلود، تصاویر را در دیسک یا Object Storage (Arvan S3) بنویسید و Nginx آن‌ها را مستقیم سرو کند. در DB فقط کلید نگه دارید. نسخه‌های ۱۶۰، ۳۲۰ و ۶۴۰ پیکسلی هم با `sharp` بسازید.

### 🟠 مهم

**I1. صفحهٔ خانه بدون کش و با چند محاسبهٔ سنگین رندر می‌شود. TTFB بین ۱٫۱ و ۲٫۲ ثانیه است.**
- [home-sections.tsx:41-43](../../../apps/web/components/home-sections.tsx) با `revalidate=0` این‌ها را می‌گیرد:
  - فهرست `recommended`، که `purchasableRankSets` را محاسبه می‌کند.
  - **سه** درخواست کامل `/products/{chatgpt,gemini,claude}`.
- هر جزئیات محصول در [catalog.service.ts:829](../../../apps/api/src/modules/catalog/catalog.service.ts) این‌ها را بار می‌کند:
  - **همهٔ** محصولات هم‌دسته با پلن‌ها
  - ۲۴ محصول دستهٔ دیگر
  - `sourceStates`
  - موجودی
  - امتیاز
  - نظرها
- یعنی یک بازدید صفحهٔ خانه حدود ۴۰ کوئری و چهار بار ارزیابی کاتالوگ تأمین‌کننده است. خروجی مقایسه فقط به پلن‌ها نیاز دارد، نه related و review.
- **رفع:**
  - یک endpoint سبک `/products/compare?slugs=…` بسازید که فقط پلن‌ها و قیمت را بدهد.
  - داخل API برای `listProducts` و جزئیات محصول یک کش ۱۰ تا ۱۵ ثانیه‌ای بگذارید، با کلید query و invalidation در تغییرات ادمین. قیمت تخمینی خودش ۶۰ ثانیه اعتبار دارد.
  - در SSR صفحهٔ خانه از `revalidate: 15` استفاده کنید. کد صفحه از قبل قیمت‌های منقضی را در زمان رندر فیلتر می‌کند.

**I2. صفحهٔ محصول هر حدود ۵۵ ثانیه کل جزئیات سنگین را دوباره می‌گیرد. Gemini هر ۳۰ ثانیه کل SSR را تکرار می‌کند.**
- انقضای `indicativePrice` حداکثر ۶۰ ثانیه است ([suppliers.service.ts:521](../../../apps/api/src/modules/suppliers/suppliers.service.ts)). در لحظهٔ اندازه‌گیری ۳۵ ثانیه مانده بود.
- [product-detail-view.tsx:203-235](../../../apps/web/components/product-detail-view.tsx) پنج ثانیه قبل از انقضا `/products/:slug` را کامل می‌گیرد: ۵۳KB، related، review و غیره. این کار تا وقتی تب باز و قابل‌دیدن است تکرار می‌شود.
- [product-detail-view.tsx:161](../../../apps/web/components/product-detail-view.tsx) برای Gemini هر ۳۰ ثانیه `router.refresh()` می‌زند، یعنی SSR کامل به‌همراه فراخوانی‌های API.
- **رفع:**
  - endpoint سبک `/products/:slug/prices` بسازید که فقط `planId`، `availability`، `indicativePrice` و `checkoutEligible` را برگرداند.
  - پلن‌های OUT_OF_STOCK را از payload پیش‌فرض صفحه حذف کنید یا فشرده کنید. ChatGPT ۱۶ پلن ناموجود از ۳۰ پلن دارد.

**I3. جزئیات سفارش بلاب تصویر محصول و **همهٔ رسیدها** را از DB می‌خواند و صفحهٔ پرداخت کارت‌به‌کارت هر ۱۵ ثانیه آن را تکرار می‌کند.**
- [orders.service.ts:773-779](../../../apps/api/src/modules/orders/orders.service.ts): `items.product: true` ستون `Product.imageData` را بار می‌کند. `receipts: { orderBy }` هم ستون `Receipt.imageData` را بار می‌کند که تا ۵MB است.
- [card-checkout.tsx:122](../../../apps/web/components/card-checkout.tsx) در وضعیت `PENDING_REVIEW` و `PAID_PENDING_FULFILLMENT` هر ۱۵ ثانیه polling می‌کند.
- با دو رسید چندمگابایتی، هر poll چند مگابایت از DB به حافظهٔ ۲۵۶MB فرایند API می‌آورد. ریسک OOM و کندی وجود دارد.
- همین الگو در [orders.service.ts:248](../../../apps/api/src/modules/orders/orders.service.ts)، [blu-invoice.ts:224](../../../apps/api/src/modules/orders/blu-invoice.ts)، [live-adapters.ts:125](../../../apps/api/src/modules/suppliers/live-adapters.ts) و [admin.service.ts:438](../../../apps/api/src/modules/admin/admin.service.ts) هم هست.
- **رفع:**
  - `omit: { imageData: true }` یا `select` صریح بگذارید.
  - برای رسیدها فقط متادیتا (`id`، `status`، `mimeType`، `createdAt`) بخوانید.
  - یک قرارداد تست بنویسید که `product: true` و `receipts: true` را در `apps/api/src` ممنوع کند.

**I4. جاروب سراسری انقضای سبد داخل مسیر درخواست کاربر اجرا می‌شود**
- [cart.routes.ts:131](../../../apps/api/src/modules/orders/cart.routes.ts) در `GET /cart` و [cart.routes.ts:174](../../../apps/api/src/modules/orders/cart.routes.ts) در `POST /cart/items` تابع `releaseExpiredCart()` را صدا می‌زنند.
- این تابع یک تراکنش نوشتنی سراسری است: `FOR UPDATE SKIP LOCKED` روی `cart_lines`، و اسکن JSONB روی `orders` با چند `EXISTS`. همین کار هر ۶۰ ثانیه در [index.ts:30](../../../apps/api/src/index.ts) هم اجرا می‌شود.
- با رشد جدول سفارش‌ها، زمان مشاهدهٔ سبد کاربر به حجم کل سفارش‌های سایت وابسته می‌شود.
- **رفع:**
  - از مسیر درخواست حذف کنید. کوئری‌ها از قبل `expiresAt > now` را فیلتر می‌کنند.
  - یا فقط همان کاربر را آزاد کنید.
  - ایندکس جزئی روی `orders(paymentStatus, paymentProvider) WHERE paidAt IS NULL` اضافه کنید.

**I5. `GET /cart` برای هر قلم تأمین‌کننده یک `quote()` کامل اجرا می‌کند، و ممکن است تأمین‌کننده را زنده صدا بزند.**
- [cart.routes.ts:98](../../../apps/api/src/modules/orders/cart.routes.ts): هر قلم حدود ۴ کوئری می‌زند (پلن، `getPricing`، وضعیت FX، `catalogs`).
- اگر پیشنهادی نباشد، [suppliers.service.ts:644](../../../apps/api/src/modules/suppliers/suppliers.service.ts) **`syncCatalog` را صدا می‌زند**. این یک درخواست HTTP به تأمین‌کننده داخل یک GET کاربر است.
- سبد هر ۶۰ ثانیه polling می‌شود ([shopping-cart.tsx:215](../../../apps/web/components/shopping-cart.tsx)). پس قلم ناموجود در سبد یعنی تأخیر چندثانیه‌ای و فشار روی API تأمین‌کننده.
- **رفع:**
  - در مسیرهای خواندنی `quote` را بدون sync اجرا کنید (پرچم `allowSync=false`). جاروب ۳۰ ثانیه‌ای همین الان تازگی را تأمین می‌کند.
  - `getPricing` و `quotePricing` را یک بار برای کل سبد حساب کنید.

**I6. همهٔ کارهای پس‌زمینه، ربات تلگرام، عامل AI و `pg_dump` در یک فرایند ۲۵۶MB با ۰٫۷۵ CPU اجرا می‌شوند**
- این کارها در [index.ts](../../../apps/api/src/index.ts) و [bot.ts](../../../apps/api/src/bot.ts) اجرا می‌شوند:
  - sync تأمین‌کننده‌ها هر ۳۰ ثانیه برای هر تأمین‌کننده
  - FX هر ۶۰ ثانیه
  - sweep خرید تأمین‌کننده هر ۱۵ ثانیه
  - ایمیل هر ۱۵ ثانیه
  - هشدار موجودی هر ۱۵ ثانیه
  - انقضا و بازیابی پرداخت هر ۶۰ ثانیه
  - ربات تلگرام، عامل OpenRouter یا Gemini، `sharp` و بکاپ
- همهٔ این‌ها CPU را با درخواست‌های HTTP تقسیم می‌کنند. یک تولید تصویر AI یا بکاپ می‌تواند latency فروشگاه را بالا ببرد یا باعث OOM-kill شود.
- `api` و `web` هیچ `healthcheck` داکری ندارند و فقط با `restart: unless-stopped` برمی‌گردند.
- کش‌ها و قفل‌های درون‌حافظه‌ای (`purchasableCache`، `catalogsCache`، `sweeping`) و rate-limit درون‌حافظه‌ای جلوی اجرای بیش از یک نمونهٔ API را می‌گیرند.
- **رفع:**
  - یک سرویس `worker` جدا با همان image بسازید (`ROLE=worker`): jobها، ربات و بکاپ. سرویس `api` فقط HTTP بماند.
  - برای هر دو `healthcheck` بگذارید.
  - Postgres را به حداقل ۵۱۲MB برسانید و `shared_buffers` و `work_mem` را تنظیم کنید.
  - در آینده: Redis برای rate-limit و کش مشترک.

**I7. مشاهده‌پذیری: خطاها بلعیده می‌شوند و هیچ متریک یا هشداری وجود ندارد**
- نمونه‌ها: `catch {}` با پیام عمومی در [checkout.ts:1284](../../../apps/api/src/modules/suppliers/checkout.ts) (`sweep pending`)، [stock-alerts.ts:214](../../../apps/api/src/modules/auth/stock-alerts.ts) و [suppliers.service.ts:694](../../../apps/api/src/modules/suppliers/suppliers.service.ts). علت خطا ثبت نمی‌شود.
- شناسهٔ درخواست (request-id)، لاگ ساخت‌یافته یا هیستوگرام latency وجود ندارد.
- `/health/db` فقط `SELECT 1` است. چیزهایی که واقعاً فروش را متوقف می‌کنند را نمی‌بیند:
  - سن snapshot تأمین‌کننده
  - سن نرخ ارز (C1)
  - صف ایمیل
  - sweepهای پیاپی ناموفق
- **رفع:**
  - کلاس و `code` خطا را بدون جزئیات حساس لاگ کنید.
  - `X-Request-Id` در Nginx و API.
  - `/health/ready` با سن snapshot هر تأمین‌کننده و سن FX.
  - هشدار تلگرامی برای «sync ناموفق > ۵ دقیقه» و «نرخ ارز > ۶ ساعت».

**I8. اطلاع‌رسانی «خبرم کن» عملاً به مشتری نمی‌رسد**
- [stock-alerts.ts](../../../apps/api/src/modules/auth/stock-alerts.ts) فقط اعلان داخل حساب می‌سازد. ایمیل فقط وقتی فرستاده می‌شود که `email === verifiedRecoveryEmail` و `MAIL_ENABLED` روشن باشد.
- مشتری‌ای که به سایت برنگردد هیچ‌وقت خبردار نمی‌شود. این برای ChatGPT Plus ناموجود (T1 در گزارش CRO) فروش ازدست‌رفته است.
- **پیشنهاد افزودن:** اطلاع از طریق ربات تلگرام (کاربر در صفحهٔ ثبت هشدار ربات را `/start` کند و `chat_id` ذخیره شود) یا پیامک. صف `email_outbox` موجود را عمومی کنید تا کانال‌های دیگر را هم بپذیرد.

**I9. ایندکس‌های جاافتاده (اثرشان با رشد داده بیشتر می‌شود)**
- `order_items(productId)`: در `paidSales` برای پرفروش‌ها و مرتب‌سازی `bestselling`، و در بررسی خرید قبل از ثبت نظر ([catalog.service.ts](../../../apps/api/src/modules/catalog/catalog.service.ts)) استفاده می‌شود. فقط `orderId` ایندکس دارد.
- `orders(userId, createdAt)` برای فهرست سفارش‌های کاربر، و ایندکس جزئی برای sweepهای `paidAt IS NULL`.
- `supplier_fulfillments(state, updatedAt)` برای sweep هر ۱۵ ثانیه.
- **رفع:** یک migration با سه ایندکس. با `npm run test:isolated` آزموده شود.

**I10. کانفیگ Nginx داخل مخزن با سرور زنده یکی نیست، و نسخهٔ Nginx افشا می‌شود**
- [oosta-product-indexing.conf](../../../deploy/nginx/oosta-product-indexing.conf) و [oosta-content-indexing.conf](../../../deploy/nginx/oosta-content-indexing.conf) هدرهای `Cache-Control: private, no-store` و `X-Oosta-Mode` را می‌گذارند. ولی سایت زنده برای `/fa` و صفحهٔ محصول `public, max-age=0, must-revalidate` برمی‌گرداند و `X-Oosta-Mode` ندارد.
- پس منبع حقیقت کانفیگ روی سرور است و در مخزن نیست. خطر این است که استقرار بعدی رفتار را برگرداند.
- صفحهٔ خطای 405 نسخهٔ `nginx/1.24.0 (Ubuntu)` را نشان می‌دهد.
- **رفع:**
  - کانفیگ واقعی را در `deploy/nginx` همگام کنید و قرارداد تست را با آن تطبیق دهید.
  - `server_tokens off;` اضافه کنید.

### 🟢 پیشنهادی و پتانسیل ارتقا

- **S1.** snapshot هر تأمین‌کننده هر ۳۰ ثانیه به‌صورت JSON کامل در `site_settings` بازنویسی می‌شود ([suppliers.service.ts](../../../apps/api/src/modules/suppliers/suppliers.service.ts)). دلیلش این است که `fetchedAt` همیشه تغییر می‌کند. نتیجه WAL، bloat و حجم بکاپ اضافی است. `fetchedAt` را جدا ذخیره کنید و JSON پیشنهادها را فقط با تغییر hash بنویسید، یا جدول `supplier_offers` بسازید.
- **S2.** منطق کسب‌وکار در کد سخت‌نویسی شده است:
  - `slug === "chatgpt"` در [catalog.service.ts:696](../../../apps/api/src/modules/catalog/catalog.service.ts)
  - فهرست `familiarProducts`
  - نام‌های مستعار جست‌وجو در [catalog.search.ts](../../../apps/api/src/modules/catalog/catalog.search.ts)
  - `COMPARE_SLUGS`

  این‌ها را به جدول یا تنظیمات ادمین منتقل کنید تا تغییر محتوا نیاز به استقرار نداشته باشد.
- **S3.** جست‌وجو:
  - ارقام فارسی و عربی نرمال نمی‌شوند. «۳۶۵» با نام «Microsoft 365» جور نمی‌شود.
  - «أ/إ/ة/ۀ» یکسان‌سازی نمی‌شوند.
  - تحمل غلط تایپی وجود ندارد. `pg_trgm` قبلاً کنار گذاشته شده بود.

  اولین قدم ارزان: `translate` ارقام در `normalize`.
- **S4.** انواع داده دو بار نوشته شده‌اند: `apps/web/lib/types.ts` با ۳۸۲ خط در برابر DTOهای API. قراردادهای فعلی بیشتر رشته‌ای (grep) هستند. یک پکیج `packages/contracts` با schemaهای zod مشترک، یا تولید OpenAPI، drift را از بین می‌برد.
- **S5.** شمارنده‌های قیف (`storefront_step_counts`):
  - عمومی هستند.
  - بدون dedupe جلسه شمرده می‌شوند. هر refresh یک «مشاهدهٔ محصول» جدید است.
  - قابل جعل‌اند.

  نرخ تبدیل از روی آن‌ها قابل‌اتکا نیست. پیشنهاد: dedupe روزانه با `visitorHash`، و ارسال `begin_checkout` و `purchase` به GA از سمت سرور (Measurement Protocol) بعد از تأیید پرداخت.
- **S6.** اعتبارنامه‌های تحویلی شامل `accountPassword`، `licenseKey` و `giftCardCode` در `inventory_items` به‌صورت متن خام نگه داشته می‌شوند. بکاپ‌ها با age رمز می‌شوند، ولی نشت DB یا دسترسی Prisma Studio همه را افشا می‌کند. رمزنگاری سطح برنامه (AES-GCM با کلید خارج از DB) پیشنهاد می‌شود.
- **S7.** این جدول‌ها پاک‌سازی دوره‌ای ندارند:
  - `user_sessions`
  - `password_resets`
  - `supplier_checkout_quotes` منقضی
  - `user_notifications` قدیمی

  فقط `visits` قانون نگهداری ۹۰ روزه دارد.
- **S8.** آستانهٔ اندازهٔ بکاپ: حد آپلود Bot API تلگرام ۵۰MB است. با رشد بلاب‌ها (تصاویر و رسیدهای «هرگز پاک‌نشدنی») بکاپ خودکار در آینده شکست می‌خورد. بلاب‌ها را از DB خارج کنید (C3) و برای اندازهٔ بکاپ هشدار بگذارید.
- **S9.** payload صفحهٔ محصول: HTML خام ChatGPT ۱۴۸KB است، چون همهٔ ۳۰ پلن با `variant` کامل در RSC تکرار می‌شوند. پلن‌های ناموجود را خلاصه کنید یا lazy بار کنید.
- **S10.** `getBestselling` و `listCategories` در هر درخواست کل محصولات را بار یا گروه‌بندی می‌کنند و `no-store` هستند. یک کش ۶۰ ثانیه‌ای سمت API و `s-maxage` برای مسیرهای کاملاً عمومی (`categories`، `site-settings`، `payments/config`) بار را برمی‌دارد. Nginx الان روی همهٔ `/api` هدر `private, no-store` می‌گذارد.

---

## ۳. نقاط قوت (برای حفظ)
- ثبت قیمت، رزرو و خرید تأمین‌کننده تراکنشی است: `FOR UPDATE`، advisory lock، بررسی مجدد fingerprint و قیمت قبل از سفارش، و ایدمپوتنسی.
- `imageData` در فهرست‌ها و جزئیات کاتالوگ با `omit` کنار گذاشته شده است. مشکل I3 فقط در مسیرهای سفارش و ادمین است.
- کش کوتاه و in-flight dedupe برای snapshot تأمین‌کننده و `purchasableRankSets` وجود دارد.
- SSR از طریق شبکهٔ داخلی Docker و با `X-Internal-Render` از rate-limit معاف است، و یک بار هم روی 429 retry می‌کند.
- برای Arvan از `real_ip` با allow-list استفاده می‌شود. `trust proxy` فقط زیرشبکهٔ داکر را قبول می‌کند.
- احراز هویت در هر درخواست از وضعیت DB استفاده می‌کند (`sessionVersion` و ابطال نشست).
- بکاپ به‌صورت جریانی و رمزشده با age انجام می‌شود.

---

## ۴. نقشهٔ اجرای پیشنهادی

| فاز | موارد | تلاش تقریبی | اثر |
|---|---|---|---|
| ۱ – سریع و پرسود | C3 (قانون cache در Arvan، `immutable`)، C2 (skip تصاویر، limiter ورود به‌ازای ایمیل، `skipSuccessfulRequests`)، I3 (`omit` بلاب‌ها)، I4 (حذف sweep از مسیر)، `server_tokens off` | ۱ روز | رفع 429 کاربران واقعی، کاهش شدید بار DB |
| ۲ – پایداری قیمت | C1 (backoff، عمر از `fetchedAt`، هشدار)، I7 (`/health/ready` و هشدار تلگرامی)، I5 (`quote` بدون sync در GET) | ۱–۲ روز | جلوگیری از توقف چندساعتهٔ فروش |
| ۳ – سرعت صفحه | I1 و I2 (endpointهای compare و prices، کش ۱۰ تا ۱۵ ثانیه‌ای API، `revalidate` خانه)، S9، S10 | ۲–۳ روز | TTFB خانه زیر ۵۰۰ms، بار polling حدود یک‌دهم |
| ۴ – معماری | I6 (worker جدا، healthcheck، منابع Postgres)، I9 (ایندکس‌ها)، C3 میان‌مدت (Object Storage)، S1 | ۳–۵ روز | امکان مقیاس، جداسازی خطا |
| ۵ – رشد | I8 (اطلاع تلگرامی یا پیامکی)، S5 (قیف قابل‌اتکا و GA سمت سرور)، S3، S4، S6، S7 | تدریجی | تبدیل بیشتر، داده‌های قابل‌اعتماد |

هر فاز طبق `AGENTS.md` باید با رگرسیون (شامل مسیرهای ردشده و شکست) و اجرای `npm run verify`، ESLint و build انجام شود.

---

## ۵. محدودیت‌های این بازبینی
- بار هم‌زمان چندکاربره اجرا نشد. اعداد TTFB از یک کلاینت و از طریق CDN هستند.
- `EXPLAIN ANALYZE` روی DB سرور اجرا نشد. یافته‌های ایندکس از روی schema و کوئری‌هاست.
- C1، I5 و I6 از کد استنتاج شده‌اند و رخدادشان در لاگ سرور دیده نشد.
- کانفیگ واقعی Nginx و Arvan در دسترس نبود. I10 و C3 از هدرهای پاسخ استنتاج شده‌اند.
- مسیرهای احرازشده (سبد، سفارش، پرداخت) فقط از روی کد بررسی شدند.

## ۶. آزمون‌های اجراشده
- `npm run verify` روی HEAD `ff1fbc6`: exit 0. شامل typecheck، dependency، همهٔ contractها، security و `test:isolated` روی DB یک‌بارمصرف (۱۰۱ مورد PASS و `fail 0` در تست‌های node).
- `npm run lint` (ریشه و `@oosta/web`): exit 0.
- build اجرا نشد، چون این بازبینی کدی را تغییر نداد.
- `npm audit` این بار اجرا نشد. وابستگی‌ای تغییر نکرده است.
