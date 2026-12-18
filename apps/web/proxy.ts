// Locale routing and per-request security headers (Next.js Proxy).
// Paths without a locale prefix permanently redirect to the default locale (Persian);
// localized HTML gets a nonce-based Content-Security-Policy.

import { NextResponse, type NextRequest } from "next/server";

import { buildContentSecurityPolicy, PERMISSIONS_POLICY } from "@/lib/content-security-policy";
import { defaultLocale, locales } from "@/lib/i18n";

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const hasLocale = locales.some(
    (locale) => pathname === `/${locale}` || pathname.startsWith(`/${locale}/`),
  );
  if (!hasLocale) {
    request.nextUrl.pathname =
      pathname === "/" ? `/${defaultLocale}` : `/${defaultLocale}${pathname}`;
    // The locale prefix is a stable canonical move, not a temporary one.
    return NextResponse.redirect(request.nextUrl, 308);
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const policy = buildContentSecurityPolicy({
    nonce,
    apiUrl: process.env.NEXT_PUBLIC_API_URL,
    development: process.env.NODE_ENV === "development",
  });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", policy);
  response.headers.set("Permissions-Policy", PERMISSIONS_POLICY);
  return response;
}

export const config = {
  // Skip Next internals, API, any file with an extension (static assets) and router
  // prefetches, which are not documents.
  matcher: [
    {
      source: "/((?!_next|api|.*\\..*).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
