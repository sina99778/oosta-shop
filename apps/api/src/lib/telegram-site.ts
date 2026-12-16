import { env } from "../config/env";

// Public storefront links in bot messages follow WEB_BASE_URL. Telegram refuses
// URL buttons that point at http:// or localhost, so a local development value
// falls back to the production storefront instead of breaking every reply.
const PRODUCTION = "https://oostaai.store";

/**
 * Public storefront URL. With a campaign, the link carries utm tags so visits
 * that came from the bot are visible in the site's analytics.
 */
export function siteUrl(path: string, campaign?: string): string {
  let base: URL;
  try {
    base = new URL(env.WEB_BASE_URL);
  } catch {
    base = new URL(PRODUCTION);
  }
  if (base.protocol !== "https:" || /^(localhost|127\.|\[::1\])/.test(base.hostname))
    base = new URL(PRODUCTION);
  const url = new URL(path, base);
  if (campaign) {
    url.searchParams.set("utm_source", "telegram");
    url.searchParams.set("utm_medium", "bot");
    url.searchParams.set("utm_campaign", campaign);
  }
  return url.href;
}
