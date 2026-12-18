// Server-side helpers for SEO (metadata, JSON-LD, sitemap, robots).

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

// Server-side fetches must go straight to the API container over the Docker
// network (API_INTERNAL_URL=http://api:4000) — NEVER through the public domain.
// Routing them via the CDN hairpins web -> internet -> CDN edge -> same VPS; if
// the edge is slow or blocks the server's IP, every page render hangs and the
// whole site 504s.
const INTERNAL_API = process.env.API_INTERNAL_URL || API;

// Public site origin, derived from the dedicated web URL env, or API URL (…/api → …).
export function siteUrl(): string {
  const webUrl = process.env.NEXT_PUBLIC_WEB_URL || process.env.WEB_BASE_URL;
  if (webUrl) return webUrl.replace(/\/$/, "");

  const base = API.replace(/\/api\/?$/, "");
  return base || "http://localhost:3000";
}

// Public API origin — for URLs that ship to the BROWSER (og:image, <img src>).
export function apiOrigin(): string {
  return API;
}

// Cached by default (Next data cache, refreshed in the background every
// `revalidateSeconds`) so repeat page renders cost ~0 API round-trips.
// Pass 0 to bypass the cache (rarely needed — e.g. the sitemap).
export async function fetchJson<T>(
  path: string,
  revalidateSeconds = 60,
  required = false,
): Promise<T | null> {
  const secret = process.env.INTERNAL_RENDER_SECRET?.trim();
  const runFetch = () =>
    fetch(`${INTERNAL_API}${path}`, {
      ...(secret ? { headers: { "X-Internal-Render": secret } } : {}),
      ...(revalidateSeconds > 0
        ? { next: { revalidate: revalidateSeconds } }
        : { cache: "no-store" as const }),
      signal: AbortSignal.timeout(10000),
    });

  try {
    // Hard cap: a slow/unreachable API degrades the page (defaults render)
    // instead of hanging the request until the gateway times out.
    let res = await runFetch();
    if (res.status === 429) {
      const retryAfter = Number(res.headers.get("retry-after"));
      const delayMs =
        Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 1500) : 400;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      res = await runFetch();
    }
    if (res.status === 404) return null;
    if (!res.ok) {
      if (required) throw new Error("The store is temporarily unavailable");
      return null;
    }
    return (await res.json()) as T;
  } catch (error) {
    if (required) throw error;
    return null;
  }
}
