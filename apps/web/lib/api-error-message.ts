import { ApiError } from "./api";
import type { Locale } from "./i18n";

const messages: Record<string, readonly [fa: string, en: string]> = {
  UNAUTHORIZED: ["برای ادامه دوباره وارد حساب شو.", "Sign in again to continue."],
  FORBIDDEN: ["به این عملیات دسترسی نداری.", "You don’t have access to this action."],
  INVALID_CREDENTIALS: [
    "ایمیل، شماره موبایل یا رمز عبور درست نیست.",
    "The email, phone number, or password is incorrect.",
  ],
  ACCOUNT_CONFLICT: [
    "حسابی با این ایمیل یا شماره موبایل وجود دارد.",
    "An account with this email or phone number already exists.",
  ],
  NETWORK_ERROR: [
    "ارتباط با سرور برقرار نشد. دوباره تلاش کن.",
    "Couldn’t reach the server. Please try again.",
  ],
  RATE_LIMITED: [
    "تعداد تلاش‌ها زیاد است. کمی بعد دوباره تلاش کن.",
    "Too many attempts. Try again later.",
  ],
  INVALID_CURRENT_PASSWORD: ["رمز عبور فعلی درست نیست.", "Your current password is incorrect."],
  INVALID_RECOVERY_CODE: [
    "کد تأیید معتبر نیست، منقضی شده یا قبلاً استفاده شده است.",
    "The verification code is invalid, expired, or already used.",
  ],
  RECOVERY_EMAIL_NOT_ELIGIBLE: [
    "این ایمیل قابل تأیید نیست. بخش امنیت حساب را تازه‌سازی کنید.",
    "This email can’t be verified. Refresh the account security page.",
  ],
  PASSWORD_RESET_UNAVAILABLE: [
    "بازیابی از طریق ایمیل موقتاً در دسترس نیست.",
    "Email recovery is temporarily unavailable.",
  ],
  VALIDATION_ERROR: ["اطلاعات واردشده را بررسی کن.", "Check the information you entered."],
  NOT_FOUND: ["مورد درخواستی پیدا نشد.", "The requested item was not found."],
  REVIEW_REQUIRES_PURCHASE: [
    "بعد از تکمیل خرید این محصول می‌توانی نظر ثبت کنی.",
    "You can leave a review after completing a purchase of this product.",
  ],
  CART_FULL: [
    "سبد خریدت پر است. برای افزودن گزینهٔ جدید، یکی از موارد سبد را حذف کن.",
    "Your cart is full. Remove an item before adding another.",
  ],
  OUT_OF_STOCK: ["این پلن دیگر موجود نیست.", "This option has sold out."],
  ORDER_IN_PROGRESS: [
    "برای این گزینه یک سفارش باز داری. وضعیت آن را در داشبورد بررسی کن.",
    "This option already has an open order. Check its status in your dashboard.",
  ],
  ORDER_CANNOT_CANCEL: [
    "این سفارش دیگر قابل لغو نیست.",
    "This order can no longer be canceled.",
  ],
  ORDER_ALREADY_PAID: [
    "پرداخت این سفارش انجام شده است. وضعیت تحویل را در داشبورد ببین.",
    "This order has already been paid. Check its delivery in your dashboard.",
  ],
  PAYMENT_IN_PROGRESS: [
    "پرداخت این سفارش هنوز در درگاه باز است. چند دقیقه بعد دوباره تلاش کن.",
    "This payment is still open at the gateway. Try again in a few minutes.",
  ],
  PAYMENT_UNCONFIRMED: [
    "وضعیت پرداخت قبلی هنوز از درگاه تأیید نشده است. چند دقیقه بعد دوباره تلاش کن یا با پشتیبانی تماس بگیر.",
    "The previous payment is not confirmed by the gateway yet. Try again shortly or contact support.",
  ],
  USE_CART_CHECKOUT: [
    "پرداخت آنلاین فقط از مسیر سبد خرید انجام می‌شود.",
    "Online payments are placed through the cart.",
  ],
  CART_CHANGED: [
    "قیمت یا موجودی تغییر کرده است. گزینه را دوباره بررسی کن.",
    "Price or availability changed. Review the option again.",
  ],
  SUPPLIER_PRICE_CHANGED: [
    "قیمت این پلن به‌روزرسانی شد. صفحه را بررسی و دوباره تلاش کن.",
    "This plan’s price was updated. Review the page and try again.",
  ],
  QUOTE_ALREADY_USED: [
    "این استعلام قبلاً استفاده شده است. سبد خرید را دوباره بازبینی کن.",
    "This quote has already been used. Review your cart again.",
  ],
  PAYMENT_WINDOW_CLOSED: [
    "مهلت پرداخت به پایان رسیده است. خرید را دوباره آغاز کن.",
    "The payment window has closed. Start checkout again.",
  ],
  PAYMENT_INITIALIZING: [
    "در حال آماده‌سازی درگاه پرداخت هستیم. چند ثانیه بعد دوباره تلاش کن.",
    "Payment is being prepared. Please try again in a few seconds.",
  ],
  CART_SESSION_CHANGED: [
    "وضعیت سبد خرید تغییر کرده است. سبد را دوباره بازبینی کن.",
    "Your cart changed. Review your cart again.",
  ],
  INVOICE_LIMIT: [
    "تعداد فاکتورهای باز به سقف مجاز رسیده است. فاکتورهای قبلی را بپرداز یا لغو کن.",
    "You’ve reached the open invoice limit. Pay or cancel an earlier invoice.",
  ],
  MIXED_CURRENCY: [
    "امکان تسویه هم‌زمان اقلام با ارز متفاوت در یک فاکتور وجود ندارد.",
    "Items with different currencies cannot be checked out together.",
  ],
  INVITE_EMAIL_REQUIRED: [
    "برای این پلن باید ایمیل دریافت دعوت‌نامه را وارد کنی.",
    "Enter your invite email address for this plan.",
  ],
  SUPPLIER_INQUIRY_ONLY: [
    "این پلن فقط با هماهنگی پشتیبانی قابل ثبت است.",
    "This plan must be arranged with support.",
  ],
  NO_CURRENT_OFFER: [
    "این گزینه فعلاً موجود نیست.",
    "This option is currently unavailable.",
  ],
  PRICING_UNAVAILABLE: [
    "قیمت‌گذاری موقتاً در دسترس نیست. کمی بعد دوباره تلاش کن.",
    "Pricing is temporarily unavailable. Try again shortly.",
  ],
  INVOICE_EXPIRED: [
    "مهلت پرداخت این فاکتور تمام شده است. برای فاکتور تازه با پشتیبانی هماهنگ کن.",
    "This invoice has expired. Contact support for a new one.",
  ],
  INVOICE_NOT_PAYABLE: [
    "این فاکتور دیگر منتظر پرداخت نیست. وضعیت تازه‌اش را ببین.",
    "This invoice is no longer awaiting payment. Check its current status.",
  ],
  INVOICE_CLOSED: ["این فاکتور بسته شده است.", "This invoice is closed."],
  METHOD_UNAVAILABLE: [
    "این روش پرداخت فعلاً در دسترس نیست. روش دیگری را انتخاب کن.",
    "This payment method is currently unavailable. Choose another one.",
  ],
  INVALID_CELL_NUMBER: [
    "یک شماره موبایل معتبر با 09 وارد کن.",
    "Enter a valid mobile number starting with 09.",
  ],
  PAYMENT_GATEWAY_ERROR: [
    "درگاه پرداخت پاسخ نداد. کمی بعد دوباره تلاش کن یا روش دیگری را انتخاب کن.",
    "The payment gateway didn’t respond. Try again shortly or choose another method.",
  ],
  PAYMENT_INIT_FAILED: [
    "درگاه پرداخت آماده نشد. کمی بعد دوباره تلاش کن یا روش دیگری را انتخاب کن.",
    "The payment gateway couldn’t start. Try again shortly or choose another method.",
  ],
  INVALID_PAYMENT_AMOUNT: ["مبلغ پرداخت معتبر نیست.", "The payment amount is invalid."],
  RESELLER_DISABLED: [
    "شارژ کیف پول فعلاً غیرفعال است.",
    "Wallet top-ups are currently disabled.",
  ],
  CSRF_REJECTED: [
    "درخواست از این صفحه پذیرفته نشد. صفحه را تازه کن و دوباره تلاش کن.",
    "This request was blocked. Refresh the page and try again.",
  ],
  NO_FILE: ["فایل رسید را انتخاب کن.", "Choose a receipt file."],
  INVALID_FILE: [
    "فایل JPG، PNG، WebP، GIF یا PDF تا ۵ مگابایت انتخاب کن.",
    "Choose a JPG, PNG, WebP, GIF, or PDF file up to 5 MB.",
  ],
  BAD_FILE_TYPE: ["نوع فایل رسید معتبر نیست.", "The receipt file type is invalid."],
  UPLOAD_ERROR: [
    "بارگذاری نشد. نوع فایل و سقف ۵ مگابایت را بررسی کن.",
    "Upload failed. Check the file type and the 5 MB size limit.",
  ],
  BLU_REFERENCE_REQUIRED: [
    "شماره پیگیری بانک را وارد کن.",
    "Enter the bank tracking or reference number.",
  ],
  RECEIPT_LIMIT: [
    "به سقف ارسال رسید رسیده‌ای. با پشتیبانی تماس بگیر.",
    "You’ve reached the receipt upload limit. Contact support.",
  ],
  ORDER_CLOSED: ["مهلت پرداخت این سفارش تمام شده است.", "This order’s payment window has expired."],
  ORDER_NOT_REJECTABLE: [
    "این سفارش دیگر قابل رد نیست؛ از بخش تحویل یا بازپرداخت سفارش اقدام کن.",
    "This order can no longer be rejected; use the order's delivery or refund action.",
  ],
  TRANSACTION_CONFLICT: [
    "هم‌زمان تغییر دیگری ثبت شد. چند لحظه بعد دوباره تلاش کن.",
    "Another update happened at the same time. Please try again in a moment.",
  ],
  SERVICE_UNAVAILABLE: [
    "سرویس موقتاً شلوغ است. چند لحظه بعد دوباره تلاش کن.",
    "The service is busy right now. Please try again in a moment.",
  ],
  ALREADY_REVIEWED: [
    "رسید قبلاً بررسی شده است. وضعیت سفارش را ببین.",
    "The receipt was already reviewed. Check your order status.",
  ],
  ALREADY_PAID: [
    "این سفارش دیگر رسید نمی‌پذیرد. وضعیت سفارش را ببین.",
    "This order no longer accepts receipts. Check your order status.",
  ],
  CAPTCHA_INVALID: [
    "کد امنیتی تصویر درست نیست یا منقضی شده؛ دوباره تلاش کن.",
    "The verification code is incorrect or expired. Please try again.",
  ],
  CAPTCHA_UNAVAILABLE: [
    "سرویس کد امنیتی موقتاً شلوغ است؛ لحظاتی بعد تلاش کن.",
    "Verification service is temporarily busy. Try again shortly.",
  ],
  INSUFFICIENT_WALLET: [
    "موجودی کیف پول برای این پرداخت کافی نیست.",
    "Insufficient wallet balance for this payment.",
  ],
  ORDER_PAID_AT_GATEWAY: [
    "درگاه این پرداخت را موفق گزارش می‌کند؛ به‌جای لغو، «بررسی پرداخت در درگاه» را بزن.",
    "The gateway reports this payment as paid. Use the gateway payment check instead of cancelling.",
  ],
  RECEIPT_PENDING_REVIEW: [
    "این سفارش رسید در انتظار بررسی دارد؛ اول رسید را تأیید یا رد کن.",
    "This order has a receipt awaiting review. Approve or reject it first.",
  ],
  ORDER_NOT_PENDING: [
    "این سفارش در انتظار پرداخت نیست.",
    "This order is not waiting for payment.",
  ],
  CHECK_NOT_SUPPORTED: [
    "برای این سفارش جلسهٔ پرداخت درگاهی قابل استعلام وجود ندارد.",
    "This order has no gateway session that can be checked.",
  ],
  ORDER_NOT_PAID: [
    "تعویض فقط برای سفارش‌های پرداخت‌شده و تحویل‌شده ممکن است.",
    "Units can only be replaced on paid, delivered orders.",
  ],
  ORDER_NOT_REFUNDABLE: [
    "فقط سفارش پرداخت‌شده و تحویل‌شده از این بخش بازپرداخت می‌شود.",
    "Only paid, delivered orders can be refunded here.",
  ],
  USE_SNAPPPAY_ACTIONS: [
    "سفارش اسنپ‌پی را از بخش اسنپ‌پی (کاهش مبلغ یا لغو) برگردان.",
    "Refund SnappPay orders from the SnappPay actions.",
  ],
  SUPPLIER_LINE: [
    "اقلام تأمین‌کننده از بخش سفارش‌های تأمین‌کننده بازپرداخت می‌شوند.",
    "Supplier lines are refunded from the supplier order tools.",
  ],
  ITEM_ALREADY_REFUNDED: [
    "یکی از اقلام انتخاب‌شده قبلاً بازپرداخت شده است. صفحه را تازه کن.",
    "A selected line was already refunded. Reload the page.",
  ],
  NOTHING_TO_REFUND: ["اقلام انتخاب‌شده رایگان بوده‌اند.", "The selected lines were free."],
  REFUND_EXCEEDS_PAID: [
    "مبلغ بازپرداخت از مبلغ پرداخت‌شده بیشتر می‌شود.",
    "The refund would exceed the amount paid.",
  ],
  IDEMPOTENCY_KEY_REUSED: [
    "این درخواست قبلاً با مقدار دیگری ثبت شده است. صفحه را تازه کن و دوباره ثبت کن.",
    "This request was already submitted with different values. Refresh and try again.",
  ],
  PROTECTED_ACCOUNT: [
    "حساب‌های مدیر از این تغییر محافظت می‌شوند.",
    "Administrator accounts are protected from this change.",
  ],
  MIN_TOPUP_REQUIRED: [
    "مبلغ شارژ کمتر از حداقل مجاز است.",
    "Top-up amount is below the minimum limit.",
  ],
  TOPUP_NOT_CARD: [
    "این درخواست شارژ کارت‌به‌کارت نیست و رسید نمی‌پذیرد.",
    "This top-up is not a card transfer and does not accept receipts.",
  ],
  TOPUP_NOT_REVIEWABLE: [
    "فقط شارژ کارت‌به‌کارتی که رسیدش در انتظار بررسی است تأیید می‌شود.",
    "Only a card top-up with a receipt under review can be approved.",
  ],
  DISCOUNT_CODE_EXHAUSTED: [
    "ظرفیت استفاده از این کد تخفیف به پایان رسیده است.",
    "This discount code has reached its usage limit.",
  ],
  DISCOUNT_CODE_USED: [
    "شما قبلاً به سقف مجاز از این کد تخفیف استفاده کرده‌اید.",
    "You have already used this discount code.",
  ],
  DISCOUNT_CODE_EXISTS: [
    "کد تخفیفی با این نام از قبل ثبت شده است.",
    "A discount code with this code already exists.",
  ],
  SNAPPPAY_NOT_ELIGIBLE: [
    "پرداخت اقساطی اسنپ‌پی برای این مبلغ در دسترس نیست.",
    "Snapp! Pay installment is not eligible for this order.",
  ],
  SNAPPPAY_UPDATE_INVALID: [
    "امکان ویرایش سفارش اسنپ‌پی با این مبلغ یا اقلام وجود ندارد.",
    "Cannot update Snapp! Pay order with the selected items or amount.",
  ],
  SNAPPPAY_CANCEL_FAILED: [
    "لغو سفارش در اسنپ‌پی انجام نشد.",
    "Failed to cancel the order on Snapp! Pay.",
  ],
};

export function apiErrorMessage(
  error: unknown,
  locale: Locale,
  fallback: string,
  form?: "login" | "signup",
) {
  if (!(error instanceof ApiError) || !error.code) return fallback;
  if (error.code === "FX_QUOTE_CHANGED") return locale === "fa"
    ? "نرخ یا مبلغ تغییر کرده است. صفحه را تازه کنید و مبلغ نهایی را دوباره بررسی کنید."
    : "Refresh the page and review the new exchange rate and total.";
  let code = error.code;
  if (form === "login" && code === "UNAUTHORIZED") code = "INVALID_CREDENTIALS";
  if (form === "signup" && code === "CONFLICT") code = "ACCOUNT_CONFLICT";
  return Object.hasOwn(messages, code) ? messages[code][locale === "fa" ? 0 : 1] : fallback;
}
