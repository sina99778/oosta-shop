"use client";

// Fire-and-forget page-view beacon for the first-party analytics shown in the
// admin's Telegram bot. No cookies, nothing stored client-side; admin pages are
// skipped here and re-filtered server-side.

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { assetUrl } from "@/lib/api";
import { isGaTrackablePath } from "@/lib/google-analytics";

export function Track() {
  const pathname = usePathname();

  useEffect(() => {
    if (!pathname || (!isGaTrackablePath(pathname) && !/^\/(?:en|fa)\/support\/?$/.test(pathname)))
      return;
    fetch(assetUrl("/track"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: pathname }),
      credentials: "omit",
      keepalive: true,
    }).catch(() => {});
  }, [pathname]);

  return null;
}
