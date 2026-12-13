# بازبینی مهندسی آمادگی تولید — ۱۲ دسامبر ۲۰۲۶

مبنا: شاخهٔ `codex/oosta-redesign-security-checkpoint` با تغییرات کامیت‌نشدهٔ فاکتور سفارشی، کیف پول همکار و پی‌استار. تمرکز این دور مسیرهای پولی (سبد و تسویه، درگاه‌ها، کیف پول، فاکتور ارزی)، احراز هویت و دسترسی، و گلوگاه‌های مقیاس بود. گزارش‌های قبلی (`2026-11-25/full-code-audit-fa.md`، `2026-12-05/backend-performance-review-fa.md`، `2026-12-08/payment-gateways-review-fa.md`) تکرار نشده‌اند؛ فقط جایی که وضعیت تغییر کرده اشاره شده است.

## خلاصهٔ وضعیت

| محور | نمره (از ۱۰) | توضیح کوتاه |
|---|---|---|
| یکپارچگی مالی و هم‌زمانی سفارش | ۸ | قفل ردیفی سفارش، `SKIP LOCKED` برای موجودی، رزرو در سبد، تحویل idempotent |
| درگاه پرداخت | ۷.۵ | تأیید سمت سرور با مبلغ ذخیره‌شده، provider ثابت روی سفارش، بدون Replay؛ نبود reconcile برای فاکتور و شارژ |
| کیف پول و فاکتور سفارشی (کد جدید) | ۶ → ۷ پس از اصلاح این دور | ماشین حالت شارژ اصلاح شد؛ لاگ حسابرسی و reconcile باقی است |
| احراز هویت و دسترسی | ۸.۵ | کوکی httpOnly، بررسی Origin برای نوشتن، `sessionVersion` و نشست قابل ابطال، نقش از DB |
| مقیاس‌پذیری افقی | ۵ | کش، rate limit و جاب‌ها درون‌پردازه‌ای؛ برای یک نمونه درست، برای چند نمونه نه |
| مشاهده‌پذیری و حسابرسی | ۵ | لاگ حسابرسی ساخت‌یافته وجود ندارد؛ ردپای ادمین در کیف پول و فاکتور ثبت نمی‌شود |

**جمع‌بندی:** هستهٔ فروش (سبد ← رزرو ← پرداخت ← تحویل) برای بار کمپین روی یک نمونهٔ API طراحی محتاطانه‌ای دارد و موجودی منفی یا تحویل دوباره در کد دیده نشد. ریسک اصلی در ماژول‌های تازهٔ کیف پول و فاکتور است که هنوز به بلوغ مسیر سفارش (reconcile، audit، ماشین حالت سخت‌گیر) نرسیده‌اند.

### نقاط قوت پیاده‌سازی (با شاهد)

- **موجودی بدون Race:** `claimAvailableStock` با `FOR UPDATE SKIP LOCKED` و بررسی تعداد دقیق ([blu-stock.ts:11](../../../apps/api/src/modules/orders/blu-stock.ts)). سبد واحد را هنگام ساخت سفارش رزرو می‌کند ([cart-checkout.ts:236](../../../apps/api/src/modules/orders/cart-checkout.ts)).
- **ترتیب قفل یکسان:** همهٔ گذارهای پرداخت ابتدا `lockOrder` و سپس موجودی را قفل می‌کنند ([orderLock.ts](../../../apps/api/src/lib/orderLock.ts))؛ ریسک بن‌بست پایین است.
- **قیمت کاملاً سمت سرور:** قیمت، تخفیف و جمع از DB بازمحاسبه و با `subtotal/total/revision` کلاینت مقایسه می‌شود؛ عدم تطابق `CART_CHANGED` است ([cart-state.ts:384](../../../apps/api/src/modules/orders/cart-state.ts)). تعداد در سبد ۱ و در API قدیمی `1..10` است؛ مقدار منفی ممکن نیست.
- **تخفیف بدون انباشت:** بهترینِ کد تخفیف یا تخفیف همکار اعمال می‌شود، با سقف درصد و سقف ریالی و حداقل مبلغ قابل پرداخت ([cart-state.ts:116](../../../apps/api/src/modules/orders/cart-state.ts)).
- **Verify دوطرفه:** زرین‌پال با `merchantId/sandbox/currency` ذخیره‌شده هنگام ساخت، پی‌استار با HMAC-SHA512 و مقایسهٔ `price` و `order_id`، دیجی‌پی با `providerId` و `amount`. provider از خود سفارش خوانده می‌شود، نه از تنظیم جاری ([provider.ts:296](../../../apps/api/src/modules/payments/provider.ts)).
- **ضد Replay:** `paymentAuthority` در هر جدول یکتاست و تحویل زیر قفل وضعیت `PAID` را بررسی می‌کند؛ تأیید دوباره no-op است.
- **پرداخت دیرهنگام:** پرداخت تأییدشده پس از انقضای سبد به `PAID_PENDING_FULFILLMENT` و هشدار ادمین می‌رود، نه گم شدن پول ([orders.service.ts:596](../../../apps/api/src/modules/orders/orders.service.ts)).
- **کیف پول:** خرید با `SELECT … FOR UPDATE` روی کاربر، بررسی موجودی، کسر و تحویل در یک تراکنش. شکست تحویل کل تراکنش را برمی‌گرداند.
- **AuthN/AuthZ:** نقش و ابطال نشست در هر درخواست از DB خوانده می‌شود؛ نوشتن با کوکی بدون Origin مجاز رد می‌شود ([sessionCookie.ts:62](../../../apps/api/src/lib/sessionCookie.ts))؛ JWT فقط `HS256`؛ سفارش و فاکتور همیشه با `userId` یا توکن ۱۲۸ بیتی و مقایسهٔ زمان‌ثابت فیلتر می‌شوند.
- **ورودی و آپلود:** Zod روی همهٔ مسیرها، بدون `$queryRawUnsafe`، تنها `dangerouslySetInnerHTML` برای JSON-LD با `safeJsonLd` است. آپلود با سقف ۵MB، فهرست MIME و بررسی magic bytes است.
- **کش خصوصی:** `Cache-Control: private, no-store` روی همهٔ مسیرهای حساب، سبد، فاکتور، کیف پول و callback درگاه.

