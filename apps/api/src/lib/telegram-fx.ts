// Currency payment calculator inside the bot. Same live rates (publicFxRates)
// and the same fee rules (calculateCurrencyPayment) as the site's
// /currency-payment page. The bot only calculates: the invoice is issued by
// support and paid on the site, exactly like the site flow.
//
// Callback data:
//   fx:home                 rates and currency choice
//   fx:c:<USD|EUR>          ask for an amount (typed or a preset)
//   fx:a:<USD|EUR>:<amount> result
import { Markup, type Context } from "telegraf";
import { calculateCurrencyPayment } from "../modules/invoices/fx-pricing";
import { siteUrl } from "./telegram-site";
import { esc, show, styled, toast, type Row, type Screen } from "../telegram/ui";
import { fmtAmount } from "../telegram/format";

type Currency = "USD" | "EUR";
type Rates = {
  available: boolean;
  currencies: Partial<Record<Currency, { irr: number; toman: number; updatedAt: string }>>;
};
export type FxSource = {
  rates(): Promise<Rates>;
  /** The support Telegram setting (handle or t.me link), if any. */
  supportTelegram(): Promise<string | undefined>;
};

export const defaultFxSource: FxSource = {
  async rates() {
    return (await import("../modules/suppliers/fx.service")).publicFxRates();
  },
  async supportTelegram() {
    return (await (await import("../modules/settings/settings.service")).getSettings())
      .contactTelegram;
  },
};

const pattern = /^fx:(?:(home)|c:(USD|EUR)|a:(USD|EUR):(\d{1,6}(?:\.\d{1,2})?))$/;
const names: Record<Currency, string> = { USD: "دلار", EUR: "یورو" };
const signs: Record<Currency, string> = { USD: "💵", EUR: "💶" };
const presets = [10, 20, 50, 100, 200, 500];
const maxAmount = 100000;

const cb = (label: string, data: string, style?: "primary" | "success") =>
  styled(Markup.button.callback(label, data), style);
const url = (label: string, href: string, style?: "primary" | "success") =>
  styled(Markup.button.url(label, href), style);
const page = () => siteUrl("/fa/currency-payment", "bot-fx");
const menuButton = cb("🏠 منو", "shop:menu");
export const fxButton = cb("💱 محاسبهٔ پرداخت ارزی", "fx:home");

// Customers waiting to type an amount, for ten minutes.
const waiting = new Map<number, { currency: Currency; until: number }>();
export function fxWaiting(id: number): Currency | undefined {
  const entry = waiting.get(id);
  if (!entry || entry.until < Date.now()) return undefined;
  return entry.currency;
}
export function clearFx(id: number) {
  waiting.delete(id);
}

/** Positive amount with up to two decimals, Persian or Latin digits; null when invalid. */
export function readFxAmount(text: string): number | null {
  const latin = text
    .trim()
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[٫/]/g, ".")
    .replace(/[,،٬]/g, "")
    .replace(/\s*(?:\$|€|usd|eur|دلار|یورو)\s*/gi, "")
    .trim();
  if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(latin)) return null;
  const amount = Number(latin);
  return amount > 0 && amount <= maxAmount ? amount : null;
}

const foreign = (n: number) => n.toLocaleString("fa-IR", { maximumFractionDigits: 2 });
const updated = (iso: string) =>
  new Intl.DateTimeFormat("fa-IR", {
    timeStyle: "short",
    dateStyle: "short",
    timeZone: "Asia/Tehran",
  }).format(new Date(iso));

/** Same normalization as the site's footer link; falls back to the support page. */
function supportLink(setting: string | undefined) {
  const value = setting?.trim() ?? "";
  const chat = /^(?:@|https?:\/\/(?:t\.me|telegram\.me)\/)?([a-z][a-z0-9_]{4,31})\/?$/i.exec(
    value,
  )?.[1];
  return chat ? "https://t.me/" + chat : siteUrl("/fa/support", "bot-fx");
}

const unavailable: Screen = {
  text: "💱 <b>پرداخت ارزی</b>\n⚠️ نرخ لحظه‌ای الان در دسترس نیست. کمی بعد دوباره امتحان کن یا از سایت استعلام بگیر.",
  rows: [[cb("🔄 تلاش دوباره", "fx:home")], [url("🌐 پرداخت ارزی در سایت", page()), menuButton]],
};

function home(rates: Rates): Screen {
  const list = (["USD", "EUR"] as const).filter((c) => rates.currencies[c]);
  if (!rates.available || !list.length) return unavailable;
  return {
    text: [
      "💱 <b>پرداخت ارزی در هر سایت خارجی</b>",
      "مبلغ دلاری یا یورویی را با نرخ لحظه‌ای حساب کن، فاکتور اختصاصی بگیر و با درگاه ریالی سایت پرداخت کن.",
      "",
      "<b>نرخ لحظه‌ای</b>",
      ...list.map((c) => {
        const rate = rates.currencies[c]!;
        return (
          signs[c] +
          " هر " +
          names[c] +
          ": " +
          fmtAmount(rate.toman) +
          " تومان · " +
          esc(updated(rate.updatedAt))
        );
      }),
      "",
      "<b>کارمزد</b>",
      "▫️ کمتر از ۲۰: ثابت ۱٫۵ واحد ارزی",
      "▫️ ۲۰ تا ۱۰۰: ۱۰٪",
      "▫️ بیشتر از ۱۰۰: ۸٪",
      "",
      "👇 ارز را انتخاب کن.",
    ].join("\n"),
    rows: [
      list.map((c, i) => cb(signs[c] + " " + names[c], "fx:c:" + c, i ? undefined : "primary")),
      [url("🌐 محاسبه‌گر در سایت", page()), menuButton],
    ],
  };
}

