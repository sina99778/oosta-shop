# ممیزی عمیق بک‌اند سبد خرید، مدل ترکیبی کیف‌پول تأمین‌کننده‌ها، همگام‌سازی `@PremiKeyBot` و «ضمانت لاگین»

تاریخ: ۱۴۰۵/۰۹/۱۵ (`2026-12-05`)  
شاخه: `codex/oosta-redesign-security-checkpoint` (commit کد: `03ba230`)  
نسخهٔ مستقر روی سرور: `/opt/oostaAI/releases/20261205-hybrid-premikey`

---

## ۱. علت ریشه‌ای خطای «عملیات انجام نشد» در بازبینی فاکتور (`POST /api/cart/items/:id/review`)

در بررسی مستقیم کانتینر زنده (`oosta-api-1`) و لاگ‌های Nginx، **۰ تا از ۳۱ پلن فعال** در مرحلهٔ `selectSupplierPurchase()` موفق نمی‌شدند و همگی با `503 SUPPLIER_PURCHASE_UNSUPPORTED` (و برخی با پیش‌شرط کیف‌پول) شکست می‌خوردند:

1. **قفل‌شدن `quote()` به موجودی و سقف بودجهٔ کیف‌پول:**
   - با `SUPPLIER_MANUAL_APPROVAL=false`، مسیر `checkout.ts` مقدار `estimateWithoutWallet=false` می‌فرستاد و `live-adapters.ts` در مرحلهٔ صدور پیش‌فاکتور (`quote`) هم موجودی لحظه‌ای کیف‌پول (`wallet >= cost`) و هم `SupplierWalletBudget.remainingAmount` (`wallet <= allowance`) را اجبار می‌کرد.
   - روی سرور زنده، بودجهٔ `ventebot` روی `0.16 USD` مانده بود در حالی که موجودی واقعی `1.16 USD` است → ۱۰۰٪ پلن‌های VenteBot (حتی `$0.50`) با `Wallet unavailable` رد می‌شدند.
   - روی `canboso2` (`@PremiKeyBot` با موجودی `$1.70`) و `canboso` (`$2.41`) نیز هر پلن بالاتر از آن مبلغ در همان مرحلهٔ «بازبینی فاکتور» شکست می‌خورد.
2. **رزرو زودهنگام کیف‌پول پیش از پرداخت:**
   - `createWithStatus` و `createCombinedOrder` در `checkout.ts` هنگام ساخت سفارشِ پرداخت‌نشده (`AWAITING_PAYMENT`) تابع `reserveWallet()` را صدا می‌زدند که در کسری بودجه مانع ورود به صفحهٔ پرداخت می‌شد.
3. **باگ شرط دیجی‌پی در `checkout.ts`:**
   - خط `if (!methods.online && !methods.cardToCard)` مقدار `methods.digipay` را نادیده می‌گرفت.
4. **بلعیده‌شدن کد خطاها در فرانت‌اند (`shopping-cart.tsx`):**
   - خطاهای `SUPPLIER_PURCHASE_UNSUPPORTED`، `PRICING_UNAVAILABLE`، `METHOD_UNAVAILABLE`، `SUPPLIER_WALLET_UNAVAILABLE`، `NO_CURRENT_OFFER`، `SUPPLIER_INQUIRY_ONLY`، `QUOTE_LIMIT` و `INVITE_EMAIL_REQUIRED` نگاشت نشده بودند و همگی پیام کلی نشان می‌دادند.

---

## ۲. اصلاحات انجام‌شده

### مدل ترکیبی صدور فاکتور و تحویل (`Hybrid Mode`)
- **`apps/api/src/modules/suppliers/wallet-budget.ts`:** همه‌جا هنگام کسری موجودی/بودجه جزئیات `{ shortfall, currency }` در `AppError` برمی‌گردد و تابع `isWalletShortfall(error)` اضافه شد.
- **`apps/api/src/modules/suppliers/checkout.ts`:**
  - `quote()`، `createWithStatus()` و `createCombinedOrder()` برای تخمین اولیه `estimateWithoutWallet = true` را به `selectSupplierPurchase` می‌فرستند (تا همهٔ پلن‌های موجود قابل صدور فاکتور باشند).
  - شرط روش پرداخت به `if (!methods.online && !methods.digipay && !methods.cardToCard)` اصلاح شد.
  - در ساخت سفارش (`createWithStatus` و `createCombinedOrder`) اگر `reserveWallet` فقط به علت کسری بودجه (`isWalletShortfall(error)`) خطا بدهد، سفارش پرداخت‌نشده مسدود نمی‌شود (اما قفل هم‌زمانیِ `activeReference`، بودجهٔ غیرفعال و عدم تطابق ارز همچنان رد می‌شوند).
