# لندینگ سه‌بعدی اوستا (`/fa/landing`) — ۸ دسامبر ۲۰۲۶

## چه ساخته شد

- مسیر تازهٔ `apps/web/app/[locale]/landing/page.tsx` کنار صفحهٔ اصلی تأییدشده؛ صفحهٔ اصلی (`/fa`) تغییری نکرده است. صفحه تا تصمیم مالک `noindex, follow` است و canonical/Open Graph ندارد.
- `components/landing-3d.tsx` (Server Component): هیرو سرمه‌ای/نعنایی با الگوی گره، متن و CTAها به‌صورت HTML واقعی، صحنهٔ سه‌بعدی CSS (مدار کارت‌های محصول دور نشان اوستا)، سه قدم خرید با کارت‌های لایه‌ای، دسته‌بندی‌ها با tilt سه‌بعدی هنگام hover/focus، شبکهٔ «پیشنهادهای امروز» با همان `ProductCard` فروشگاه، و نوار مشاورهٔ تلگرام.
- `components/landing-3d-loader.tsx` + `components/landing-3d-motion.tsx`: لایهٔ حرکت فقط سمت کلاینت با `next/dynamic({ ssr: false })` در chunk جدا بارگذاری می‌شود.
- `components/landing.module.css`: استایل‌ها با توکن‌های موجود (`--c-navy`، `--c-mint`، تم روشن/تیره).

## تصمیم‌های فنی

- **بدون وابستگی جدید.** به‌جای three.js/WebGL از CSS 3D (`perspective` و `preserve-3d`) استفاده شد؛ بنابراین نبودِ WebGL هیچ اثری ندارد و حجم JS اضافه فقط کنترل‌کنندهٔ کوچک حرکت است.
- **پیش‌فرض ایستا.** HTML سرور خودش ترکیب سه‌بعدی کامل و ساکن است. انیمیشن فقط وقتی اجرا می‌شود که اسکریپت `data-motion="on"` بگذارد، یعنی: `prefers-reduced-motion` فعال نباشد، `saveData` نباشد، `hardwareConcurrency ≥ 4`، `deviceMemory ≥ 4` (اگر گزارش شود)، عرض ≥ ۷۶۸px و مرورگر `preserve-3d` را پشتیبانی کند. موبایل و دستگاه ضعیف همان نمای ساکن را می‌بینند.
- حرکت هنگام خارج‌شدن صحنه از دید (IntersectionObserver) و تب پنهان متوقف می‌شود؛ tilt با موس فقط برای `pointerType === "mouse"` و با `requestAnimationFrame`.
- در `@media (prefers-reduced-motion: reduce)` هم انیمیشن و transitionها با CSS خاموش می‌شوند (حتی اگر اسکریپت اجرا نشده باشد).
- **بدون layout shift:** صحنه `aspect-ratio` ثابت دارد (۱ در دسکتاپ، ۴/۳ در موبایل).
- **دسترس‌پذیری:** کل صحنه `aria-hidden="true"` است و هیچ عنصر قابل‌فوکوسی ندارد؛ هر نام داخل مدار به‌صورت لینک واقعی پایین صفحه هم هست. سرفصل‌ها ساختار h1/h2/h3 دارند و focus ring فیروزه‌ای حفظ شده است.
- **داده:** محصولات از `/products?pageSize=8&sort=recommended` و دسته‌ها از `/categories` (همان API صفحهٔ اصلی). هیچ قیمتی hardcode نشده؛ قیمت فقط در `ProductCard` نمایش داده می‌شود و قیمت استعلامی منقضی (`indicativePriceFrom.expiresAt`) مثل صفحهٔ اصلی حذف می‌شود. اگر API در دسترس نباشد پیام وضعیت نمایش داده می‌شود.
- امنیت/حریم خصوصی: صفحه داده خصوصی یا وابسته به کاربر نمی‌خواند، مسیر یا API جدیدی سمت سرور اضافه نکرده، `dangerouslySetInnerHTML` ندارد و تصاویر محصول از همان `productImageUrl` موجود می‌آیند (CSP بدون تغییر). لینک تلگرام `noopener noreferrer` دارد.

