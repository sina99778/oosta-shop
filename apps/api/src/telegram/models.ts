// Runtime AI model selection (persisted in the DB; env stays the default).
import { Markup, type Telegraf } from "telegraf";
import {
  IMAGE_MODELS,
  TEXT_MODELS,
  getAgentModels,
  setAgentImageModel,
  setAgentTextModel,
} from "../lib/agentPrefs";
import { isOpenRouterEnabled } from "../lib/openrouter";
import { errorText } from "./format";
import { mainMenu } from "./menus";

// One row per model; the active one is marked. callback data carries the index
// (kept short — Telegram caps callback_data at 64 bytes).
function modelKeyboard(kind: "t" | "i", current: string) {
  const list = kind === "t" ? TEXT_MODELS : IMAGE_MODELS;
  return Markup.inlineKeyboard(
    list.map((m, i) => [
      Markup.button.callback(
        `${m.slug === current ? "✅ " : ""}${m.label} — ${m.price}`,
        `mdl_${kind}_${i}`,
      ),
    ]),
  );
}

export function registerModels(bot: Telegraf) {
  bot.action("models", async (ctx) => {
    await ctx.answerCbQuery();
    if (!isOpenRouterEnabled()) {
      await ctx.reply(
        "🧠 انتخاب مدل فقط با OPENROUTER_API_KEY فعال است (الان ایجنت روی Gemini مستقیم کار می‌کند).",
        mainMenu(),
      );
      return;
    }
    const current = await getAgentModels();
    await ctx.reply(
      `🧠 مدل متن (دستورات، توضیحات، بلاگ):\nفعلی: ${current.text}`,
      modelKeyboard("t", current.text),
    );
    await ctx.reply(`🎨 مدل تولید عکس:\nفعلی: ${current.image}`, modelKeyboard("i", current.image));
    await ctx.reply(
      "نکته: برای یک دستورِ تکی هم می‌توانی مدل را عوض کنی — مثلاً «با کلود توضیحات محصول X را بنویس» یا «این عکس را با جی‌پی‌تی بساز».",
      mainMenu(),
    );
  });

  bot.action(/^mdl_([ti])_(\d+)$/, async (ctx) => {
    const kind = ctx.match[1] as "t" | "i";
    const list = kind === "t" ? TEXT_MODELS : IMAGE_MODELS;
    const model = list[Number(ctx.match[2])];
    if (!model) {
      await ctx.answerCbQuery("این مدل در فهرست نیست.");
      return;
    }
    try {
      await (kind === "t" ? setAgentTextModel(model.slug) : setAgentImageModel(model.slug));
      await ctx.answerCbQuery(`✅ ${model.label}`);
      // Cosmetic refresh; re-clicking the active model makes Telegram throw
      // "message is not modified" — the preference is already saved, so ignore.
      await ctx
        .editMessageText(
          `${kind === "t" ? "🧠 مدل متن" : "🎨 مدل تولید عکس"}:\nفعلی: ${model.slug}`,
          modelKeyboard(kind, model.slug),
        )
        .catch(() => {});
    } catch (error) {
      await ctx.answerCbQuery("انجام نشد.");
      await ctx.reply(`❌ ${errorText(error)}`, mainMenu());
    }
  });
}
