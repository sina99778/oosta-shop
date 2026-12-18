export const PRODUCT_REDIRECTS = { deepseek: "deepseek-api", qwen: "qwen-api", "muse-ai": "muse-ai-api" } as const;
export const NOINDEX_PRODUCTS = new Set(["snapppay-test"]);
export const CATALOG_PAGE_SIZE = 12;
export const AI_CATEGORY_PATH = "/products?category=ai-tools";

export function searchDestination(term: string) {
  const key = term.trim().replace(/ي/g,"ی").replace(/ك/g,"ک").replace(/[\s‌]+/g,"");
  if (/^(?:خرید)?(?:اکانت|اشتراک|ابزارهای?)?هوشمصنوعی$/.test(key)) return AI_CATEGORY_PATH;
  if (/^پرداختارزی(?:سایتهایخارجی)?$/.test(key)) return "/currency-payment";
  return null;
}

// These catalog entries share the same short summary. Explicit CMS metadata wins.
export const API_PLAN_DESCRIPTIONS = new Map([
  ["cursor-api", "برای خرید اعتبار Cursor API، سهمیه و مدت اعتبار پلن‌ها را مقایسه کنید. اگر برای خود ویرایشگر اشتراک می‌خواهید، صفحهٔ Cursor را ببینید."],
  ["freepik-api", "قیمت و شرایط خرید Freepik / Magnific API برای اتصال ابزارهای گرافیکی به برنامه را ببینید و سهمیهٔ هر پلن را با نیاز پروژه مقایسه کنید."],
  ["muse-ai-api", "پلن‌های Muse AI API را از نظر هزینه، سهمیه و زمان اعتبار بررسی کنید و پیش از سفارش، روش دریافت دسترسی را در مشخصات پلن بخوانید."],
  ["qwen-api", "برای استفاده از Qwen API در برنامهٔ خود، قیمت دسترسی و مدت اعتبار پلن‌ها را ببینید و سهمیهٔ مناسب حجم درخواست‌هایتان را انتخاب کنید."],
  ["deepseek-api", "برای اتصال DeepSeek API به برنامه یا گردش‌کار خود، مبلغ اعتبار، مدت استفاده و روش تحویل هر پلن را در اوستا مقایسه کنید."],
  ["claude-api", "قیمت و سهمیهٔ پلن‌های Claude API برای اتصال کلود به برنامه را بررسی کنید. برای استفاده از چت‌بات، گزینه‌های اشتراک Claude را هم ببینید."],
  ["grok-api", "برای خرید Grok API، شرایط دریافت دسترسی و اعتبار هر پلن را بررسی کنید. اشتراک چت Grok و دسترسی برنامه‌نویسی کاربردهای متفاوتی دارند."],
]);

export const PRODUCT_API_PAIRS: Readonly<Record<string, string>> = {
  claude: "claude-api",
  cursor: "cursor-api",
  grok: "grok-api",
  freepik: "freepik-api",
};

// Public slugs, checked against the published catalog before rendering links.
export const ARTICLE_PRODUCTS: Readonly<Record<string, readonly string[]>> = {
  "oosta-plan-cost": ["chatgpt", "gemini"],
  "oosta-order-delivery": ["chatgpt", "gemini"],
  "gpt-6-3-astra-vs-gemini-4-claude-fable-5-2": ["chatgpt", "gemini", "claude"],
  "deep-research-chatgpt-gemini-perplexity-claude": ["chatgpt", "gemini", "perplexity", "claude"],
  "notebooklm-gemini-notebook-guide": ["gemini"],
  "gemini-4-vs-gpt-6-2-sol-claude-opus-5-5": ["gemini", "chatgpt", "claude"],
  "elevenlabs-persian-voice-guide": ["elevenlabs"],
  "canva-capcut-freepik-content-tools": ["canva", "capcut", "freepik"],
  "buy-chatgpt-plus-iran": ["chatgpt"],
  "claude-pro-vs-api": ["claude", "claude-api"],
  "github-student-developer-pack": ["github-education"],
  "persian-prompting-guide": ["chatgpt", "claude"],
  "chatgpt-vs-claude-vs-gemini": ["chatgpt", "claude", "gemini"],
  "dedicated-vs-shared-ai-accounts": ["chatgpt", "gemini"],
  "cursor-vs-claude-code-vs-copilot": ["cursor", "claude"],
  "google-ai-pro-ultra-worth-it": ["gemini"],
  "ai-video-generators-veo-kling-runway": ["veo", "kling", "runway"],
  "spotify-premium-iran": ["spotify"],
};