## بررسی‌ها

- پیش‌نمایش (`storefront-preview` با کاتالوگ نمونهٔ فقط‌خواندنی):
  - دسکتاپ ۱۰۲۴px: `data-motion="on"`، مدار می‌چرخد، tilt با موس کار می‌کند، `scrollWidth` بدون سرریز، CLS = ۰، کنسول بدون خطا (روی `127.0.0.1:3101`).
  - موبایل ۳۷۵px: حرکت خاموش (نمای ساکن)، بدون سرریز افقی، CLS = ۰، کنسول بدون خطا.
  - خطای CORS `auth/session` فقط وقتی پیش‌نمایش با `localhost` باز شود دیده شد (API نمونه فقط `127.0.0.1:3101` را مجاز می‌داند) و به این صفحه مربوط نیست.
- `npm run verify`، `npm run lint`، `prettier --check`، `npm run build -w @oosta/web`، `npm audit --omit=dev` و `npm audit`: نتیجه در بخش پایین.

## نتیجهٔ دستورات

- `npm run verify`: خروجی ۰ (typecheck، وابستگی‌ها، قراردادها، رگرسیون امنیتی و `test:isolated` با پایگاه‌دادهٔ یک‌بارمصرف که در پایان حذف شد). خطوط `prisma:error` مربوط به مسیرهای خطای عمدی تست‌هاست و هر بخش PASS شد.
- `npm run lint` (ESLint ریشه + وب): خروجی ۰.
- `prettier --check` روی فایل‌های این کار: بدون مشکل.
- `npm run build -w @oosta/web`: موفق؛ `ƒ /[locale]/landing` به‌صورت dynamic ساخته شد.
- `npm audit --omit=dev` و `npm audit`: هر دو `found 0 vulnerabilities` (وابستگی‌ای اضافه نشده است). این فقط وضعیت advisoryهای npm در این تاریخ است، نه تضمین امنیت کل سیستم.

## محدودیت‌ها

- `prefers-reduced-motion` در پیش‌نمایش شبیه‌سازی نشد؛ رفتار آن از روی کد (شرط اسکریپت + media query CSS) بررسی شد.
- عملکرد روی دستگاه واقعی کم‌توان، Safari/iOS و Firefox آزمایش نشد. کارت‌های پشت مدار با `preserve-3d` در بعضی مرورگرهای قدیمی ممکن است ترتیب عمق متفاوتی نشان دهند؛ چون صحنه تزئینی است، محتوا آسیب نمی‌بیند.
- LCP فقط به‌صورت چیدمان بررسی شد (h1 متنی و تصویر نشان با `fetchPriority="high"` و اندازهٔ ثابت)؛ اندازه‌گیری Lighthouse/CDN روی محیط واقعی انجام نشده است.
- صفحه به منوی سایت لینک نشده و جایگزین هیروی صفحهٔ اصلی نشده است؛ این تصمیم با مالک است. هیچ deploy یا commitی انجام نشده است.
- هم‌زمان پیاده‌سازی مستقل دیگری (`app/[locale]/landing-preview`، `landing-3d-canvas.tsx`، `landing-3d-sections.tsx`، `landing-3d-tilt.tsx`، `landing-3d.module.css`) توسط عامل دیگری در درخت کاری ایجاد شد که جزو این کار نیست. فرمان `prettier --write components/landing-3d*.tsx` این کار به‌اشتباه دو فایل آن (`landing-3d-sections.tsx` و `landing-3d-tilt.tsx`) را هم فقط از نظر قالب‌بندی بازنویسی کرد؛ منطق آن‌ها تغییری نکرد.

## به‌روزرسانی: نمونهٔ three.js

پس از بازخورد مالک («نسخهٔ CSS حس سه‌بعدی واقعی ندارد») صحنهٔ هیرو با three.js بازسازی شد؛ نسخهٔ CSS به‌عنوان fallback باقی ماند.