## یافته‌ها بر اساس شدت

### بحرانی

در این دور یافتهٔ بحرانیِ قابل بهره‌برداری بدون دسترسی ادمین پیدا نشد. مورد زیر به دلیل اثر مستقیم بر موجودی پولی در بالاترین اولویت قرار گرفت و **اصلاح شد**.

#### C1. ماشین حالت شارژ کیف پول: اعتبار بدون پول — اصلاح شد

- `approveTopupReceipt` هر شارژ با وضعیت `PENDING` را هم می‌پذیرفت؛ یعنی شارژ آنلاینِ پرداخت‌نشده یا شارژ کارت‌به‌کارت **بدون رسید** با یک فراخوانی endpoint ادمین (کلیک اشتباه، کلید API نشت‌کرده یا اتوماسیون) کیف پول را شارژ می‌کرد.
- `uploadTopupReceipt` رسید را برای شارژ آنلاین در جریان هم می‌پذیرفت و `paymentProvider` را به `CARD_TO_CARD` بازنویسی می‌کرد. callback بعدی درگاه برای همان شارژ دیگر provider درست را نمی‌یافت (`INVALID_PAYMENT_PROVIDER`)، پس پرداخت واقعی مشتری تأیید و ثبت نمی‌شد.
- **اصلاح:** [reseller.service.ts](../../../apps/api/src/modules/reseller/reseller.service.ts) — رسید فقط برای شارژ `CARD_TO_CARD` پذیرفته می‌شود (`TOPUP_NOT_CARD`). تأیید ادمین فقط برای `PENDING_REVIEW` با provider کارت و رسید ذخیره‌شده انجام می‌شود (`TOPUP_NOT_REVIEWABLE`). شارژ قبلاً `PAID` همچنان idempotent برمی‌گردد.
- **رگرسیون:** مرحلهٔ `6b` در [reseller-captcha-regressions.ts](../../../apps/api/scripts/reseller-captcha-regressions.ts): تأیید شارژ آنلاین پرداخت‌نشده، تأیید شارژ کارت بدون رسید و آپلود رسید روی شارژ آنلاین رد می‌شوند و موجودی کیف پول تغییر نمی‌کند.

### مهم

#### I1. فاکتور سفارشی و شارژ کیف پول reconcile ندارند

جاب دقیقه‌ای `reconcileOnlineCartPayments` فقط جدول `orders` را پوشش می‌دهد ([index.ts:31](../../../apps/api/src/index.ts)). برای `custom_invoices` و `wallet_topups` اگر مشتری پس از پرداخت مرورگر را ببندد یا callback قطع شود، یا اگر verify در درگاه موفق شود و پردازه پیش از `markInvoicePaid/creditVerifiedTopup` بیفتد، هیچ فرایندی وضعیت را نهایی نمی‌کند. در زرین‌پال تأیید موفق مصرف شده و پول دریافت شده، ولی فاکتور `PENDING` می‌ماند.

**راهکار:** همان الگوی `cart-payment-recovery` را تعمیم دهید. یک «payable» مشترک (`kind: order | invoice | topup`) تعریف کنید و جاب، ردیف‌های `PENDING` با `paymentAuthority` و سن بیش از ۲ دقیقه را با `inquireOnlinePayment` بررسی و در صورت `PAID/VERIFIED` همان مسیر verify را اجرا کند:

