// Runtime AI model selection (persisted in the DB; env stays the default).
import type { Telegraf } from "telegraf";
import {
  IMAGE_MODELS,
  TEXT_MODELS,
  getAgentModels,
  setAgentImageModel,
  setAgentTextModel,
} from "../lib/agentPrefs";
import { isOpenRouterEnabled } from "../lib/openrouter";
import { errorText } from "./format";
import { cb, esc, nav, show, toast, type Screen } from "./ui";

const back: [string, string] = ["سیستم", "desk:system"];

// One screen per kind; the active model is marked. callback data carries the
// index (kept short — Telegram caps callback_data at 64 bytes).
async function modelScreen(kind: "t" | "i", note?: string): Promise<Screen> {
  const current = await getAgentModels();
  const active = kind === "t" ? current.text : current.image;
  const list = kind === "t" ? TEXT_MODELS : IMAGE_MODELS;
  return {
    text: [
      ...(note ? [note, ""] : []),
      kind === "t" ? "🧠 <b>مدل متن</b> (دستورها، توضیحات، بلاگ)" : "🎨 <b>مدل ساخت تصویر</b>",
      "فعلی: <code>" + esc(active) + "</code>",
      "",
      "<i>برای یک دستور تکی هم می‌شود مدل را نام برد، مثلاً «با کلود توضیحات محصول X را بنویس».</i>",
    ].join("\n"),
    rows: [
      ...list.map((m, i) => [
        cb(`${m.slug === active ? "✅ " : ""}${m.label} · ${m.price}`, `mdl_${kind}_${i}`),
      ]),
      [
        cb(
          kind === "t" ? "🎨 مدل‌های تصویر" : "🧠 مدل‌های متن",
          kind === "t" ? "models_i" : "models",
        ),
      ],
      nav(back),
    ],
  };
}

export function registerModels(bot: Telegraf) {
  bot.action(["models", "models_i"], async (ctx) => {
    await toast(ctx);
    if (!isOpenRouterEnabled()) {
      await show(ctx, {
        text: "🧠 انتخاب مدل فقط با OPENROUTER_API_KEY فعال است. الان دستیار مستقیم روی Gemini کار می‌کند.",
        rows: [nav(back)],
      });
      return;
    }
    await show(
      ctx,
      await modelScreen(
        ctx.callbackQuery && "data" in ctx.callbackQuery && ctx.callbackQuery.data === "models_i"
          ? "i"
          : "t",
      ),
    );
  });

  bot.action(/^mdl_([ti])_(\d+)$/, async (ctx) => {
    const kind = ctx.match[1] as "t" | "i";
    const list = kind === "t" ? TEXT_MODELS : IMAGE_MODELS;
    const model = list[Number(ctx.match[2])];
    if (!model) {
      await toast(ctx, "این مدل در فهرست نیست.");
      return;
    }
    try {
      await (kind === "t" ? setAgentTextModel(model.slug) : setAgentImageModel(model.slug));
      await toast(ctx, "✅ " + model.label);
      await show(ctx, await modelScreen(kind));
    } catch (error) {
      await toast(ctx, "انجام نشد.");
      await show(ctx, await modelScreen(kind, "⚠️ " + esc(errorText(error))));
    }
  });
}
