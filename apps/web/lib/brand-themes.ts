import type { ProductType } from "./types";

export type BrandTheme = {
  from: string;
  mid: string;
  to: string;
  glow: string;
};

const BRAND_THEMES: ReadonlyArray<[string, BrandTheme]> = [
  ["chatgpt", { from: "#0a3b32", mid: "#10a37f", to: "#6ee7c8", glow: "#10a37f" }],
  ["codex", { from: "#0a3b32", mid: "#10a37f", to: "#6ee7c8", glow: "#10a37f" }],
  ["gemini", { from: "#142a6b", mid: "#3b82f6", to: "#a855f7", glow: "#60a5fa" }],
  ["antigravity", { from: "#142a6b", mid: "#3b82f6", to: "#a855f7", glow: "#60a5fa" }],
  ["claude", { from: "#5b2614", mid: "#d97757", to: "#f3b89b", glow: "#d97757" }],
  ["grok", { from: "#0c1320", mid: "#334155", to: "#94a3b8", glow: "#94a3b8" }],
  ["copilot", { from: "#0f335c", mid: "#0ea5e9", to: "#67e8f9", glow: "#38bdf8" }],
  ["cursor", { from: "#0f172a", mid: "#3730a3", to: "#38bdf8", glow: "#6366f1" }],
  ["canva", { from: "#0e4d64", mid: "#06b6d4", to: "#8b5cf6", glow: "#22d3ee" }],
  ["capcut", { from: "#0b2f30", mid: "#0f766e", to: "#5eead4", glow: "#2dd4bf" }],
  ["figma", { from: "#3b1544", mid: "#a259ff", to: "#f24e1e", glow: "#a259ff" }],
  ["framer", { from: "#0d2554", mid: "#0066ff", to: "#60a5fa", glow: "#3b82f6" }],
  ["youtube", { from: "#450a0a", mid: "#b91c1c", to: "#f87171", glow: "#ef4444" }],
  ["vidiq", { from: "#450a0a", mid: "#b91c1c", to: "#f87171", glow: "#ef4444" }],
  ["spotify", { from: "#052e16", mid: "#15803d", to: "#4ade80", glow: "#22c55e" }],
  ["apple-music", { from: "#4c0d20", mid: "#e11d48", to: "#fb7185", glow: "#f43f5e" }],
  ["discord", { from: "#1e215d", mid: "#5865f2", to: "#a5b4fc", glow: "#5865f2" }],
  ["microsoft-365", { from: "#142c5c", mid: "#2563eb", to: "#fb923c", glow: "#3b82f6" }],
  ["microsoft-office", { from: "#142c5c", mid: "#2563eb", to: "#fb923c", glow: "#3b82f6" }],
  ["windows", { from: "#0c2d5c", mid: "#0284c7", to: "#7dd3fc", glow: "#38bdf8" }],
  ["notion", { from: "#141923", mid: "#334155", to: "#cbd5e1", glow: "#94a3b8" }],
  ["linkedin", { from: "#0a2a4d", mid: "#0a66c2", to: "#60a5fa", glow: "#3b82f6" }],
  ["zoom", { from: "#0c2f63", mid: "#2d8cff", to: "#93c5fd", glow: "#3b82f6" }],
  ["grammarly", { from: "#093b2e", mid: "#15c39a", to: "#86efac", glow: "#15c39a" }],
  ["duolingo", { from: "#143d0e", mid: "#58cc02", to: "#bef264", glow: "#84cc16" }],
  ["udemy", { from: "#2e1054", mid: "#a435f0", to: "#d8b4fe", glow: "#a855f7" }],
  ["jetbrains", { from: "#4a0e36", mid: "#e11d48", to: "#fb923c", glow: "#f43f5e" }],
  ["nord", { from: "#0f2454", mid: "#4687ff", to: "#93c5fd", glow: "#60a5fa" }],
  ["express", { from: "#4c0f19", mid: "#da3940", to: "#fda4af", glow: "#ef4444" }],
  ["icloud", { from: "#0f3159", mid: "#0ea5e9", to: "#bae6fd", glow: "#38bdf8" }],
  ["runway", { from: "#111827", mid: "#0d9488", to: "#99f6e4", glow: "#2dd4bf" }],
  ["elevenlabs", { from: "#181c28", mid: "#475569", to: "#e2e8f0", glow: "#cbd5e1" }],
  ["suno", { from: "#451408", mid: "#ea580c", to: "#fbbf24", glow: "#f59e0b" }],
  ["freepik", { from: "#0c2c5e", mid: "#2563eb", to: "#60a5fa", glow: "#3b82f6" }],
  ["picsart", { from: "#4c0c49", mid: "#c026d3", to: "#f472b6", glow: "#e879f9" }],
  ["replit", { from: "#4a1d0a", mid: "#ea580c", to: "#fdba74", glow: "#f97316" }],
  ["lovable", { from: "#4c1036", mid: "#ec4899", to: "#8b5cf6", glow: "#ec4899" }],
  ["n8n", { from: "#4c1122", mid: "#ea4b71", to: "#fda4af", glow: "#ea4b71" }],
  ["railway", { from: "#1e1038", mid: "#7c3aed", to: "#c4b5fd", glow: "#8b5cf6" }],
  ["resend", { from: "#0d1522", mid: "#334155", to: "#cbd5e1", glow: "#94a3b8" }],
  ["linear", { from: "#171a3a", mid: "#5e6ad2", to: "#a5b4fc", glow: "#6366f1" }],
  ["genspark", { from: "#1e1b4b", mid: "#6366f1", to: "#38bdf8", glow: "#818cf8" }],
  ["krea", { from: "#1c1444", mid: "#7c3aed", to: "#38bdf8", glow: "#a78bfa" }],
  ["wink", { from: "#501233", mid: "#ec4899", to: "#fda4af", glow: "#f472b6" }],
  ["pdf2go", { from: "#4a1414", mid: "#dc2626", to: "#fca5a5", glow: "#ef4444" }],
  ["textexpander", { from: "#0e3447", mid: "#0284c7", to: "#7dd3fc", glow: "#38bdf8" }],
  ["sentry", { from: "#2e1042", mid: "#6c5fc7", to: "#c4b5fd", glow: "#8b5cf6" }],
  ["openrouter", { from: "#112233", mid: "#1d7a8c", to: "#7de5c6", glow: "#36b9c6" }],
  ["manus", { from: "#0d2f3b", mid: "#14b8a6", to: "#99f6e4", glow: "#2dd4bf" }],
  ["customer-io", { from: "#0a352c", mid: "#10b981", to: "#86efac", glow: "#34d399" }],
  ["muse", { from: "#152548", mid: "#3b82f6", to: "#5eead4", glow: "#38bdf8" }],
  ["adobe", { from: "#4d0b14", mid: "#dc2626", to: "#fb7185", glow: "#ef4444" }],
  ["perplexity", { from: "#0b333c", mid: "#20808d", to: "#7de5d8", glow: "#20b2aa" }],
  ["heygen", { from: "#23154b", mid: "#6366f1", to: "#a78bfa", glow: "#818cf8" }],
  ["kling", { from: "#23154b", mid: "#6366f1", to: "#a78bfa", glow: "#818cf8" }],
  ["gamma", { from: "#23154b", mid: "#6366f1", to: "#a78bfa", glow: "#818cf8" }],
];

const FALLBACK_THEMES: Record<ProductType, BrandTheme> = {
  LICENSE: { from: "#122b4d", mid: "#2563eb", to: "#38bdf8", glow: "#38bdf8" },
  GIFTCARD: { from: "#4a2810", mid: "#b45309", to: "#fbbf24", glow: "#f59e0b" },
  ACCOUNT: { from: "#10243a", mid: "#176c80", to: "#36b9c6", glow: "#36b9c6" },
};

/** Resolve the gradient and glow palette for a storefront product card. */
export function brandThemeFor(product: { slug: string; type: ProductType }): BrandTheme {
  const slug = product.slug.toLowerCase();
  const matched = BRAND_THEMES.find(([key]) => slug.includes(key));
  if (matched) return matched[1];
  return FALLBACK_THEMES[product.type] ?? FALLBACK_THEMES.ACCOUNT;
}