- **`apps/api/src/modules/suppliers/live-adapters.ts`:** شرط `!input.estimateWithoutWallet` به‌صورت یکنواخت اعمال شد.
- **`apps/api/src/modules/suppliers/fulfillment.ts` و `manual-admin.ts`:**
  - در `processSupplierFulfillment` پس از تأیید پرداخت (`READY`)، اگر `reserveWallet` به علت `isWalletShortfall(error)` شکست بخورد، وضعیت کار به `AWAITING_FUNDS` منتقل شده و پیام هشدار تلگرام برای ادمین ارسال می‌شود (در حالی که بودجهٔ غیرفعال یا ارز اشتباه همچنان خطا می‌دهند).
  - ابزارهای عملیاتی ادمین و ربات تلگرام (`manualSupplierWalletSnapshot`، `dispatchManualSupplier`، `recordSupplierFunding`، `refundManualSupplier`، `manualSupplierJobs`) برای مدیریت و تکمیل/بازپرداخت سفارش‌های `AWAITING_FUNDS` پرداخت‌شده حتی وقتی `SUPPLIER_MANUAL_APPROVAL=false` است باز شدند (بدون تضعیف گارد رسیدهای دستی پرداخت‌نشده).

### نمایش خطاها و سیاست «ضمانت لاگین»
- **`apps/web/components/shopping-cart.tsx`:** پیام‌های دقیق فارسی و انگلیسی برای همهٔ کدهای خطای سبد خرید و فاکتور اضافه شد.
- **`apps/web/lib/product-variant.ts` و `apps/web/components/variant-selector.tsx`:** پلن‌های دارای `warranty.kind === "NONE"` به جای «بدون ضمانت»، برچسب **«ضمانت لاگین»** (`Login warranty`) نمایش می‌دهند (ضمن حفظ ضمانت‌های اعلامیِ صریح در عنوان مثل `3D warranty` یا `full warranty`).

### همگام‌سازی `@PremiKeyBot` (`canboso2`)
- **`apps/api/src/modules/suppliers/catalog.ts`:** پیشنهادهای سالم `account` در `canboso2` (به جز موارد `SENSITIVE_MANUAL_FLOW`) به‌طور خودکار `delivery: "AUTOMATIC"` می‌گیرند تا با آداپتور خرید/تحویل خودکار سازگار باشند.
- **`scripts/sync-premikey-catalog.cjs`:** اسکریپت idempotent با حالت `--dry-run` / `--apply` برای ارتقای پلن‌های موجود `canboso2` به `AUTOMATIC` و افزودن پلن‌های اکانت/اسلات موجود و تمیز (بدون ورود موارد Trial/OTP/رمز-محور یا ساخت محصولات تکراری).

---

## ۳. بررسی‌ها و نتایج (پس از آخرین ویرایش)

- **محلی:**
  - `npx --workspace=@oosta/web eslint ...` و `npx --workspace=@oosta/api eslint ...` و `npx eslint scripts/sync-premikey-catalog.cjs`: همگی بدون خطا (`0 errors`).
  - `npm run build --workspace=@oosta/api`: موفق.
  - `npm audit --omit=dev`: `0 vulnerabilities`.
  - `npm run verify` (`typecheck`، `test:dependencies`، ۲۴ اسکریپت `test:contracts`، `test:security`، و `test:isolated` روی پایگاه‌دادهٔ یک‌بارمصرف): **پاس کامل (`exit code 0`)**.
- **سرور زنده (`oosta`):**
  - بیلد Docker هر دو سرویس `oosta-api` و `oosta-web` (شامل Next.js production build) موفق و کانتینرها سالم بالا آمدند (`/api/health` ← `200`).
  - همگام‌سازی `@PremiKeyBot`: `143` پلن موجود به `AUTOMATIC` به‌روز شدند و `40` پلن جدید روی `20` محصول موجود اضافه شدند (`unclassified`: `7` مورد).
  - بودجهٔ `ventebot` در پایگاه‌داده با موجودی واقعی (`1.16 USD`) هم‌تراز شد.
  - استعلام زنده در `oosta-api-1`: تعداد پلن‌های دارای خرید آنلاین از `31` به **`160` پلن** و محصولات قابل خرید آنلاین از `28` به **`67` محصول** رسید؛ هر `14` محصول نمونه‌برداری‌شده در `selectSupplierPurchase(..., true)` با موفقیت پیش‌فاکتور گرفتند (از جمله `microsoft-365`, `chatgpt`, `canva`, `claude-api`, `grok`, `kling`, `veo`, `resend`, `capcut`, `elevenlabs`, `duolingo`, `notion`, `freepik-api`, `codex-api`).
  - صفحات زندهٔ `/fa/products`، `/fa/products/chatgpt` و `/fa/products/microsoft-365` با وضعیت `200` و برچسب «ضمانت لاگین» تأیید شدند.

---

## ۴. محدودیت‌های باقی‌مانده و ریسک‌ها

- پرداخت واقعی با پول/توکن کاربر یا درگاه دیجی‌پی/بلوبانک روی محیط زنده انجام نشد تا تراکنش واقعی ثبت نشود؛ مسیر پس از پرداختِ کسری موجودی (`READY -> AWAITING_FUNDS` و دکمه‌های تلگرام) با تست‌های قراردادی و رگرسیون ایزوله بررسی شده است.
- شارژ فعلی کیف‌پول‌های تأمین‌کننده‌ها در سرور هنوز کم است (`ventebot: $1.16`، `canboso2: $1.70`، `canboso: $2.41`)؛ بنابراین تا پیش از افزایش موجودی، سفارش‌های گران‌تر پس از پرداخت برای تحویل/شارژ دستی وارد صف `AWAITING_FUNDS` می‌شوند و لازم است بودجهٔ مجاز یا موجودی تأمین‌کننده‌ها متناسب با فروش شارژ شود.
- شاخه هنوز به `origin` push نشده است.
