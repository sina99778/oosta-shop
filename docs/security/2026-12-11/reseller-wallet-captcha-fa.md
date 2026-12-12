# بررسی امنیتی و فنی بخش همکاری در فروش، کیف پول و کپچای ثبت‌نام

تاریخ: ۱۴۰۵/۰۹/۲۰ (2026-12-11)

## دامنه تغییرات
- **کپچای ثبت‌نام**: افزودن مسیر `GET /auth/signup/captcha` و الزام اعتبارسنجی کپچای تصویری (`createGuestCaptcha` با مقایسه زمان-ثابت `timingSafeEqual` و مصرف یک‌باره) در `POST /auth/signup` برای محیط‌های غیراز تست (`NODE_ENV !== "test"`).
- **مدل دیتابیس کیف پول و نمایندگی**: افزودن فیلدهای `walletBalanceIrr`، `resellerEnabled`، `resellerDiscountOverride`، `resellerTotalTopupIrr` به `User` و مدل‌های `WalletTopup` و `WalletTransaction` و درگاه `WALLET` در مایگریشن `20261211000200_reseller_wallet`.
- **منطق تخفیف همکاران (حداکثر ۱۵٪ روی قیمت اصلی)**: پیاده‌سازی در `reseller.config.ts` و `cart-state.ts` (`effectiveCartDiscount`) با سقف سخت‌گیرانهٔ ۱۵٪ و جلوگیری از تجمیع تخفیف نمایندگی روی قیمت حراج (`salePrice`) یا کد تخفیف.
- **پرداخت آنی از کیف پول**: افزودن روش `wallet` به سبد خرید با قفل سطح سطر کاربر (`SELECT ... FOR UPDATE`) پیش از کسر موجودی، ثبت `WalletTransaction` و تحویل اتمی کالا (`deliverOrderInTransaction`).
- **رابط کاربری**: صفحات `/[locale]/reseller`، `/[locale]/dashboard/reseller`، `/[locale]/admin/resellers` و کپچای صفحه `/[locale]/signup`.

## کنترل‌های امنیتی بررسی‌شده
- **سیاست کش (`Cache-Control`)**: مسیر `/reseller` و `/auth/signup/captcha` با `private, no-store` ارسال می‌شوند تا موجودی کیف پول، تراکنش‌ها و شناسه/تصویر کپچا در کش عمومی ذخیره نشوند.
- **کپچا و مقاومت در برابر Replay / Bot**: هر چالش کپچا یک‌بار مصرف و مقید به IP درخواست‌کننده و مهلت ۵ دقیقه‌ای است (حداکثر ۵ چالش زنده به‌ازای هر IP و سقف کل ۵۰۰۰ چالش).
- **جلوگیری از منفی‌شدن موجودی و تداخل هم‌زمان (Race Condition)**: هر افزایش یا کسر موجودی کیف پول (`creditVerifiedTopup`، `adminUpdateResellerUser`، `createInternalCartOrder` با `method === "wallet"`) درون تراکنش PostgreSQL با قفل `FOR UPDATE` روی ردیف `users` و `wallet_topups` انجام می‌شود و تایید مجدد شارژ idempotent است.
- **کنترل دسترسی مدیریت**: تمام مسیرهای `/admin/resellers/*` نیازمند احراز هویت و نقش `ADMIN` از دیتابیس هستند و نشست‌های معمولی با `403` مسدود می‌شوند.

## محدودیت‌های باقی‌مانده
- در حالت تست خودکار (`NODE_ENV=test`) کپچای ثبت‌نام به‌صورت پیش‌فرض اختیاری است تا تست‌های رگرسیون قبلی بدون تغییر باقی بمانند و الزام آن در `reseller-captcha-regressions.ts` با `requireSignupCaptcha: true` آزمایش شده است.
- وضعیت فعال بودن ثبت‌نام در Nginx سایت (`oosta-supplier-checkout-live.conf` قبلاً `POST /api/auth/signup` را باز کرده است) و پرداخت واقعی درگاه برای شارژ کیف پول نیازمند بررسی روی سرور واقعی است.
