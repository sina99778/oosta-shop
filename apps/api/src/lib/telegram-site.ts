import { env } from "../config/env";

// Public storefront links in bot messages follow WEB_BASE_URL. Telegram refuses
// URL buttons that point at http:// or localhost, so a local development value
// falls back to the production storefront instead of breaking every reply.
const PRODUCTION = "https://oostaai.store";

export function siteUrl(path: string): string {
  let base: URL;
  try {
    base = new URL(env.WEB_BASE_URL);
  } catch {
    base = new URL(PRODUCTION);
  }
  if (base.protocol !== "https:" || /^(localhost|127\.|\[::1\])/.test(base.hostname))
    base = new URL(PRODUCTION);
  return new URL(path, base).href;
}
