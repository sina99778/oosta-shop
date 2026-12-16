// Payment gateway status and one-tap toggles. Card details change via the AI agent.
import { Markup, type Context, type Telegraf } from "telegraf";
import { getGatewayConfig, maskCard, patchGatewayConfig } from "../lib/gatewayConfig";

async function gatewaysView() {
  const gw = await getGatewayConfig();
  const text = [
    "💳 درگاه‌های پرداخت",
    "",
    `درگاه آنلاین: ${
      gw.provider === "zarinpal"
        ? "زرین‌پال ✅"
        : gw.provider === "paystar"
          ? "پی‌استار ✅"
          : "تستی (mock) ⚠️"
    }`,
    ...(gw.provider === "zarinpal"
      ? [
          `  مرچنت: ${gw.zarinpalMerchantId.slice(0, 8)}…`,
          `  سندباکس: ${gw.zarinpalSandbox ? "روشن ⚠️" : "خاموش ✅"}`,
        ]
      : []),
    `پی‌استار در صفحهٔ پرداخت: ${gw.paystarEnabled ? "فعال ✅" : "غیرفعال ❌"}`,
    `پی‌استار: شناسهٔ درگاه ${gw.paystarGatewayIdSet ? "ثبت شده ✅" : "ثبت نشده ❌"} · کلید امضا ${
      gw.paystarSignKeySet ? "ثبت شده ✅" : "ثبت نشده ❌"
    }`,
    "",
    `کارت‌به‌کارت: ${gw.cardEnabled ? "فعال ✅" : "غیرفعال ❌"}`,
    ...(gw.cardEnabled
      ? [`  کارت: ${maskCard(gw.cardNumber)}`, `  ${gw.cardHolder || "—"} · ${gw.cardBank || "—"}`]
      : []),
    "",
    "برای تغییر شماره کارت/مرچنت، همین‌جا به دستیار بگو — مثلاً:",
    "«شماره کارت کارت‌به‌کارت را به ۶۲۱۹۸۶۱۰۱۲۳۴۵۶۷۸ تغییر بده»",
  ].join("\n");

  const keyboard = Markup.inlineKeyboard([
    [
      Markup.button.callback(
        gw.provider === "zarinpal" ? "🔁 برو روی حالت تستی" : "🔁 برو روی زرین‌پال",
        "gw_provider",
      ),
    ],
    ...(gw.provider !== "paystar" && gw.paystarGatewayIdSet && gw.paystarSignKeySet
      ? [
          [
            Markup.button.callback(
              gw.paystarEnabled ? "❌ برداشتن پی‌استار از پرداخت" : "✅ افزودن پی‌استار به پرداخت",
              "gw_paystar_toggle",
            ),
          ],
          [Markup.button.callback("🔁 پی‌استار درگاه اصلی شود", "gw_paystar")],
        ]
      : []),
    [
      Markup.button.callback(
        gw.cardEnabled ? "❌ غیرفعال‌کردن کارت‌به‌کارت" : "✅ فعال‌کردن کارت‌به‌کارت",
        "gw_card",
      ),
    ],
    ...(gw.provider === "zarinpal"
      ? [
          [
            Markup.button.callback(
              gw.zarinpalSandbox ? "🔌 خاموش‌کردن سندباکس" : "🧪 روشن‌کردن سندباکس",
              "gw_sandbox",
            ),
          ],
        ]
      : []),
  ]);
  return { text, keyboard };
}

async function toggle(ctx: Context, patch: () => Promise<unknown>, note: string) {
  try {
    await patch();
    await ctx.answerCbQuery(note);
    const view = await gatewaysView();
    await ctx.editMessageText(view.text, view.keyboard).catch(() => {});
  } catch (error) {
    await ctx.answerCbQuery(error instanceof Error ? error.message.slice(0, 60) : "Failed");
  }
}

export function registerGateways(bot: Telegraf) {
  bot.action("gateways", async (ctx) => {
    await ctx.answerCbQuery();
    const view = await gatewaysView();
    await ctx.reply(view.text, view.keyboard);
  });
  bot.action("gw_provider", async (ctx) => {
    const gw = await getGatewayConfig();
    const next = gw.provider === "zarinpal" ? "mock" : "zarinpal";
    await toggle(ctx, () => patchGatewayConfig({ provider: next }), `✅ ${next}`);
  });
  bot.action("gw_paystar", async (ctx) => {
    await toggle(ctx, () => patchGatewayConfig({ provider: "paystar" }), "✅ paystar");
  });
  bot.action("gw_paystar_toggle", async (ctx) => {
    const gw = await getGatewayConfig();
    await toggle(
      ctx,
      () => patchGatewayConfig({ paystarEnabled: !gw.paystarEnabled }),
      gw.paystarEnabled ? "❌ غیرفعال شد" : "✅ فعال شد",
    );
  });
  bot.action("gw_card", async (ctx) => {
    const gw = await getGatewayConfig();
    await toggle(
      ctx,
      () => patchGatewayConfig({ cardEnabled: !gw.cardEnabled }),
      gw.cardEnabled ? "❌ غیرفعال شد" : "✅ فعال شد",
    );
  });
  bot.action("gw_sandbox", async (ctx) => {
    const gw = await getGatewayConfig();
    await toggle(
      ctx,
      () => patchGatewayConfig({ zarinpalSandbox: !gw.zarinpalSandbox }),
      gw.zarinpalSandbox ? "🔌 خاموش شد" : "🧪 روشن شد",
    );
  });
}
