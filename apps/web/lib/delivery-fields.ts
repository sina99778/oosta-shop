// Only split the exact labels emitted by the adapter. Keep unknown lines and duplicates intact.
export function splitDeliveryFields(text?: string | null) {
  let key = "",
    recovery = "";
  const notes = (text ?? "")
    .split(/\r?\n/)
    .filter((line) => {
      const secret = line.match(/^کلید تأیید دومرحله‌ای \(2FA\): ([A-Z2-7 -]{16,}=*)$/i);
      if (!key && secret) {
        key = secret[1];
        return false;
      }
      const mail = line.match(/^ایمیل بازیابی: ([^\s@]+@[^\s@]+)$/);
      if (!recovery && mail) {
        recovery = mail[1];
        return false;
      }
      return true;
    })
    .join("\n")
    .trim();
  return { key, recovery, notes };
}
