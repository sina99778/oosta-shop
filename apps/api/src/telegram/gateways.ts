// Payment gateway status and toggles. Every change needs a second, single-use
// confirmation from the configured site admin and is audited as that admin.
import type { Telegraf } from "telegraf";
import {
  getGatewayConfig,
  maskCard,
  patchGatewayConfig,
  type GatewayPatch,
} from "../lib/gatewayConfig";
import { resolveBotActor } from "./actor";
import { createConfirmations, expiredText, tokenPattern } from "./confirmations";
import { errorText } from "./format";
import { cb, esc, nav, show, toast, type Row, type Screen } from "./ui";

async function gatewaysView(note?: string): Promise<Screen> {
  const gw = await getGatewayConfig();
  const lines = [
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
    "💬 برای تغییر شماره کارت یا مرچنت به دستیار بنویس، مثلاً:",
    "«شماره کارت کارت‌به‌کارت را به ۶۲۱۹۸۶۱۰۱۲۳۴۵۶۷۸ تغییر بده»",
  ];
  const text =
    (note ? note + "\n\n" : "") + "<b>💳 درگاه‌های پرداخت</b>\n\n" + esc(lines.join("\n"));

  const rows: Row[] = [
    [
      cb(
        gw.provider === "zarinpal" ? "🔁 برو روی حالت تستی" : "🔁 برو روی زرین‌پال",
        "gw_provider",
      ),
    ],
    ...(gw.provider !== "paystar" && gw.paystarGatewayIdSet && gw.paystarSignKeySet
      ? [
          [
            cb(
              gw.paystarEnabled ? "❌ برداشتن پی‌استار از پرداخت" : "✅ افزودن پی‌استار به پرداخت",
              "gw_paystar_toggle",
            ),
          ],
          [cb("🔁 پی‌استار درگاه اصلی شود", "gw_paystar")],
        ]
      : []),
    [cb(gw.cardEnabled ? "❌ غیرفعال‌کردن کارت‌به‌کارت" : "✅ فعال‌کردن کارت‌به‌کارت", "gw_card")],
    ...(gw.provider === "zarinpal"
      ? [[cb(gw.zarinpalSandbox ? "🔌 خاموش‌کردن سندباکس" : "🧪 روشن‌کردن سندباکس", "gw_sandbox")]]
      : []),
    nav(back, [cb("🔄", "gateways")]),
  ];
  return { text, rows };
}

const back: [string, string] = ["سفارش و پرداخت", "desk:sales"];

type GatewayConfig = Awaited<ReturnType<typeof getGatewayConfig>>;
type Toggle = "provider" | "paystar" | "paystarToggle" | "card" | "sandbox";
type PendingChange = { patch: GatewayPatch; expect: Partial<GatewayConfig>; actorId: string };
const confirmations = createConfirmations<PendingChange>();

const providerName = (provider: string) =>
  provider === "zarinpal" ? "زرین‌پال" : provider === "paystar" ? "پی‌استار" : "حالت تستی (mock)";

function plan(kind: Toggle, gw: GatewayConfig): Omit<PendingChange, "actorId"> & { text: string } {
  switch (kind) {
    case "provider": {
      const next = gw.provider === "zarinpal" ? "mock" : "zarinpal";
      return {
        patch: { provider: next },
        expect: { provider: gw.provider },
        text: `درگاه آنلاین از ${providerName(gw.provider)} به ${providerName(next)} تغییر کند؟${next === "mock" ? "\nدر حالت تستی پرداخت واقعی انجام نمی‌شود." : ""}`,
      };
    }
    case "paystar":
      return {
        patch: { provider: "paystar" },
        expect: { provider: gw.provider },
        text: `درگاه اصلی از ${providerName(gw.provider)} به پی‌استار تغییر کند؟`,
      };
    case "paystarToggle":
      return {
        patch: { paystarEnabled: !gw.paystarEnabled },
        expect: { paystarEnabled: gw.paystarEnabled },
        text: gw.paystarEnabled
          ? "پی‌استار از گزینه‌های صفحهٔ پرداخت برداشته شود؟"
          : "پی‌استار به گزینه‌های صفحهٔ پرداخت اضافه شود؟",
      };
    case "card":
      return {
        patch: { cardEnabled: !gw.cardEnabled },
        expect: { cardEnabled: gw.cardEnabled },
        text: gw.cardEnabled
          ? "پرداخت کارت‌به‌کارت غیرفعال شود؟ مشتری‌ها دیگر این گزینه را نمی‌بینند."
          : "پرداخت کارت‌به‌کارت فعال شود؟",
      };
    case "sandbox":
      return {
        patch: { zarinpalSandbox: !gw.zarinpalSandbox },
        expect: { zarinpalSandbox: gw.zarinpalSandbox },
        text: gw.zarinpalSandbox
          ? "سندباکس زرین‌پال خاموش شود؟"
          : "سندباکس زرین‌پال روشن شود؟ در این حالت پرداخت واقعی انجام نمی‌شود.",
      };
  }
}

