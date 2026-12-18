# پرداخت یکجای سبد اوستا — گزارش بررسی و کنترل‌های امنیتی

تاریخ: ۱۴۰۵/۰۹/۰۷ (2026-11-28)

## تغییرات اصلی

- **اسکیما و مایگریشن (`20261128000100_combined_cart_payment`)**:
  - فیلدهای `refundedAmount` و `refundedAt` به `OrderItem` اضافه شدند و قید `0 <= refundedAmount <= lineTotal` روی جدول `order_items` ثبت شد.
  - ارتباط یک‌به‌یک `SupplierCheckoutQuote` و `SupplierFulfillment` از `orderId` به `orderItemId` منتقل شد تا یک سفارش بتواند چند قلم تأمین‌کننده داشته باشد و سفارش‌های تک‌قلمی قبلی بدون اختلال backfill شوند.
- **فاکتور و پرداخت یکجای سبد**:
  - مسیر `POST /cart/items/:id/review` و `POST /cart/items/:id/pay` اکنون اقلام داخلی (انبار) و چند قلم تأمین‌کننده (مثل Canva و Framer) را در یک فاکتور و یک پرداخت کارت‌به‌کارت جمع می‌کنند.
  - در اختلاط `IRT` و `IRR` (یا حضور قلم تأمین‌کننده)، مبلغ‌ها به `IRR` نرمال می‌شوند، تخفیف به‌صورت قطعی و بدون باقی‌ماندهٔ سرگردان روی اقلام سرشکن می‌شود (`allocateOrderAmounts`) و مهلت فاکتور برابر کمترین مهلت بین اقلام و قیمت‌های تأمین‌کننده است.
  - شروع پرداخت دوباره موجودی، قیمت لحظه‌ای تأمین‌کننده، مهلت اعتبار، امضای پلن، دسترسی مشتری و مالکیت خطوط سبد را زیر قفل ردیف بررسی می‌کند و برای سبد چندقلمیِ دارای تأمین‌کننده روش پرداخت آنلاین را مسدود می‌کند (`409 METHOD_UNAVAILABLE`).
  - پلن‌های پشتیبانی‌محور (`supplierInquiryOnly`) در افزودن به سبد و بازبینی فاکتور رد می‌شوند.
- **تأیید رسید، تحویل مستقل و بازپرداخت جزئی**:
  - تأیید یک رسید در `confirmManualSupplierPayment` و `confirmSupplierCardPayment` بلافاصله اقلام داخلی رزروشده را `SOLD` می‌کند و تمام اقلام تأمین‌کنندهٔ همان سفارش را به مرحلهٔ تأمین (`AWAITING_FUNDS` یا `READY`) می‌برد.
  - تکمیل یا بازپرداخت هر قلم تأمین‌کننده (`refundManualSupplier`) مستقل از اقلام دیگر است، کلید یکتای اعلان و `email_outbox` را بر اساس شناسهٔ رویداد قلم می‌سازد، سهم بازپرداخت‌شده را روی `OrderItem.refundedAmount` ثبت می‌کند و گزارش درآمد مدیر (`getStats`) مبلغ بازپرداخت‌شدهٔ اقلام را از درآمد سفارش‌های `PAID` کسر می‌کند.
  - در انقضا (`releaseExpiredCart`) یا رد رسید (`rejectReceipt`)، موجودی رزروشدهٔ داخلی آزاد (`AVAILABLE`) و وضعیت تأمین‌کنندهٔ پرداخت‌نشده به `NO_CHARGE`/`REJECTED` تغییر می‌یابد و سابقهٔ رسیدها حفظ می‌شود.
- **رابط کاربری سبد، فاکتور و جزئیات سفارش**:
  - صفحهٔ سبد اقلام قابل خرید فروشگاه و تأمین‌کننده را در یک دکمهٔ «بازبینی فاکتور» تجمیع می‌کند، سهم تخفیف هر قلم در فاکتور نشان داده می‌شود و در صفحهٔ جزئیات سفارش وضعیت تحویل/بازپرداخت و مبلغ بازپرداخت‌شدهٔ هر قلم جداگانه نمایش داده می‌شود.