```ts
// apps/api/src/modules/payments/payable-recovery.ts (طرح)
export async function reconcileOnlinePayables(now = new Date()) {
  const cutoff = new Date(now.getTime() - 2 * 60_000);
  const [invoices, topups] = await Promise.all([
    prisma.customInvoice.findMany({
      where: { status: "PENDING", paymentAuthority: { not: null }, updatedAt: { lte: cutoff },
               paymentProvider: { in: ["ZARINPAL", "PAYSTAR"] } },
      select: { paymentAuthority: true, paymentProvider: true, paymentMetadata: true },
      take: 25,
    }),
    prisma.walletTopup.findMany({
      where: { status: "PENDING", paymentAuthority: { not: null }, updatedAt: { lte: cutoff },
               paymentProvider: { in: ["ZARINPAL", "PAYSTAR"] } },
      select: { paymentAuthority: true, paymentProvider: true, paymentMetadata: true },
      take: 25,
    }),
  ]);
  for (const row of invoices) {
    const state = await inquireOnlinePayment(row.paymentProvider, row.paymentAuthority!, row.paymentMetadata);
    if (state === "PAID" || state === "VERIFIED") await verifyInvoicePayment(row.paymentAuthority!, "OK");
  }
  for (const row of topups) {
    const state = await inquireOnlinePayment(row.paymentProvider, row.paymentAuthority!, row.paymentMetadata);
    if (state === "PAID" || state === "VERIFIED") await verifyTopupPayment(row.paymentAuthority!, "OK");
  }
}
```

همچنین `markInvoicePaid` اگر پس از verify موفق، فاکتور را `EXPIRED/CANCELLED` ببیند، فعلاً بی‌صدا «failed» برمی‌گرداند. مثل `lateCartPayment` سفارش، باید وضعیت «پرداخت‌شده پس از انقضا» ثبت و به ادمین هشدار داده شود.

#### I2. لاگ حسابرسی ساخت‌یافته وجود ندارد

- تنظیم دستی موجودی کیف پول (`adminUpdateResellerUser`)، تأیید و رد شارژ، ساخت، تکمیل و لغو فاکتور، و تغییر پیکربندی همکار **شناسهٔ ادمین** را ثبت نمی‌کنند. `wallet_transactions` فقط مبلغ و یادداشت دارد.
- تنها ردپای موجود `orderAudit.<uuid>` در جدول `site_settings` است ([paid-pending-admin.ts:50](../../../apps/api/src/modules/orders/paid-pending-admin.ts)) که قابل جست‌وجو یا تغییرناپذیر نیست.

**راهکار:** جدول append-only با نقش DB که فقط `INSERT/SELECT` دارد:

```prisma
model AuditLog {
  id         String   @id @default(cuid())
  actorId    String?
  actorType  String   // ADMIN | API_KEY | SYSTEM | BOT
  action     String   // wallet.adjust, topup.approve, invoice.complete, plan.price ...
  entityType String
  entityId   String
  before     Json?
  after      Json?
  ip         String?
  createdAt  DateTime @default(now())
  @@index([entityType, entityId, createdAt])
  @@index([actorId, createdAt])
  @@map("audit_logs")
}
```

و در هر سرویس حساس، درج در **همان تراکنش** تغییر انجام شود (`await audit(tx, { actorId: req.user.id, action: "wallet.adjust", … })`). `adminId` باید از route به سرویس پاس داده شود. `wallet_transactions` هم ستون `actorId` بگیرد.

#### I3. API قدیمی `POST /orders` در پرداخت آنلاین موجودی رزرو نمی‌کند

مسیر سبد واحد را رزرو می‌کند، ولی [orders.service.ts:238](../../../apps/api/src/modules/orders/orders.service.ts) در روش آنلاین فقط شمارش «best-effort» دارد و موجودی را هنگام تحویل claim می‌کند. در کمپین با آخرین واحد، چند خریدار می‌توانند پرداخت کنند. فقط اولی تحویل می‌گیرد و بقیه `PAID_PENDING_FULFILLMENT` با بازپرداخت دستی می‌شوند. موجودی منفی نمی‌شود، ولی «پول بدون کالا» ایجاد می‌شود. ویترین فعلی از این endpoint استفاده نمی‌کند (فقط `GET /orders`). **راهکار:** endpoint را برای نقش `USER` غیرفعال کنید، یا همان رزرو `claimAvailableStock(..., "RESERVED")` را داخل تراکنش ساخت سفارش اضافه کنید.

#### I4. کدهای تخفیف ایستا و بدون محدودیت مصرف

`OOSTA_DISCOUNT_CODES` فهرستی `code:percent` در env است ([cart-state.ts:53](../../../apps/api/src/modules/orders/cart-state.ts)). سقف مصرف کل، سقف هر کاربر، تاریخ انقضا و ثبت مصرف وجود ندارد. کدی که در شبکه‌های اجتماعی پخش شود تا تغییر env و ری‌استارت نامحدود قابل استفاده است (سقف ۲۰٪ و ۵ میلیون ریال اثر را محدود می‌کند). **راهکار:** جدول `discount_codes` و `discount_redemptions` با `UNIQUE(codeId, userId)` و شمارندهٔ اتمی:

