"use client";

import { usePathname } from "next/navigation";
import "./globals.css";

// Last-resort boundary for errors thrown by the locale layout itself (header, footer,
// settings). It replaces the root layout, so it renders its own html and body.
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  const fa = !usePathname()?.startsWith("/en");
  return (
    <html lang={fa ? "fa" : "en"} dir={fa ? "rtl" : "ltr"}>
      <body className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background p-6 text-center text-foreground">
        <h1 className="text-2xl font-bold">{fa ? "خطایی رخ داد." : "Something went wrong."}</h1>
        <p role="alert" className="max-w-md text-muted">
          {fa
            ? "فروشگاه موقتاً در دسترس نیست. دوباره تلاش کن؛ اگر ادامه داشت به پشتیبانی خبر بده."
            : "The store is temporarily unavailable. Please try again, and tell support if it keeps happening."}
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          <button
            type="button"
            className="oosta-button inline-flex min-h-11 items-center px-5"
            onClick={() => retry()}
          >
            {fa ? "تلاش دوباره" : "Try again"}
          </button>
          <a
            href={fa ? "/fa" : "/en"}
            className="oosta-button inline-flex min-h-11 items-center px-5"
            data-button-variant="ghost"
          >
            {fa ? "صفحهٔ اصلی" : "Home"}
          </a>
        </div>
      </body>
    </html>
  );
}
