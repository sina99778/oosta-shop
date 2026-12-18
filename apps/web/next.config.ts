import path from "node:path";
import type { NextConfig } from "next";
import { PRODUCT_REDIRECTS } from "./lib/catalog-editorial";
import { siteInfoSlugs } from "./lib/site-policies";

const nextConfig: NextConfig = {
  // Produce a self-contained server bundle for Docker.
  output: "standalone",
  // Trace workspace dependencies from the monorepo root so the bundle is complete.
  outputFileTracingRoot: path.join(__dirname, "../../"),
  poweredByHeader: false,
  // Keep the search identity URLs stable even if the underlying artwork moves.
  async rewrites() {
    return [
      { source: "/brand/oosta-icon-96.png", destination: "/brand/oosta-email-mark-96.png" },
      { source: "/brand/oosta-logo-640.png", destination: "/brand/oosta-ai.png" },
    ];
  },
  async redirects() {
    return [
      ...Object.entries({
        aboutus: "about",
        "contact-us": "contact",
        "return-policy": "return-policy",
      }).flatMap(([from, to]) => [
        { source: "/" + from, destination: "/fa/p/" + to, permanent: true },
        { source: "/:locale(en|fa)/" + from, destination: "/:locale/p/" + to, permanent: true },
      ]),
      { source: "/how-to-chatgpt", destination: "/fa/blog/buy-chatgpt-plus-iran", permanent: true },
      { source: "/:locale(en|fa)/how-to-chatgpt", destination: "/fa/blog/buy-chatgpt-plus-iran", permanent: true },
      ...Object.entries(PRODUCT_REDIRECTS).map(([from, to]) => ({
        source: `/:locale(en|fa)/products/${from}`,
        destination: `/:locale/products/${to}`,
        permanent: true,
      })),
      ...siteInfoSlugs.map((slug) => ({
        source: `/:locale(en|fa)/${slug}`,
        destination: `/:locale/p/${slug}`,
        permanent: true,
      })),
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          // Same policy as the API; HTML was previously served without it.
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Content-Security-Policy",
            // Baseline for every response; localized HTML also gets the full nonce-based
            // policy from proxy.ts (browsers enforce the intersection).
            value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
          },
        ],
      },
      {
        source: "/:locale(en|fa)/:recovery(forgot-password|reset-password)",
        headers: [
          { key: "Cache-Control", value: "private, no-store" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
      {
        source: "/:locale(en|fa)/invoice/:path*",
        headers: [
          { key: "Cache-Control", value: "private, no-store" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
};

export default nextConfig;