```sql
UPDATE discount_codes SET used = used + 1
WHERE id = $1 AND (max_uses IS NULL OR used < max_uses) AND now() < expires_at
RETURNING id;
```

این کار در همان تراکنش ساخت سفارش انجام شود. با `EXPIRED/REFUNDED` شدن سفارش، مصرف آزاد شود.

#### I5. توکن دسترسی فاکتور در URL

ریدایرکت callback و لینک فاکتور `?t=<accessToken>` دارد. `morgan("combined")` URL کامل را در لاگ دسترسی API ذخیره می‌کند و لاگ Nginx هم همین‌طور. صفحهٔ `/[locale]/invoice` برخلاف صفحات بازیابی رمز `Referrer-Policy: no-referrer` و `no-store` ندارد ([next.config.ts:48](../../../apps/web/next.config.ts)). لینک سایت مقصد `noreferrer` دارد، ولی منابع شخص ثالث صفحه هنوز Referer می‌گیرند. **راهکار:** صفحهٔ فاکتور را به بلاک `no-referrer + no-store` اضافه کنید، در لاگ morgan پارامتر `t` را ماسک کنید، و بلندمدت توکن را پس از اولین بازدید به کوکی کوتاه‌عمر مخصوص مسیر منتقل کنید.

### بهبود مهندسی

- **E1. مقیاس افقی:** کش کاتالوگ (`Map` درون‌پردازه + `invalidateCatalogCache` محلی)، `express-rate-limit` با MemoryStore و جاب‌های `setInterval` همه فرض «یک نمونه» دارند. برای اجرای دو نمونه یا بیشتر، rate limit و invalidation به Redis منتقل شوند و جاب‌ها با `pg_try_advisory_lock` یا یک worker جدا اجرا شوند. قفل‌های پولی مبتنی بر Postgres هستند و در چند نمونه هم درست می‌مانند.
- **E2. تصاویر رسید در Postgres (`Bytes`):** حجم بکاپ و حافظهٔ کوئری را بالا می‌برد. هنگام فهرست کردن، ستون باید همیشه `omit` شود؛ بلندمدت به object storage خصوصی با URL امضاشده منتقل شوند.
- **E3. پیام callback دیجی‌پی:** اگر سرویس فاکتور خطای غیر `NOT_FOUND` بدهد، کاربر به صفحهٔ «لغو» می‌رود، در حالی که نتیجه نامعلوم است. صفحهٔ «در حال بررسی» دقیق‌تر است.
- **E4. پی‌استار:** اگر `verify` موفق باشد ولی `price` با مبلغ ذخیره‌شده نخواند، سفارش شکست‌خورده ثبت می‌شود در حالی که تراکنش در درگاه تأیید شده است. این حالت هم باید `paymentReviewRequired` و هشدار ادمین بگیرد.
- **E5. لایه‌بندی:** سرویس‌ها مستقیم Prisma را صدا می‌زنند (بدون Repository). با توجه به اندازهٔ تیم قابل قبول است، ولی `orders.service.ts` (۹۶۱ خط) و `suppliers/checkout.ts` (بیش از ۱۱۰۰ خط) کاندید تفکیک‌اند: یک `PaymentSettlementService` مشترک برای order، invoice و topup، تکرار سه‌گانهٔ منطق callback را حذف می‌کند.
- **E6. حداقل `JWT_SECRET`:** در توسعه ۸ کاراکتر است؛ تولید ۳۲ کاراکتر را اجباری می‌کند و این کافی است.
- **E7. بازپرداخت کیف پول آماده نیست:** نوع `REFUND` در `WalletTransactionType` تعریف شده ولی هیچ کدی از آن استفاده نمی‌کند. امروز سفارش کیف پولی در همان تراکنش `PAID` می‌شود و رسید ندارد، پس به مسیرهای فعلی `REFUNDED` (`refundPendingOrder` و رد رسید) نمی‌رسد. پیش از افزودن هر مسیر بازپرداخت برای `paymentProvider = WALLET`، برگشت مبلغ زیر `lockUser` با `walletTransaction(type: "REFUND")` و قید یکتای `(orderId, type)` الزامی است.
- **E8. خطاها در فرانت:** `app/global-error.tsx` و `app/[locale]/error.tsx` موجودند؛ صفحه هنگام خطای سرور کرش کامل نمی‌کند.

## بررسی‌ها و نتایج