- **دعوت‌نامهٔ ایمیلی خودکار و هم‌ترازی مسیر خرید تأمین‌کننده (`20261128000200_supplier_invite_email`)**:
  - ستون `customerEmail` به `cart_lines`، `order_items` و `supplier_fulfillments` اضافه شد.
  - در نرمال‌سازی کاتالوگ `Canboso / Canboso2`، پیشنهادهای `productType = "slot"` دارای `purchaseRequirements.customerEmail = true` (بدون `allowedMonths` و بدون پرچم `SENSITIVE_MANUAL_FLOW`) با `requiresCustomerEmail: true` علامت‌گذاری می‌شوند بدون تغییر در `fingerprint`.
  - تابع مشترک `evaluateSupplierPlanEligibility` شرایط خرید را در کاتالوگ، صفحهٔ محصول، `POST /cart/items`، `review` و `pay` یکسان کرد: پلن‌های دستی بدون پشتیبانی خودکار یا تأمین‌کنندگان بدون آداپتور خرید زنده (`aitoolify`، `toolsmarket`) به مسیر هماهنگی پشتیبانی هدایت و در `POST /cart/items` با `409 SUPPLIER_INQUIRY_ONLY` رد می‌شوند.
  - برای پلن‌های دعوت‌نامه‌ای نیازمند ایمیل، مشتری در صفحهٔ محصول ایمیل را وارد می‌کند (`400 INVITE_EMAIL_REQUIRED` در صورت نبود ایمیل) و پس از تأیید پرداخت، آداپتور زندهٔ `Canboso / Canboso2` مقدار `customer_email` را برای `/api/v2/telegram-buyer/purchase` ارسال می‌کند و نتیجهٔ تکمیل‌شده را روی سفارش ثبت می‌کند.

## آزمون‌ها و بررسی‌های اجراشده (پس از آخرین ویرایش)

- `npm run verify`:
  - `npm run typecheck` (هر دو workspace وب و API): پاس شد.
  - `npm run test:dependencies`: پاس شد.
  - `npm run test:contracts` (شامل `design-ui-contracts.cjs`، `cart-review-contracts.cjs`، `supplier-contracts.cjs` و سایر قراردادها): پاس شد.
  - `npm run test:security`: پاس شد.
  - `npm run test:isolated` روی دیتابیس موقت PostgreSQL (شامل `smoke.ts`، `regressions.ts`، `supplier-fulfillment-regressions.ts`، `supplier-wallet-regressions.ts`، `cart-regressions.ts`، `combined-cart-regressions.ts` و `renewal-regressions.ts`): پاس شد.
- `npm run lint`: پاس شد (`0` خطا).
- `npm run build -w @oosta/web` و `npm run build -w @oosta/api`: هر دو بدون خطا کامل شدند.
- **انتشار و بررسی سرور زنده**:
  - پیش از اجرا، نسخهٔ پشتیبان دیتابیس در `/opt/oostaAI/shared/backups/pre-20261128-combined-cart.dump` و سپس `/opt/oostaAI/shared/backups/pre-20261128-invite-email.dump` ذخیره شد و ریلیز `/opt/oostaAI/releases/20261128-invite-email` روی کانتینرهای `oosta-api-1` و `oosta-web-1` ساخته و فعال شد.
  - مایگریشن‌های `20261128000100_combined_cart_payment` و `20261128000200_supplier_invite_email` روی PostgreSQL زنده با موفقیت اعمال شدند و کاتالوگ `canboso` (`3` پیشنهاد ایمیلی) و `canboso2` (`33` پیشنهاد ایمیلی) همگام‌سازی شد.
  - در مرورگر زنده (`https://oostaai.store`)، افزودن پلن دعوت‌نامهٔ ایمیلی `Canva` همراه با `Framer` (`POST /cart/items` → `201`)، نمایش ایمیل دعوت‌نامه در سبد، و صدور یک فاکتور واحد کارت‌به‌کارت در `/fa/cart/review/...` (`POST .../review` → `200`) بدون ثبت سفارش واقعی آزمایش و تأیید شد؛ همچنین مسیر `/fa/products/capcut` به‌جای افزودن به سبد، دکمهٔ هماهنگی پشتیبانی را نمایش می‌دهد.

## محدودیت‌های باقی‌مانده

- پرداخت آنلاین یکجای سبد دارای تأمین‌کننده در این مرحله عمداً غیرفعال مانده و به انتشار جداگانه نیاز دارد.
- مرحلهٔ پرداخت واقعی، آپلود رسید و تسویهٔ خودکار واقعی روی سرور زنده به‌عمد اجرا نشد تا سفارش آزمایشی یا اعلان واقعی ساخته نشود؛ جریان پس از پرداخت با دیتابیس موقت و پاسخ‌های ساختگی تأیید شده است.
- بررسی `npm audit` برای این تغییر مجدداً اجرا نشد (پیش‌تر روی این محیط شبکه به دلیل خطای گواهی TLS رجیستری ناموفق بود).
