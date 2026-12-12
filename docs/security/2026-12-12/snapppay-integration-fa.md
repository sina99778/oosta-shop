# یکپارچه‌سازی درگاه اقساطی اسنپ‌پی (Snapp! Pay) — ۱۲ دسامبر ۲۰۲۶

## دامنهٔ پیاده‌سازی (مطابق REST API v2.1 و راهنمای آنبوردینگ اسنپ‌پی)

- **اسکیما و پیکربندی:**
  - افزودن `SNAPPPAY` به enum `PaymentProvider` در [schema.prisma](../../../apps/api/prisma/schema.prisma#L49-L58) و مایگریشن [migration.sql](../../../apps/api/prisma/migrations/20261212000300_snapppay_provider/migration.sql).
  - متغیرهای محیطی `SNAPPPAY_ENABLED`، `SNAPPPAY_BASE_URL`، `SNAPPPAY_CLIENT_ID`، `SNAPPPAY_CLIENT_SECRET`، `SNAPPPAY_USERNAME` و `SNAPPPAY_PASSWORD` در [env.ts](../../../apps/api/src/config/env.ts#L49-L57) و [docker-compose.vps.yml](../../../docker-compose.vps.yml#L31-L36) (اطلاعات محرمانه خارج از مخزن نگه داشته می‌شوند).

- **کلاینت رسمی REST API v2.1 ([snapppay.ts](../../../apps/api/src/modules/payments/snapppay.ts)):**
  - دریافت توکن OAuth بدون کش کردن توکن منقضی‌شدنی (`POST /api/online/v1/oauth/token`، صفحهٔ ۲۷ #۵).
  - بررسی داینامیک امکان خرید اقساطی (`GET /api/online/offer/v1/eligible?amount=...`) هنگام هر بازبینی سبد خرید ([cart.routes.ts](../../../apps/api/src/modules/orders/cart.routes.ts#L380-L410)) و نمایش دقیق `title_message` و `description` همراه لوگوی رسمی در [shopping-cart.tsx](../../../apps/web/components/shopping-cart.tsx#L1120-L1142).
  - محاسبهٔ دقیق `cartList`، `totalAmount`، `discountAmount`، `externalSourceAmount`، `commissionType: 100` و `transactionId` یکتا (۱۰ کاراکتری دارای حروف مطابق صفحهٔ ۸).
  - مسیر بازگشت `POST /api/payments/snapppay/callback` ([payments.routes.ts](../../../apps/api/src/modules/payments/payments.routes.ts#L185-L210)) و تابع `handleSnappPayCallback` ([orders.service.ts](../../../apps/api/src/modules/orders/orders.service.ts#L760-L875)) با قفل هم‌زمانی برای جلوگیری از فراخوانی دوبارهٔ `verify`.
  - پیاده‌سازی کامل ماشین حالت Timeout و بازیابی طبق صفحات ۱۹ تا ۲۱ مستندات (`verify` با مهلت ۳۰ ثانیه ← `Get Payment Status` ← `settle` یا تکرار کنترل‌شده) و پیگیری خودکار در [cart-payment-recovery.ts](../../../apps/api/src/modules/orders/cart-payment-recovery.ts#L105-L145).
  - سرویس‌های اجباری ادمین **Update** و **Cancel** و **Status** با تأیید صریح ادمین، نشست اجباری (`sessionOnly`) و ثبت در `AuditLog` ([snapppay-admin.ts](../../../apps/api/src/modules/payments/snapppay-admin.ts) و [snapppay-order-actions.tsx](../../../apps/web/components/admin/snapppay-order-actions.tsx)).
  - تنظیم Nginx در [oosta-snapppay-live.conf](../../../deploy/nginx/oosta-snapppay-live.conf).

## آزمون‌ها و محدودیت‌ها
- تمام آزمون‌های واحد و ایزوله ([snapppay-contracts.cjs](../../../scripts/snapppay-contracts.cjs) و [snapppay-regressions.ts](../../../apps/api/scripts/snapppay-regressions.ts)) با `globalThis.fetch` شبیه‌سازی‌شده اجرا می‌شوند و درگاه زندهٔ اسنپ‌پی را صدا نمی‌زنند.
- برای آزمون زنده روی `https://api.snapppay.dev/` لازم است IP سرور از سوی تیم فنی اسنپ‌پی whitelist شده باشد و اعتبارنامه‌های `oosta-ai-stage.txt` در `/opt/oostaAI/shared/.env.production` قرار گیرند.
