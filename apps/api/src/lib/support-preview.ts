// No subject, attachment, or customer text. Reject the entire staff reply before
// shortening it so the beginning of a credential can never survive a cut.
export const privateReply = "برای حفظ حریم خصوصی، پاسخ را در صفحهٔ تیکت بخوانید.";

export function supportPreview(body: string): string {
  const clean = body.normalize("NFKC").replace(/\s+/gu, " ").trim();
  const compact = clean
    .replace(/[\s\u200c\u0640\p{M}]/gu, "")
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک");
  if (
    !/[آ-ی]/u.test(clean) ||
    /[^ء-غف-يپچژگکیآۀؤئأإ‌ ،.؟!؛«»()…]/u.test(clean) ||
    /رمز|گذرواژ|پسورد|کلمهگذر|نامخانوادگی|نامشما|تاریختولد|مدرک|شناسنامه|واریز|شمارهملی|کد|کلید|توکن|محرمانه|شماره|کارت|شبا|ایمیل|رایانامه|تلفن|موبایل|نشانی|آدرس|لینک|نامکاربری|شناسه|کلمهعبور|حساببانکی|پیوست|پلاک|خیابان|کوچه|مبلغ|تومان|ریال|بازیابی|دومرحله|ورود|خصوصی|پشتیبانگیری/u.test(
      compact,
    )
  )
    return privateReply;
  if (clean.length <= 145) return clean;
  const start = clean.slice(0, 144);
  return start.slice(0, start.lastIndexOf(" ") > 85 ? start.lastIndexOf(" ") : 144) + "…";
}
