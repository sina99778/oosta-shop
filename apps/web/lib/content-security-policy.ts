// Per-request Content-Security-Policy for storefront HTML.
//
// Scripts are limited to this origin, Google Analytics and inline scripts that carry the
// request nonce (Next.js framework scripts and the theme bootstrap). Network calls are
// limited to this origin, the configured API origin and Google Analytics, so an injected
// script cannot post account or order data to another host.

const GA_SCRIPT = "https://www.googletagmanager.com";
const GA_CONNECT = [
  "https://www.googletagmanager.com",
  "https://*.google-analytics.com",
  "https://*.analytics.google.com",
];
const VIDEO_FRAMES = ["https://www.youtube.com", "https://www.aparat.com"];

function originOf(value: string | undefined): string | null {
  if (!value || !/^https?:\/\//i.test(value)) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

export function buildContentSecurityPolicy({
  nonce,
  apiUrl,
  development = false,
}: {
  nonce: string;
  apiUrl?: string;
  development?: boolean;
}): string {
  const api = originOf(apiUrl);
  const connect = ["'self'", ...(api ? [api] : []), ...GA_CONNECT];
  // Next.js dev tooling needs eval and a websocket for HMR; production never does.
  if (development) connect.push("ws:", "wss:");
  const script = [
    "'self'",
    `'nonce-${nonce}'`,
    "'strict-dynamic'",
    GA_SCRIPT,
    ...(development ? ["'unsafe-eval'"] : []),
  ];
  const directives: Array<[string, string[]]> = [
    ["default-src", ["'self'"]],
    ["script-src", script],
    // React style attributes and the admin theme override need inline styles.
    ["style-src", ["'self'", "'unsafe-inline'"]],
    // Blog posts may embed https images; data/blob cover previews and QR codes.
    ["img-src", ["'self'", "data:", "blob:", "https:"]],
    ["font-src", ["'self'", "data:"]],
    ["connect-src", connect],
    ["media-src", ["'self'", "https:"]],
    ["frame-src", VIDEO_FRAMES],
    ["form-action", ["'self'"]],
    ["frame-ancestors", ["'none'"]],
    ["base-uri", ["'self'"]],
    ["object-src", ["'none'"]],
    ["worker-src", ["'self'", "blob:"]],
    ["manifest-src", ["'self'"]],
  ];
  const policy = directives.map(([name, values]) => `${name} ${values.join(" ")}`);
  if (!development) policy.push("upgrade-insecure-requests");
  return policy.join("; ");
}

export const PERMISSIONS_POLICY =
  "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()";