| بررسی | نتیجه |
|---|---|
| رگرسیون جدید `6b` پیش از اصلاح (`npm run test:isolated`) | **شکست، همان‌طور که انتظار می‌رفت**: تأیید شارژ آنلاینِ پرداخت‌نشده `200` داد و شارژ `PAID` شد (`200 !== 409`). همهٔ اسکریپت‌های قبلی سبز بودند. |
| `npm run verify` پس از اصلاح | exit 0. ۱۴۲ خط `PASS`، از جمله `custom invoices…` و `signup CAPTCHA, reseller tiers, wallet top-ups and wallet checkout`. پایگاه دادهٔ یک‌بارمصرف حذف شد. |
| `npx eslint` روی فایل‌های تغییرکرده | exit 0 |
| `npm run build -w @oosta/api` و `-w @oosta/web` | هر دو exit 0 |
| `npm audit --omit=dev` و `npm audit` | `found 0 vulnerabilities` (وابستگی تغییر نکرد) |

یادداشت محیط: اجرای اول `verify` در `supplier-contracts.cjs` با `DATABASE_URL: expected string` متوقف شد، چون این اسکریپت پیکربندی API را بار می‌کند و `.env` فقط از `apps/api` خوانده می‌شود. اجرای دوم با یک `DATABASE_URL` ساختگی و غیرقابل‌دسترس (`127.0.0.1:1`) انجام شد تا پایگاه دادهٔ کاری لمس نشود. آزمون‌های isolated پایگاه دادهٔ خود را می‌سازند.

فایل‌های تغییرکرده: `apps/api/src/modules/reseller/reseller.service.ts`، `apps/api/scripts/reseller-captcha-regressions.ts`، `apps/web/lib/api-error-message.ts` (پیام فارسی و انگلیسی برای `TOPUP_NOT_CARD` و `TOPUP_NOT_REVIEWABLE`). رابط ادمین فقط شارژهای `PENDING_REVIEW` را نشان می‌دهد و تغییری لازم نداشت.

## محدودیت‌ها

- بازبینی ایستا و آزمون‌های محلی روی پایگاه دادهٔ یک‌بارمصرف بود. درگاه واقعی، تلگرام، مدل پولی یا سرور زنده فراخوانی نشد.
- پیکربندی Nginx، نقش‌های DB و متغیرهای محیط تولید بررسی نشدند.
- آزمون بار (load test) اجرا نشد. ادعاهای هم‌زمانی بر پایهٔ خواندن کد قفل‌ها و آزمون‌های رگرسیون موجود است.
- این گزارش ادعای «بدون باگ» یا امن بودن کل سامانهٔ مستقر را ندارد.

## اصلاحات تکمیلی پس از گزارش (I1، I2، I5)

### I1. پیگیری خودکار پرداخت فاکتور و شارژ کیف پول + پرداخت دیرهنگام — اصلاح شد
- ماژول [payable-recovery.ts](../../../apps/api/src/modules/payments/payable-recovery.ts) تابع `reconcileOnlinePayables` را پیاده‌سازی می‌کند و در زمان‌بندی دقیقه‌ای [index.ts](../../../apps/api/src/index.ts) اجرا می‌شود.
- فاکتورهای `PENDING`/`EXPIRED` و شارژهای `PENDING` با `paymentProvider IN ('ZARINPAL', 'PAYSTAR')` و سن حداقل ۲ دقیقه پس از آخرین تغییر (`updatedAt`) با `inquireOnlinePayment` استعلام می‌شوند؛ وضعیت `PAID`/`VERIFIED` مسیر `verifyInvoicePayment` / `verifyTopupPayment` را به‌صورت idempotent اجرا می‌کند، وضعیت `FAILED`/`REVERSED` شارژ را `CANCELLED` و فاکتور را terminal (و در صورت عبور از انقضا `EXPIRED`) می‌کند و ابهام بیش از ۲۴ ساعت پرچم `paymentReviewRequired` و هشدار تلگرام ادمین می‌گیرد.
- در [invoices.service.ts](../../../apps/api/src/modules/invoices/invoices.service.ts) (`markInvoicePaid`، `verifyInvoicePayment`، `handleInvoiceDigipayCallback`)، اگر پرداخت درگاهی برای فاکتور `EXPIRED`/`CANCELLED` تأیید شود، وضعیت فاکتور تغییر نمی‌کند اما `paidAt`، `paymentRefId`، پرچم `latePaymentReviewRequired`، لاگ حسابرسی `invoice.late_payment` و هشدار ادمین ثبت می‌شوند.

### I2. لاگ حسابرسی ساخت‌یافته و انتساب ادمین — اصلاح شد
- مدل `AuditLog` (`audit_logs`) و ستون `WalletTransaction.actorId` به [schema.prisma](../../../apps/api/prisma/schema.prisma) و مایگریشن [migration.sql](../../../apps/api/prisma/migrations/20261212000100_audit_log_and_wallet_actor/migration.sql) اضافه شدند.
- ماژول [audit.ts](../../../apps/api/src/lib/audit.ts) با `auditActorFromReq` و `writeAuditLog` در همان تراکنش دیتابیس (`tx`) تغییرات مدیریتی فاکتورها (`invoice.create`, `invoice.complete`, `invoice.cancel`, `invoice.receipt.approve`, `invoice.receipt.reject`) و کیف پول/همکار (`reseller.config.update`, `wallet.adjust`, `reseller.user.update`, `topup.approve`, `topup.reject`) را همراه `actorId`، `actorType`، `before/after` و `ip` ثبت می‌کند.