const actions: Record<string, Toggle> = {
  gw_provider: "provider",
  gw_paystar: "paystar",
  gw_paystar_toggle: "paystarToggle",
  gw_card: "card",
  gw_sandbox: "sandbox",
};

export function registerGateways(bot: Telegraf) {
  bot.action("gateways", async (ctx) => {
    await toast(ctx);
    await show(ctx, await gatewaysView());
  });

  // First tap: the screen turns into a description of the change. Nothing changes yet.
  bot.action(Object.keys(actions), async (ctx) => {
    const data = "data" in ctx.callbackQuery ? ctx.callbackQuery.data : "";
    const who = await resolveBotActor();
    if (!who.ok) {
      await toast(ctx, who.reason, true);
      return;
    }
    await toast(ctx);
    const change = plan(actions[data]!, await getGatewayConfig());
    const token = confirmations.issue({
      patch: change.patch,
      expect: change.expect,
      actorId: who.actor.actorId,
    });
    await show(ctx, {
      text:
        "<b>تأیید تغییر درگاه</b>\n\n" +
        esc(change.text) +
        "\n\n<i>این دکمه تا ۲ دقیقه و فقط یک بار کار می‌کند.</i>",
      rows: [[cb("✅ تأیید تغییر", "gwc_" + token, "success"), cb("↩️ انصراف", "gwx_" + token)]],
    });
  });

  bot.action(new RegExp("^gwx_(" + tokenPattern + ")$"), async (ctx) => {
    confirmations.take(ctx.match[1]!);
    await toast(ctx, "لغو شد. تنظیمات درگاه تغییری نکرد.");
    await show(ctx, await gatewaysView());
  });

  bot.action(new RegExp("^gwc_(" + tokenPattern + ")$"), async (ctx) => {
    const pending = confirmations.take(ctx.match[1]!);
    if (!pending) {
      await toast(ctx, expiredText, true);
      await show(ctx, await gatewaysView());
      return;
    }
    const who = await resolveBotActor();
    if (!who.ok || who.actor.actorId !== pending.actorId) {
      await toast(ctx, who.ok ? expiredText : who.reason, true);
      await show(ctx, await gatewaysView());
      return;
    }
    const current = await getGatewayConfig();
    const unchanged = Object.entries(pending.expect).every(
      ([key, value]) => current[key as keyof GatewayConfig] === value,
    );
    if (!unchanged) {
      await toast(ctx, "وضعیت درگاه از زمان درخواست تغییر کرده است.", true);
      await show(
        ctx,
        await gatewaysView("⚠️ وضعیت درگاه از زمان درخواست تغییر کرده است. دوباره بررسی کن."),
      );
      return;
    }
    try {
      await patchGatewayConfig(pending.patch, who.actor);
      await toast(ctx, "✅ ثبت شد");
      await show(ctx, await gatewaysView("✅ تغییر ثبت شد."));
    } catch (error) {
      await show(ctx, await gatewaysView("⚠️ تغییر انجام نشد: " + esc(errorText(error))));
    }
  });
}