- وابستگی جدید: `three@0.187.0` (dependency، نسخهٔ دقیق) و `@types/three@0.187.0` (devDependency) در `apps/web`. پس از نصب `npm audit --omit=dev` و `npm audit` هر دو `found 0 vulnerabilities`.
- `components/landing-webgl.ts`: ستارهٔ هشت‌پر گره (Extrude با bevel، متریال فلزی نعنایی با clearcoat)، ستارهٔ داخلی فیروزه‌ای چرخان، نشان اوستا روی صفحهٔ ستاره، دو حلقهٔ مدار، کارت‌های محصول واقعی (RoundedBox با برچسب متنی Canvas که همیشه رو به دوربین است)، ذرات نعنایی و نور محیطی `RoomEnvironment`. Pixel ratio حداکثر ۱٫۷۵.
- برچسب کارت‌ها فقط متن (نام و حرف اول) است و روی Canvas محلی کشیده می‌شود؛ تصویر راه‌دور در WebGL بارگذاری نمی‌شود، پس مشکل CORS/taint و تغییر CSP لازم نیست. تنها بافت تصویری `/brand/oosta-hero-v1-480.webp` هم‌مبدأ است.
- `components/landing-3d-motion.tsx`: پس از همان شرط‌های قبلی (بدون reduced-motion، بدون saveData، CPU/RAM کافی، عرض ≥ ۷۶۸px) وجود WebGL را با یک canvas آزمایشی بررسی می‌کند و فقط بعد از آن `import("./landing-webgl")` را اجرا می‌کند. اگر WebGL نباشد یا بارگذاری شکست بخورد، مدار CSS اجرا می‌شود؛ در موبایل/حالت کاهش حرکت صحنهٔ ساکن.
- صحنهٔ CSS تا اولین فریم WebGL روی صفحه می‌ماند (`data-webgl="on"` پس از اولین render) و بعد محو می‌شود؛ پس صفحه هیچ‌وقت خالی نیست و ابعاد ثابت است.
- حلقهٔ render وقتی صحنه از دید خارج شود یا تب پنهان شود متوقف می‌شود؛ با تغییر به reduced-motion صحنه dispose می‌شود. هنگام unmount همهٔ geometry/material/texture و renderer آزاد می‌شوند.

بررسی در پیش‌نمایش:

- دسکتاپ ۱۲۸۰×۸۰۰: canvas ساخته شد، `data-webgl="on"`، کارت‌ها و ستاره کامل در کادر، tilt با موس، کنسول بدون خطای این صفحه. (یک هشدار React دربارهٔ تغییر اندازهٔ آرایهٔ وابستگی `useEffect` فقط از بارگذاری قبلی و Fast Refresh هنگام ویرایش کد بود.)
- موبایل ۳۷۵px: canvas ساخته نشد، حرکت خاموش، بدون سرریز افقی. از three.js فقط stub بارگذار ۸۰۰ بایتی Turbopack دانلود شد؛ خود three.js دانلود نشد.

محدودیت‌های تازه:

- اندازه‌گیری FPS، مصرف GPU/باتری و LCP روی سخت‌افزار واقعی انجام نشده است؛ فقط در مرورگر پیش‌نمایش دیده شد.
- رفتار هنگام `webglcontextlost` جداگانه آزمایش نشد.
- برچسب فارسی روی Canvas به فونت Estedad وابسته است و پس از `document.fonts.ready` دوباره کشیده می‌شود؛ پیش از آن ممکن است لحظه‌ای با فونت جایگزین دیده شود.

نتیجهٔ دستورات پس از افزودن three.js: `npm run verify` خروجی ۰ (`fail 0`)، `npm run lint` خروجی ۰، `prettier --check` روی فایل‌های این کار تمیز، `npm run build -w @oosta/web` موفق، `npm audit --omit=dev` و `npm audit` هر دو `found 0 vulnerabilities`.