### I5. ماسک‌کردن توکن فاکتور در لاگ و هدر امنیتی صفحهٔ فاکتور — اصلاح شد
- [redactLogUrl.ts](../../../apps/api/src/lib/redactLogUrl.ts) و تعریف `morgan.token("url", ...)` در [app.ts](../../../apps/api/src/app.ts) پارامترهای `?t=` و `?token=` را پیش از ثبت لاگ دسترسی به `[REDACTED]` تبدیل می‌کنند.
- در [next.config.ts](../../../apps/web/next.config.ts) مسیر `/:locale(en|fa)/invoice/:path*` هدرهای `Cache-Control: private, no-store` و `Referrer-Policy: no-referrer` دریافت می‌کند.

### باقی‌مانده‌ها و محدودیت‌های اصلاحات
- موارد **I3** (`POST /orders` قدیمی)، **I4** (کد تخفیف دیتابیسی)، **E1–E7** (از جمله لاگ Nginx سمت سرور، جاب در معماری چندنمونه‌ای و انتقال توکن فاکتور از URL به کوکی مسیرمحور پس از بازدید اول) و استقرار روی VPS در این مرحله انجام نشدند.
- اجرای `reconcileOnlinePayables` روی درگاه آزمایشی شبیه‌سازی‌شده (Zarinpal با `globalThis.fetch` ساختگی) در تست‌های ایزوله بررسی شد؛ اجرای مستقیم در برابر PayStar یا پایگاه‌دادهٔ زندهٔ تولیدی انجام نشد.

