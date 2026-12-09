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
};

export function apiErrorMessage(
  error: unknown,
  locale: Locale,
  fallback: string,
  form?: "login" | "signup",
) {
  if (!(error instanceof ApiError) || !error.code) return fallback;
  let code = error.code;
  if (form === "login" && code === "UNAUTHORIZED") code = "INVALID_CREDENTIALS";
  if (form === "signup" && code === "CONFLICT") code = "ACCOUNT_CONFLICT";
  return Object.hasOwn(messages, code) ? messages[code][locale === "fa" ? 0 : 1] : fallback;
}
