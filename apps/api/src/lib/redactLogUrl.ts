// Masks query values that identify a payment, an invoice link or a person before a
// URL (request line or Referer) reaches the HTTP access log. Parameter names stay
// visible so the log still shows which route and flow was hit.

// Query names masked on every path (compared case-insensitively).
const SENSITIVE_KEYS = new Set(
  [
    "t",
    "token",
    "authority",
    "paymenttoken",
    "transactionid",
    "ticket",
    "trackingcode",
    "refnum",
    "refid",
    "rrn",
    "reference",
    "sign",
    "signature",
    "hash",
    "card",
    "cardnumber",
    "mobile",
    "phone",
    "email",
    "code",
  ].map((key) => key.toLowerCase()),
);

// Gateway return and callback paths: every value there is masked.
const PAYMENT_PATH = /(^|\/)payments\//i;

export function redactLogUrl(rawUrl: string | undefined): string {
  if (!rawUrl) return "-";
  const queryStart = rawUrl.indexOf("?");
  if (queryStart < 0) return rawUrl;
  const hashStart = rawUrl.indexOf("#", queryStart);
  const base = rawUrl.slice(0, queryStart);
  const query = rawUrl.slice(queryStart + 1, hashStart < 0 ? undefined : hashStart);
  const fragment = hashStart < 0 ? "" : rawUrl.slice(hashStart);
  const pathOnly = base.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, "");
  const maskAll = PAYMENT_PATH.test(pathOnly);
  const masked = query
    .split("&")
    .map((pair) => {
      const equals = pair.indexOf("=");
      if (equals < 0) return pair;
      const name = pair.slice(0, equals);
      let key = name;
      try {
        key = decodeURIComponent(name);
      } catch {
        // A malformed name is kept as written and checked as is.
      }
      return maskAll || SENSITIVE_KEYS.has(key.toLowerCase()) ? `${name}=[REDACTED]` : pair;
    })
    .join("&");
  return `${base}?${masked}${fragment}`;
}