function ask(currency: Currency, rates: Rates): Screen {
  if (!rates.currencies[currency]) return home(rates);
  const buttons = presets.map((n) =>
    cb(foreign(n) + " " + names[currency], `fx:a:${currency}:${n}`),
  );
  const rows: Row[] = [];
  for (let i = 0; i < buttons.length; i += 3) rows.push(buttons.slice(i, i + 3));
  return {
    text:
      signs[currency] +
      " <b>مبلغ به " +
      names[currency] +
      "</b>\nمبلغ را بفرست، مثلاً <code>25</code> یا <code>12.5</code> (حداکثر " +
      fmtAmount(maxAmount) +
      ")، یا یکی از مبلغ‌های زیر را بزن.",
    rows: [...rows, [cb("« بازگشت", "fx:home"), menuButton]],
  };
}

function result(currency: Currency, amount: number, rates: Rates, support: string): Screen {
  const rate = rates.currencies[currency];
  if (!rate) return home(rates);
  const q = calculateCurrencyPayment(currency, amount, rate.irr);
  const unit = names[currency];
  return {
    text: [
      "🧾 <b>محاسبهٔ پرداخت ارزی</b>",
      "",
      "مبلغ: <b>" + foreign(q.amount) + " " + unit + "</b>",
      "نرخ لحظه‌ای: " + fmtAmount(q.rateToman) + " تومان",
      "معادل ریالی: " + fmtAmount(q.baseToman) + " تومان",
      "کارمزد (" +
        (q.feeType === "FLAT" ? "ثابت" : foreign(q.feeValue) + "٪") +
        "): " +
        foreign(q.feeForeign) +
        " " +
        unit +
        " · " +
        fmtAmount(q.feeToman) +
        " تومان",
      "",
      "💰 <b>جمع قابل پرداخت: " + fmtAmount(q.totalToman) + " تومان</b>",
      "(" + foreign(q.totalForeign) + " " + unit + " با کارمزد)",
      "",
      "📨 برای صدور فاکتور اختصاصی، همین پیام را همراه آدرس سایت مقصد برای پشتیبانی بفرست. پرداخت با لینک فاکتور و از درگاه‌های سایت انجام می‌شود.",
      "⏱ نرخ لحظه‌ای است و مبلغ نهایی همان مبلغ فاکتور است.",
    ].join("\n"),
    rows: [
      [url("💬 هماهنگی با پشتیبانی و صدور فاکتور", support, "success")],
      [cb("🔁 مبلغ دیگر", "fx:c:" + currency), url("🌐 در سایت", page())],
      [cb("« بازگشت", "fx:home"), menuButton],
    ],
  };
}

/** Handles an fx:* button, or a typed amount while waiting for one. */
export async function currency(
  ctx: Context,
  input: string,
  source: FxSource = defaultFxSource,
): Promise<boolean> {
  const id = ctx.from?.id;
  const typed = !input.startsWith("fx:");
  const waitingFor = id !== undefined ? fxWaiting(id) : undefined;
  if (typed && !waitingFor) return false;
  const m = typed ? null : input.match(pattern);
  if (!typed) await toast(ctx);
  if (!typed && !m) return true;
  if (typed && readFxAmount(input) === null) {
    // Not an amount: let the normal search handle the text.
    if (!/^[\s\d۰-۹٠-٩.,٫٬،$€]+$/.test(input)) return false;
    await show(ctx, {
      text:
        "⚠️ مبلغ معتبر نیست. یک عدد مثبت تا " +
        fmtAmount(maxAmount) +
        " با حداکثر دو رقم اعشار بفرست، مثلاً <code>25</code> یا <code>12.5</code>.",
      rows: [[cb("« بازگشت", "fx:home"), menuButton]],
    });
    return true;
  }
  try {
    const rates = await source.rates();
    let screen: Screen;
    if (typed) {
      screen = result(
        waitingFor!,
        readFxAmount(input)!,
        rates,
        supportLink(await source.supportTelegram().catch(() => undefined)),
      );
    } else if (m![1]) {
      if (id !== undefined) clearFx(id);
      screen = home(rates);
    } else if (m![2]) {
      const chosen = m![2] as Currency;
      if (id !== undefined && rates.currencies[chosen]) {
        if (waiting.size >= 2000) waiting.delete(waiting.keys().next().value!);
        waiting.set(id, { currency: chosen, until: Date.now() + 600000 });
      }
      screen = ask(chosen, rates);
    } else {
      const amount = readFxAmount(m![4]!);
      screen =
        amount === null
          ? ask(m![3] as Currency, rates)
          : result(
              m![3] as Currency,
              amount,
              rates,
              supportLink(await source.supportTelegram().catch(() => undefined)),
            );
    }
    await show(ctx, screen);
  } catch {
    await show(ctx, unavailable);
  }
  return true;
}