### I3 و I4 — وضعیت نهایی پیش از استقرار
- **I3 (مسیر قدیمی `POST /orders` آنلاین):** در [orders.controller.ts](../../../apps/api/src/modules/orders/orders.controller.ts#L16-L20) در محیط تولید (`env.isProduction`) هر روشی غیر از `card_to_card` با کد `410 USE_CART_CHECKOUT` مسدود است؛ بنابراین صرفاً مسیر تست/کارت‌به‌کارت باقی مانده است.
- **I4 (کدهای تخفیف دیتابیسی با سقف مصرف و انقضا) — اصلاح شد:**
  - مدل‌های `DiscountCode` و `DiscountRedemption` به [schema.prisma](../../../apps/api/prisma/schema.prisma#L855-L881) و مایگریشن [migration.sql](../../../apps/api/prisma/migrations/20261212000200_discount_codes/migration.sql) اضافه شدند.
  - ماژول [discount-codes.ts](../../../apps/api/src/modules/orders/discount-codes.ts) بررسی و ثبت اتمی با قفل ردیفی `FOR UPDATE`، سقف کل (`maxUses`)، سقف هر کاربر (`perUserLimit`)، تاریخ انقضا (`expiresAt`)، آزادسازی خودکار مصرف هنگام لغو/انقضا/بازپرداخت سفارش در [cart-state.ts](../../../apps/api/src/modules/orders/cart-state.ts) و [paid-pending-admin.ts](../../../apps/api/src/modules/orders/paid-pending-admin.ts) و CRUD مدیریتی با `AuditLog` را در `/admin/discount-codes` ارائه می‌دهد (همراه حفظ سازگاری عقب‌رو با `OOSTA_DISCOUNT_CODES`).

## بازبینی دوم (۱۴۰۵/۰۹/۲۱ — 2026-12-12)

دامنه: کد جدید از بازبینی اول (درگاه اقساطی اسنپ‌پی، پیگیری خودکار پرداخت فاکتور/کیف پول، کدهای تخفیف دیتابیسی، لاگ حسابرسی، ماسک توکن در لاگ) و وضعیت یافته‌های I1–I5.

### وضعیت یافته‌های قبلی
| مورد | وضعیت |
|---|---|
| C1 تأیید شارژ پرداخت‌نشده | اصلاح‌شده، رگرسیون سبز |
| I1 پیگیری پرداخت فاکتور/شارژ | پیاده‌سازی شد (`payable-recovery.ts`)؛ پرداخت دیرهنگام فاکتور منقضی برای بررسی ادمین پرچم می‌خورد |
| I2 لاگ حسابرسی | پیاده‌سازی شد (`audit_logs` + `WalletTransaction.actorId`) |
| I3 `POST /orders` آنلاین | در production با `410` مسدود است |
| I4 کد تخفیف | جدول دیتابیسی با قفل `FOR UPDATE`، سقف کل و سقف هر کاربر. باقی‌مانده: کدهای `OOSTA_DISCOUNT_CODES` در env هنوز بی‌سقف‌اند؛ پس از انتقال کدها به دیتابیس این متغیر را خالی کنید |
| I5 توکن فاکتور در URL | لاگ morgan ماسک می‌شود؛ صفحهٔ فاکتور `no-referrer` و `no-store` دارد. لاگ Nginx سمت سرور بررسی نشد |

### N1 (مالی، مهم) — اصلاح‌شده: بازپرداخت جزئی اسنپ‌پی اقلام را با موقعیت جفت می‌کرد
- **مشکل:** در `POST /admin/orders/:id/snapppay/update` در [snapppay-admin.ts](../../../apps/api/src/modules/payments/snapppay-admin.ts)، قلم `i` سفارش با قلم `i` سبد ذخیره‌شدهٔ اسنپ‌پی جفت می‌شد. اما پس از هر بروزرسانی، اقلام حذف‌شده از سبد اسنپ‌پی کنار می‌روند و ردیف سفارش باقی می‌ماند (و `include: { items: true }` ترتیب تضمین‌شده ندارد). در نتیجه بروزرسانی دوم یا با `409` رد می‌شد، یا قلم اشتباه را به‌عنوان قلم باقی‌مانده به اسنپ‌پی می‌فرستاد و سبد ثبت‌شده نزد درگاه با سفارش مغایرت پیدا می‌کرد.
- **مشکل دوم:** فراخوانی درگاه پیش از قفل سفارش انجام می‌شد. دو بروزرسانی هم‌زمان ادمین هر دو از یک مبلغ کهنه حساب می‌کردند و مبلغ نهایی نزد اسنپ‌پی با دیتابیس و اقلام بازپرداخت‌شده یکی نمی‌ماند.
- **بازتولید:** گام ۸ در [snapppay-regressions.ts](../../../apps/api/scripts/snapppay-regressions.ts) (سفارش دوقلمی، حذف قلم اول، سپس کاهش مبلغ) پیش از اصلاح با `409 !== 200` شکست خورد.
- **اصلاح:**
  - در [cart-checkout.ts](../../../apps/api/src/modules/orders/cart-checkout.ts) اقلام سفارش اسنپ‌پی شناسهٔ ثابت می‌گیرند و نگاشت `snapppayItemMap` (شناسهٔ قلم سفارش ← شناسهٔ قلم سبد اسنپ‌پی) در متادیتا ذخیره می‌شود.
  - بروزرسانی با این نگاشت کار می‌کند. نبود نگاشت یا عدم تطابق، بدون تماس با درگاه با `409` رد می‌شود.
  - کل عملیات (خواندن، فراخوانی درگاه، ثبت) زیر `lockOrder` انجام می‌شود. خطای درگاه تراکنش را بدون تغییر برمی‌گرداند.
  - رگرسیون بررسی می‌کند که حذف دوبارهٔ یک قلم با `400` رد شود و درگاه فراخوانی نشود.
- **محدودیت:** قفل ردیف سفارش در طول تماس شبکه (حداکثر حدود ۲۵ ثانیه) نگه داشته می‌شود و timeout تراکنش ۹۰ ثانیه است. چون این عملیات فقط مدیریتی و کم‌تکرار است، این هزینه پذیرفتنی است. اگر درگاه موفق شود و ثبت دیتابیس شکست بخورد، مغایرت ممکن است؛ بررسی آن با `GET /admin/orders/:id/snapppay/status` انجام می‌شود.

### N2 (پایداری) — اصلاح شد (جزئیات در «تکمیل باقی‌مانده‌های بازبینی دوم»)
- `releaseFailedCartSession` در [online-session.ts](../../../apps/api/src/modules/orders/online-session.ts) سفارش `FAILED` اسنپ‌پی را آزاد نمی‌کند (`SNAPPPAY` در فهرست نیست). مشتری‌ای که از صفحهٔ اسنپ‌پی برمی‌گردد تا پایان پنجرهٔ ۳۰ دقیقه‌ای سبد نمی‌تواند با روش دیگری پرداخت کند، مگر سفارش را لغو کند.
- `checkSession` برای اسنپ‌پی از درگاه استعلام نمی‌گیرد. لغو سفارشی که در اسنپ‌پی در وضعیت `VERIFY` است ممکن است بعداً به پرداخت دیرهنگام (بازپرداخت دستی) برسد.
- **پیشنهاد:** استعلام `getSnappPayStatus` پیش از آزادسازی یا لغو (`SETTLE`/`VERIFY` ← تحویل یا رد آزادسازی؛ `CANCEL`/`REVERT`/`PENDING` منقضی ← آزادسازی).

### بهبودهای جزئی
- تحویل اسنپ‌پی مبلغ را از پاسخ verify/settle بررسی نمی‌کند. مبلغ هنگام ساخت توکن به `paymentToken` گره خورده است و مبلغ callback کاربر هم با `amountIrr` مقایسه می‌شود. با این حال یک `assert` که `snappPayload.amount === amountIrr` پیش از ساخت توکن، جلوی رانش آیندهٔ فرمول تخفیف را می‌گیرد.
- جست‌وجوی سفارش با `paymentMetadata.snapppayTransactionId` (JSON path) ایندکس ندارد. با رشد جدول سفارش‌ها، یک ایندکس عبارتی یا ستون اختصاصی لازم می‌شود.
- انقضای سفارش مصرف کد تخفیف را آزاد می‌کند. اگر همان سفارش بعداً دیرهنگام پرداخت شود، کد یک بار بیش از سقف مصرف شده است (اثر محدود).

### نتایج بررسی‌های بازبینی دوم
| بررسی | نتیجه |
|---|---|
| `test:isolated --snapppay-only` پیش از اصلاح | شکست مورد انتظار: `409 !== 200` |
| `test:isolated --snapppay-only` پس از اصلاح | موفق |
| `npm run typecheck -w @oosta/api` | موفق |
| ESLint فایل‌های تغییرکرده | موفق |
| `npm run build` API و وب | موفق |
| `npm audit --omit=dev` و `npm audit` | 0 vulnerabilities |
| `npm run verify` (با DATABASE_URL ساختگی و پایگاه‌دادهٔ یکبارمصرف) | موفق، exit 0، ۱۴۴ خط PASS شامل رگرسیون جدید اسنپ‌پی |

فایل‌های تغییرکرده در این دور: `apps/api/src/modules/payments/snapppay-admin.ts`، `apps/api/src/modules/orders/cart-checkout.ts`، `apps/api/scripts/snapppay-regressions.ts` و `scripts/test-isolated.cjs` (گزینهٔ `--snapppay-only`).

### تکمیل باقی‌مانده‌های بازبینی دوم و بررسی سرور زنده
- **N2 (بازگشت از اسنپ‌پی و محافظ لغو) — اصلاح شد:** در [online-session.ts](../../../apps/api/src/modules/orders/online-session.ts) استعلام `getSnappPayStatus` به `checkSession` و `"SNAPPPAY"` به `releaseFailedCartSession` اضافه شد؛ جلسه‌های `CANCEL`/`REVERT` (یا `PENDING` منقضی‌شده) آزاد می‌شوند، جلسه‌های `VERIFY`/`SETTLE` بدون لغو شدن به تحویل هدایت و با `409 ORDER_ALREADY_PAID` رد می‌شوند و وضعیت نامعلوم یا `PENDING` فعال با `PAYMENT_UNCONFIRMED`/`PAYMENT_IN_PROGRESS` محافظت می‌شود.
- **گارد تطابق مبلغ اسنپ‌پی:** در [cart-checkout.ts](../../../apps/api/src/modules/orders/cart-checkout.ts) پیش از ثبت سفارش بررسی می‌شود `snappPayload.amount === amountIrr`.
- **رگرسیون جدید (گام ۹):** در [snapppay-regressions.ts](../../../apps/api/scripts/snapppay-regressions.ts) آزادسازی سفارش `FAILED` اسنپ‌پی پس از `CANCEL` درگاه (گام 9a) و جلوگیری از لغو سفارش در وضعیت `VERIFY` به همراه تسویه و تحویل خودکار آن (گام 9b) پوشش داده شدند.
- **متغیر `OOSTA_DISCOUNT_CODES` روی سرور:** بررسی `/opt/oostaAI/shared/.env.production` تأیید کرد این متغیر تنظیم نشده است (`(not set)`).
- **ماسک لاگ Nginx سمت سرور:** در `/etc/nginx/conf.d/oosta-log-redact.conf` و `/etc/nginx/sites-available/oostaai.store` فرمت `oosta_redacted` فعال شد تا پارامترهای `?t=` و `?token=` پیش از ثبت در `/var/log/nginx/access.log` به `[REDACTED]` تبدیل شوند (`GET /api/health?t=SECRET_TEST_123` به صورت `/api/health?t=[REDACTED]` ثبت شد).
- **بررسی پس از آخرین ویرایش:** `eslint` فایل‌های تغییرکرده، `npm run typecheck -w @oosta/api`، `npm run verify` (با `DATABASE_URL` ساختگی و دیتابیس ایزوله، ۱۴۴ خط `PASS:` شامل گام ۹ اسنپ‌پی) و بیلد production هر دو workspace (`@oosta/api` و `@oosta/web`) بدون خطا (exit 0) اجرا شدند.
- **محدودیت باقی‌مانده:** استقرار روی سرور و تست مسیرهای HTTP و لاگ Nginx انجام شد، اما فراخوانی واقعی درگاه استیج اسنپ‌پی همچنان نیازمند تأیید وایت‌لیست آی‌پی خروجی سرور (`91.107.254.140`) از سوی اسنپ‌پی است.
