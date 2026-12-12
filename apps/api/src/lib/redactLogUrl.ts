/** Redacts query parameters that carry one-time or invoice access tokens before HTTP access logging. */
export function redactLogUrl(rawUrl: string | undefined): string {
  if (!rawUrl) return "-";
  return rawUrl.replace(/([?&](?:t|token)=)([^&#]*)/gi, "$1[REDACTED]");
}
