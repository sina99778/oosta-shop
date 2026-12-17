// Telegram runtime regressions: polling must survive conflicts and network failures,
// slow chats must not block other chats, and admin alerts must survive rate limits.
// Synthetic token and stubbed Telegram API only: no network, no database.
import assert from "node:assert/strict";

process.env.DATABASE_URL ??= "postgresql://fixture:unused@127.0.0.1:1/unused";
process.env.JWT_SECRET ??= "synthetic-telegram-runtime-fixture";
process.env.TELEGRAM_BOT_TOKEN = "1003:SYNTHETIC";
process.env.TELEGRAM_ADMIN_ID = "917000003";
process.env.BACKUP_INTERVAL_HOURS = "0";

type Payload = Record<string, unknown>;
type Abortable = { signal?: AbortSignal };

class FixtureTelegramError extends Error {
  response: { error_code: number; description: string; parameters?: { retry_after?: number } };
  constructor(code: number, retryAfter?: number) {
    super(`${code}: fixture`);
    this.response = {
      error_code: code,
      description: "fixture",
      ...(retryAfter ? { parameters: { retry_after: retryAfter } } : {}),
    };
  }
}

const admin = 917000003;
const until = async (check: () => boolean, label: string, ms = 3000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("Timed out waiting for " + label);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};
const message = (id: number, chat: number, text: string) => ({
  update_id: id,
  message: {
    message_id: id,
    date: 1,
    from: { id: chat, is_bot: false, first_name: "Fixture" },
    chat: { id: chat, type: "private", first_name: "Fixture" },
    text,
    ...(text.startsWith("/")
      ? { entities: [{ type: "bot_command", offset: 0, length: text.length }] }
      : {}),
  },
});

async function main() {
  const { Telegram } = await import("telegraf");
  const original = Telegram.prototype.callApi;
  const sent: Payload[] = [];
  const polls: Payload[] = [];
  const pollErrors: unknown[] = [
    new FixtureTelegramError(409),
    Object.assign(new Error("socket hang up"), { name: "FetchError", code: "ECONNRESET" }),
  ];
  const batches: unknown[][] = [[message(11, 555001, "/start")]];
  let sendFailures: unknown[] = [];
  Telegram.prototype.callApi = async function (
    method: string,
    payload: Payload,
    extra?: Abortable,
  ) {
    if (method === "getMe")
      return { id: 1003, is_bot: true, first_name: "Fixture", username: "fixture_runtime_bot" };
    if (method === "deleteWebhook") return true;
    if (method === "getUpdates") {
      polls.push(payload);
      const failure = pollErrors.shift();
      if (failure) throw failure;
      const batch = batches.shift();
      if (batch) return batch;
      // Long poll: idle until aborted.
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve([]), 50);
        extra?.signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
        });
      });
    }
    if (
      method === "sendMessage" ||
      method === "sendChatAction" ||
      method === "answerCallbackQuery"
    ) {
      const failure = sendFailures.shift();
      if (failure) throw failure;
      if (method === "sendMessage") sent.push(payload);
      return { message_id: sent.length, date: 1, chat: { id: payload.chat_id, type: "private" } };
    }
    throw new Error("Unexpected Telegram method in fixture: " + method);
  } as typeof original;

  const delays: number[] = [];
  const bot = await import("../src/bot");
  try {
    // 1) A deploy overlap (409) and a network reset must not stop polling for good.
    bot.startBot(undefined, async () => [], {
      sleep: async (ms: number) => void delays.push(ms),
    });
    await until(() => sent.some((p) => p.chat_id === 555001), "customer reply after 409 and reset");
    assert.match(String(sent.find((p) => p.chat_id === 555001)?.text), /به اوستا خوش آمدی/);
    assert(delays.length >= 2, "Failures must back off before retrying");
    assert(
      delays.every((ms) => ms >= 1000),
      "Retries must not spin",
    );
    const status = bot.telegramStatus();
    assert.equal(status.state, "running");
    assert.equal(status.failures, 0);
    assert(status.retries >= 2, "Each failed poll is counted");
    // Offsets advance past handled updates so nothing is delivered twice.
    await until(() => polls.some((p) => p.offset === 12), "offset acknowledgement");

    // 2) Poller unit: a slow chat must not block other chats, one chat stays ordered,
    //    approval taps are not queued behind a long message, and outages are reported.
    {
      const { createPoller } = await import("../src/telegram/polling");
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const handled: string[] = [];
      const queue: unknown[][] = [
        [
          message(1, 1, "slow"),
          message(2, 1, "second in slow chat"),
          {
            update_id: 3,
            callback_query: {
              id: "q",
              chat_instance: "c",
              data: "x",
              from: { id: 1, is_bot: false, first_name: "F" },
              message: {
                message_id: 1,
                date: 1,
                chat: { id: 1, type: "private", first_name: "F" },
              },
            },
          },
          message(4, 2, "fast"),
        ],
      ];
      const offsets: number[] = [];
      const outages: string[] = [];
      let clock = 0;
      const failures = [new FixtureTelegramError(409), new FixtureTelegramError(409)];
      const poller = createPoller({
        api: {
          start: async () => {},
          getUpdates: async (offset, _timeout, signal) => {
            offsets.push(offset);
            const failure = failures.shift();
            if (failure) throw failure;
            const batch = queue.shift();
            if (batch) return batch as never;
            await new Promise((resolve) => {
              const timer = setTimeout(resolve, 20);
              signal.addEventListener("abort", () => {
                clearTimeout(timer);
                resolve(undefined);
              });
            });
            return [];
          },
        },
        handle: async (update) => {
          const id = update.update_id;
          if (id === 1) await gate;
          handled.push(String(id));
        },
        sleep: async (ms) => void (clock += ms),
        now: () => clock,
        outageAfterMs: 5_000,
        onOutage: (event) => outages.push(event.kind),
        log: () => {},
      });
      poller.start();
      await until(
        () => handled.includes("4") && handled.includes("3"),
        "other lanes while chat 1 is busy",
      );
      assert(
        !handled.includes("1") && !handled.includes("2"),
        "chat 1 must wait for its slow message",
      );
      release();
      await until(() => handled.includes("2"), "slow chat completion");
      assert(handled.indexOf("1") < handled.indexOf("2"), "messages from one chat stay ordered");
      assert.deepEqual(
        outages,
        ["down", "recovered"],
        "a long outage is reported once, then recovery",
      );
      await poller.stop();
      assert.equal(offsets.at(-1), 5, "stop acknowledges the last handled update");
      assert.equal(poller.status().state, "stopped");
    }

    // 3) Admin alerts retry once Telegram rate limits clear, and give up on hard rejections.
    sendFailures = [new FixtureTelegramError(429, 1)];
    const before = sent.length;
    await bot.notifyAdmin("هشدار آزمایشی");
    assert.equal(sent.length, before + 1, "Rate-limited alert must be delivered after retry_after");
    assert.equal(sent.at(-1)?.chat_id, admin);
    assert(delays.includes(1000), "retry_after must be honored");
    sendFailures = [new FixtureTelegramError(403)];
    await bot.notifyAdmin("هشدار مسدود");
    assert.equal(sent.length, before + 1, "Forbidden alerts must not be retried or duplicated");

    // 3b) Chat error text never carries the bot token or database internals.
    {
      const { errorText } = await import("../src/telegram/format");
      const { AppError } = await import("../src/utils/httpError");
      const leak = Object.assign(
        new Error(
          "request to https://api.telegram.org/bot1003:AAH-synthetic_secret_value/getFile failed",
        ),
        { name: "FetchError" },
      );
      assert.doesNotMatch(errorText(leak), /AAH-synthetic|api\.telegram\.org/);
      const plain = new Error("upstream said bot1003:AAH-synthetic_secret_value is invalid");
      assert.doesNotMatch(errorText(plain), /AAH-synthetic/);
      const prismaError = Object.assign(
        new Error('Invalid `prisma.order.findMany()` at "db:5432"'),
        {
          name: "PrismaClientKnownRequestError",
        },
      );
      assert.doesNotMatch(errorText(prismaError), /prisma|5432/);
      assert.equal(
        errorText(new AppError(409, "ALREADY_REVIEWED", "This receipt was already reviewed")),
        "This receipt was already reviewed",
      );
    }

    // 3c) Model Markdown becomes safe Telegram HTML.
    {
      const { markdownToHtml } = await import("../src/telegram/agent-chat");
      assert.equal(
        markdownToHtml("## Done\n- **2** items `x<y>`\n<script>"),
        "<b>Done</b>\n• <b>2</b> items <code>x&lt;y&gt;</code>\n&lt;script&gt;",
      );
    }

    // 3c) In-bot catalog: categories, paging and back buttons, edited in place.
    {
      const { browse } = await import("../src/lib/telegram-catalog");
      const edits: { text: string; data: string[]; urls: string[] }[] = [];
      const ctx = {
        callbackQuery: { message: { message_id: 1, text: "old" } },
        answerCbQuery: async () => true,
        editMessageText: async (
          text: string,
          extra: {
            reply_markup: { inline_keyboard: { callback_data?: string; url?: string }[][] };
          },
        ) => {
          const flat = extra.reply_markup.inline_keyboard.flat();
          edits.push({
            text,
            data: flat.flatMap((b) => (b.callback_data ? [b.callback_data] : [])),
            urls: flat.flatMap((b) => (b.url ? [b.url] : [])),
          });
          return true;
        },
        reply: async () => assert.fail("catalog taps edit the same message"),
      };
      const pages: Record<number, string[]> = { 1: ["chatgpt", "gemini"], 2: ["claude"] };
      const source = {
        categories: async () => [
          { name: "چت <هوش>", slug: "ai-chat", productCount: 3 },
          { name: "خالی", slug: "empty", productCount: 0 },
          { name: "بد", slug: "../x", productCount: 2 },
        ],
        products: async (category: string, page: number) => {
          assert.equal(category, "ai-chat");
          return {
            totalPages: 2,
            items: (pages[page] ?? []).map((slug) => ({
              name: slug,
              slug,
              priceFrom: 8500000,
              currency: "IRR",
              inStock: slug !== "claude",
            })),
          };
        },
        compare: async (slugs: string[]) => slugs.map((slug) => ({ name: slug, slug, plans: [] })),
      };
      const welcome = () => ({ text: "welcome", rows: [] });
      const tap = async (data: string) => {
        assert(await browse(ctx as never, data, welcome, source as never));
        return edits.at(-1)!;
      };
      const home = await tap("shop:home");
      assert.deepEqual(
        home.data,
        ["shop:c:ai-chat:1", "shop:menu"],
        "empty and unsafe categories hidden",
      );
      assert.match(home.text, /دسته‌بندی/);
      const first = await tap("shop:c:ai-chat:1");
      assert.match(first.text, /چت &lt;هوش&gt;/, "category names are escaped");
      assert(first.data.includes("shop:p:chatgpt:0") && first.data.includes("shop:c:ai-chat:2"));
      assert(
        !first.data.some((d) => d.endsWith(":0") && d.startsWith("shop:c:")),
        "no previous on page 1",
      );
      assert(first.data.includes("shop:home") && first.data.includes("shop:menu"));
      const second = await tap("shop:c:ai-chat:2");
      assert(second.data.includes("shop:c:ai-chat:1") && !second.data.includes("shop:c:ai-chat:3"));
      // A product without purchasable plans points to the site, with a way back to its category.
      const empty = await tap("shop:p:chatgpt:0");
      assert(empty.data.includes("shop:c:ai-chat:1") && empty.data.includes("shop:menu"));
      assert(empty.urls.some((u) => new URL(u).pathname === "/fa/products/chatgpt"));
      // Unknown category falls back to the category list; menu returns to the welcome screen.
      assert.match((await tap("shop:c:missing:1")).text, /دسته‌بندی/);
      assert.equal((await tap("shop:menu")).text, "welcome");
      // Malformed data is acknowledged without rendering anything.
      const before = edits.length;
      assert(await browse(ctx as never, "shop:c:AI_CHAT:1", welcome, source as never));
      assert.equal(edits.length, before);
      assert.equal(await browse(ctx as never, "desk:home", welcome, source as never), false);
      // A failing source shows a retry screen instead of throwing.
      const failing = {
        ...source,
        categories: async () => {
          throw new Error("db down");
        },
      };
      assert(await browse(ctx as never, "shop:home", welcome, failing as never));
      assert(edits.at(-1)!.data.includes("shop:home"), "retry button repeats the action");
    }

    // 3c2) Currency calculator: site fee rules, typed amounts, back buttons.
    {
      const { currency, readFxAmount, fxWaiting } = await import("../src/lib/telegram-fx");
      const out: { text: string; data: string[]; urls: string[]; edited: boolean }[] = [];
      const record =
        (edited: boolean) =>
        async (
          text: string,
          extra: {
            reply_markup: { inline_keyboard: { callback_data?: string; url?: string }[][] };
          },
        ) => {
          const flat = extra.reply_markup.inline_keyboard.flat();
          out.push({
            text,
            edited,
            data: flat.flatMap((b) => (b.callback_data ? [b.callback_data] : [])),
            urls: flat.flatMap((b) => (b.url ? [b.url] : [])),
          });
          return true;
        };
      const button = {
        from: { id: 901 },
        callbackQuery: { message: { message_id: 1, text: "old" } },
        answerCbQuery: async () => true,
        editMessageText: record(true),
        reply: record(false),
      };
      const typed = { from: { id: 901 }, reply: record(false) };
      let supportCalls = 0;
      const source = {
        rates: async () => ({
          available: true,
          currencies: { USD: { irr: 1000000, toman: 100000, updatedAt: new Date().toISOString() } },
        }),
        supportTelegram: async () => {
          supportCalls++;
          return "@oostaSupport";
        },
      };
      assert.equal(readFxAmount("۱۲٫۵"), 12.5);
      assert.equal(readFxAmount("$25"), 25);
      assert.equal(readFxAmount("25 دلار"), 25);
      assert.equal(readFxAmount("0"), null);
      assert.equal(readFxAmount("100001"), null);
      assert.equal(readFxAmount("1.234"), null);
      assert.equal(readFxAmount("-5"), null);
      // Not waiting for an amount: typed text is not taken.
      assert.equal(await currency(typed as never, "50", source as never), false);
      await currency(button as never, "fx:home", source as never);
      let screen = out.at(-1)!;
      assert(screen.edited && screen.data.includes("fx:c:USD"));
      assert(!screen.data.includes("fx:c:EUR"), "unavailable currency hidden");
      assert(screen.data.includes("shop:menu"));
      assert.match(screen.text, /۱۰۰٬۰۰۰ تومان/);
      await currency(button as never, "fx:c:USD", source as never);
      screen = out.at(-1)!;
      assert.equal(fxWaiting(901), "USD");
      assert(screen.data.includes("fx:a:USD:50") && screen.data.includes("fx:home"));
      // 50 USD: 10% fee. 5,000,000 + 500,000 toman.
      await currency(button as never, "fx:a:USD:50", source as never);
      screen = out.at(-1)!;
      assert.match(screen.text, /۵٬۵۰۰٬۰۰۰ تومان/);
      assert.match(screen.text, /۵۵ دلار/);
      assert(screen.urls.includes("https://t.me/oostaSupport"));
      assert(screen.data.includes("fx:c:USD") && screen.data.includes("fx:home"));
      // Under 20: flat 1.5. Over 100: 8%. Typed amounts reply with a new message.
      assert.equal(await currency(typed as never, "۱۰", source as never), true);
      assert(!out.at(-1)!.edited);
      assert.match(out.at(-1)!.text, /۱٬۱۵۰٬۰۰۰ تومان/);
      await currency(typed as never, "200", source as never);
      assert.match(out.at(-1)!.text, /۲۱٬۶۰۰٬۰۰۰ تومان/);
      // Invalid numbers get a hint; other text goes back to search.
      await currency(typed as never, "999999", source as never);
      assert.match(out.at(-1)!.text, /مبلغ معتبر نیست/);
      assert.equal(await currency(typed as never, "جمنای", source as never), false);
      // Out-of-range preset asks again; unknown currency or malformed data renders nothing.
      await currency(button as never, "fx:a:USD:999999", source as never);
      assert.match(out.at(-1)!.text, /مبلغ به دلار/);
      const count = out.length;
      await currency(button as never, "fx:c:GBP", source as never);
      await currency(button as never, "fx:a:USD:1e5", source as never);
      assert.equal(out.length, count);
      // EUR chosen while unavailable falls back to the rates screen and is not remembered.
      await currency(button as never, "fx:c:EUR", source as never);
      assert(out.at(-1)!.data.includes("fx:c:USD"));
      assert.equal(fxWaiting(901), "USD");
      // A bad support handle falls back to the site support page; rate failure shows retry.
      await currency(button as never, "fx:a:USD:20", {
        ...source,
        supportTelegram: async () => "javascript:alert(1)",
      } as never);
      assert(out.at(-1)!.urls.some((u) => new URL(u).pathname === "/fa/support"));
      await currency(button as never, "fx:home", {
        ...source,
        rates: async () => {
          throw new Error("down");
        },
      } as never);
      assert(out.at(-1)!.data.includes("fx:home") && /در دسترس نیست/.test(out.at(-1)!.text));
      assert(supportCalls >= 3);
    }

    // 3c4) Customer account: link with a code, toggle notifications, unlink with
    // confirmation, and a safe screen when the account source fails.
    {
      const { supportPreview, privateReply } = await import("../src/lib/support-preview");
      const safe = "سلام، سفارش شما بررسی شد. اطلاعات تحویل آماده است.";
      assert.equal(supportPreview(safe), safe);
      for (const unsafe of [
        "کد شما ۱۲۳۴",
        "نشانی نمونه",
        "x@example.invalid",
        "https://example.invalid",
        "ر‌مز مخفی",
        "پیام " + "نمونه ".repeat(40) + "SECRET",
      ]) {
        assert.equal(supportPreview(unsafe), privateReply);
      }
      const accountModule = await import("../src/lib/telegram-account");
      const { account, useAccountSource, defaultAccountSource, isAccountData } = accountModule;
      type Shown = {
        text: string;
        rows: { text?: string; callback_data?: string; url?: string; style?: string }[][];
      };
      const screens: Shown[] = [];
      const ctxFor = (callback: boolean, chat = { id: 501, type: "private" }) => ({
        chat,
        from: { id: 501, username: "cust" },
        callbackQuery: callback ? { message: { message_id: 1, text: "old" } } : undefined,
        answerCbQuery: async () => true,
        editMessageText: async (
          text: string,
          extra: { reply_markup: { inline_keyboard: never } },
        ) => {
          screens.push({ text, rows: extra.reply_markup.inline_keyboard });
          return true;
        },
        reply: async (text: string, extra: { reply_markup: { inline_keyboard: never } }) => {
          screens.push({ text, rows: extra.reply_markup.inline_keyboard });
          return true;
        },
      });
      const state = {
        linked: false,
        notify: true,
        fail: false,
        hasOrders: false,
        codes: [] as string[],
        unlinked: 0,
      };
      useAccountSource({
        async linked(chatId) {
          if (state.fail) throw new Error("db down PRIVATE");
          return state.linked && chatId === 501
            ? { userId: "u1", notify: state.notify, name: "<Sara>" }
            : null;
        },
        async link(code, chatId, username) {
          state.codes.push(code + ":" + chatId + ":" + username);
          if (code !== "good") return { ok: false };
          state.linked = true;
          return { ok: true, name: "<Sara>" };
        },
        async orders() {
          if (state.hasOrders)
            return ["abcdefgh", "12345678"].map((id, i) => ({
              id,
              products: i ? [] : ["CapCut <Pro>", "Gemini"],
              status: "PAID" as const,
              currency: "IRR",
              total: 10000,
              createdAt: new Date(),
            }));
          return [];
        },
        async notify(_userId, on) {
          state.notify = on;
        },
        async unlink() {
          state.unlinked++;
          state.linked = false;
        },
      });
      try {
        assert(isAccountData("me:home") && isAccountData("/start link_x"));
        assert(!isAccountData("me:orders:u2") && !isAccountData("/start"));
        const last = () => screens.at(-1)!;
        const data = () =>
          last()
            .rows.flat()
            .map((b) => b.callback_data ?? b.url);
        await account(ctxFor(false) as never, "/start link_bad");
        assert.match(last().text, /نامعتبر است یا منقضی/);
        await account(ctxFor(false) as never, "/start link_good");
        assert.deepEqual(state.codes, ["bad:501:cust", "good:501:cust"]);
        assert.match(last().text, /حسابت وصل شد/);
        assert.match(last().text, /&lt;Sara&gt;/, "name escaped");
        assert(data().includes("me:orders") && data().includes("me:n:off"));
        await account(ctxFor(true) as never, "me:n:off");
        assert.equal(state.notify, false);
        assert(data().includes("me:n:on"));
        await account(ctxFor(true) as never, "me:orders");
        assert.match(last().text, /هنوز سفارشی ثبت نکرده‌ای/);
        state.hasOrders = true;
        await account(ctxFor(true) as never, "me:orders");
        assert.match(last().rows[0]![0]!.text!, /CapCut.*abcdefgh/);
        assert.match(last().rows[1]![0]!.text!, /سفارش.*12345678/);
        assert.match(last().text, /CapCut &lt;Pro&gt;/);
        assert.match(last().rows[0]![0]!.url!, /orders\/abcdefgh/);
        await account(ctxFor(true) as never, "me:unlink");
        assert.equal(state.unlinked, 0, "unlink asks first");
        assert(data().includes("me:unlinkok"));
        await account(ctxFor(true) as never, "me:unlinkok");
        assert.equal(state.unlinked, 1);
        assert.match(last().text, /اتصال قطع شد/);
        assert(data().some((d) => /\/fa\/dashboard\/security/.test(String(d))));
        // Unlinked chats only see how to link.
        await account(ctxFor(true) as never, "me:n:on");
        assert.equal(state.notify, false);
        // Groups get nothing; a failing source shows a retry screen without details.
        const count = screens.length;
        await account(ctxFor(true, { id: -5, type: "supergroup" }) as never, "me:home");
        assert.equal(screens.length, count);
        state.fail = true;
        await account(ctxFor(true) as never, "me:home");
        assert.match(last().text, /در دسترس نیست/);
        assert.doesNotMatch(last().text, /PRIVATE/);
      } finally {
        useAccountSource(defaultAccountSource);
      }
      console.log("PASS: customer account in the bot links, toggles, unlinks and fails safely");
    }

    // 3c3) Telegram Premium: priced and on-request plans, never out-of-stock ones.
    {
      const { browse } = await import("../src/lib/telegram-catalog");
      let shown:
        | { text: string; rows: { callback_data?: string; url?: string; style?: string }[][] }
        | undefined;
      const ctx = {
        callbackQuery: { message: { message_id: 1, text: "old" } },
        answerCbQuery: async () => true,
        editMessageText: async (
          text: string,
          extra: { reply_markup: { inline_keyboard: never } },
        ) => {
          shown = { text, rows: extra.reply_markup.inline_keyboard };
          return true;
        },
      };
      const base = {
        inStock: true,
        availability: "ON_REQUEST",
        currency: "IRR",
        effectivePrice: 0,
        quoteRequired: true,
        supplierCheckoutEligible: false,
        label: "Upgrade to Telegram Premium",
      };
      const plans = [
        { ...base, id: "p12", durationDays: 365 },
        { ...base, id: "p3", durationDays: 90 },
        {
          ...base,
          id: "local6",
          durationDays: 180,
          availability: "LOCAL_STOCK",
          quoteRequired: false,
          effectivePrice: 25000000,
        },
        { ...base, id: "gone", durationDays: 30, availability: "OUT_OF_STOCK" },
        { ...base, id: "off", durationDays: 60, inStock: false },
        { ...base, id: "bad id", durationDays: 120 },
      ];
      const source = {
        categories: async () => [],
        products: async () => ({ items: [], totalPages: 1 }),
        compare: async (slugs: string[]) => {
          assert.deepEqual(slugs, ["telegram-premium"]);
          return [{ name: "Telegram Premium", slug: "telegram-premium", plans }];
        },
      };
      assert(
        await browse(ctx as never, "shop:premium", () => ({ text: "", rows: [] }), source as never),
      );
      const urls = shown!.rows.flat().flatMap((b) => (b.url ? [new URL(b.url)] : []));
      const chosen = urls.map((u) => u.searchParams.get("plan")).filter(Boolean);
      assert.deepEqual(chosen, ["p3", "local6", "p12"], "sorted by duration, unavailable hidden");
      const { siteUrl } = await import("../src/lib/telegram-site");
      const origin = new URL(siteUrl("/")).origin;
      assert(urls.every((u) => u.origin === origin && u.pathname.startsWith("/fa/")));
      assert.match(shown!.text, /۶ ماهه: ۲٬۵۰۰٬۰۰۰ تومان/);
      assert.match(shown!.text, /۳ ماهه: استعلام قیمت/);
      assert.match(shown!.text, /۱۲ ماهه/);
      assert.match(shown!.text, /کد ورود/);
      const data = shown!.rows.flat().flatMap((b) => (b.callback_data ? [b.callback_data] : []));
      assert(data.includes("shop:menu"));
      // No product: a support screen with a way back.
      source.compare = async () => [];
      await browse(ctx as never, "shop:premium", () => ({ text: "", rows: [] }), source as never);
      assert.match(shown!.text, /پلن فعالی/);
      assert(shown!.rows.flat().some((b) => b.callback_data === "shop:menu"));
    }

    // 3e) Premium emoji: every bot emoji is assignable, rewrite and safe fallback.
    {
      const fs = await import("node:fs");
      const path = await import("node:path");
      const emoji = await import("../src/telegram/emoji");
      // Every emoji in bot sources must be in the studio list.
      const files = [
        ...fs
          .readdirSync("apps/api/src/telegram")
          .map((f) => path.join("apps/api/src/telegram", f)),
        ...fs
          .readdirSync("apps/api/src/lib")
          .filter((f) => f.startsWith("telegram-"))
          .map((f) => path.join("apps/api/src/lib", f)),
        "apps/api/src/lib/agent.ts",
      ].filter((f) => f.endsWith(".ts") && !f.endsWith("emoji.ts"));
      const used = new Set<string>();
      for (const file of files)
        for (const match of fs
          .readFileSync(file, "utf8")
          .matchAll(/(?:[\u{1F1E6}-\u{1F1FF}]{2}|[\u{1F300}-\u{1FAFF}☀-➿⬀-⯿⌀-⏿←-⇿■-◿ℹ])/gu))
          used.add(match[0]);
      for (const ignored of ["→", "✓"]) used.delete(ignored);
      const listed = new Set<string>(emoji.botEmojis);
      const missing = [...used].filter((e) => !listed.has(e));
      assert.deepEqual(missing, [], "add new bot emoji to botEmojis");

      let saved = "";
      emoji.useEmojiStore({
        load: async () => saved || undefined,
        save: async (v) => void (saved = v),
      });
      await emoji.loadEmojis();
      assert.equal(emoji.premiumPayload("sendMessage", { chat_id: 1, text: "🛍 x" }), undefined);
      await emoji.setEmojis({
        "🛍": "5368324170671202286",
        "⭐️": "5368324170671202287",
        "😀": "1",
        "🔥": "bad",
      });
      assert.deepEqual(emoji.emojiState().map, {
        "🛍": "5368324170671202286",
        "⭐": "5368324170671202287",
      });
      assert.equal(JSON.parse(saved).map["🛍"], "5368324170671202286");
      const html = emoji.premiumHtml(
        '<b>🛍 فروشگاه</b> ⭐️ <code>🛍</code> <a href="https://x/🛍">🛍</a>',
      );
      assert.equal(
        html,
        '<b><tg-emoji emoji-id="5368324170671202286">🛍</tg-emoji> فروشگاه</b> <tg-emoji emoji-id="5368324170671202287">⭐️</tg-emoji> <code>🛍</code> <a href="https://x/🛍"><tg-emoji emoji-id="5368324170671202286">🛍</tg-emoji></a>',
      );
      // Plain text is escaped and switched to HTML only when something changes.
      const plain = emoji.premiumPayload("sendMessage", { chat_id: 1, text: "a<b> 🛍" })!;
      assert.equal(plain.parse_mode, "HTML");
      assert.equal(plain.text, 'a&lt;b&gt; <tg-emoji emoji-id="5368324170671202286">🛍</tg-emoji>');
      assert.equal(emoji.premiumPayload("sendMessage", { chat_id: 1, text: "plain" }), undefined);
      assert.equal(
        emoji.premiumPayload("sendMessage", { chat_id: 1, text: "🛍", parse_mode: "MarkdownV2" }),
        undefined,
      );
      assert.equal(emoji.premiumPayload("answerCallbackQuery", { text: "🛍" }), undefined);
      // Inline buttons get the icon and lose the leading emoji; reply keyboards stay as typed.
      const buttons = emoji.premiumPayload("editMessageReplyMarkup", {
        reply_markup: {
          inline_keyboard: [
            [
              { text: "🛍 محصولات", callback_data: "shop:home" },
              { text: "⭐️ پریمیوم", callback_data: "shop:premium" },
              { text: "🛍", callback_data: "x" },
              { text: "منو 🛍", callback_data: "y" },
            ],
          ],
        },
      })!;
      const row = (buttons.reply_markup as { inline_keyboard: Record<string, string>[][] })
        .inline_keyboard[0]!;
      assert.deepEqual(row[0], {
        text: "محصولات",
        callback_data: "shop:home",
        icon_custom_emoji_id: "5368324170671202286",
      });
      assert.equal(row[1]!.icon_custom_emoji_id, "5368324170671202287");
      assert.equal(row[2]!.text, "🛍", "a label that is only an emoji is kept");
      assert.equal(row[3]!.icon_custom_emoji_id, undefined);
      assert.equal(
        emoji.premiumPayload("sendMessage", {
          chat_id: 1,
          text: "x",
          reply_markup: { keyboard: [[{ text: "🛍 منو" }]] },
        }),
        undefined,
      );

      // The client wrapper: rewritten call first, unchanged call when Telegram rejects it.
      const calls: { method: string; payload: Record<string, unknown> }[] = [];
      let reject = true;
      const proto = {
        async callApi(method: string, payload: Record<string, unknown>) {
          calls.push({ method, payload });
          if (reject && JSON.stringify(payload).includes("tg-emoji"))
            throw Object.assign(new Error("Bad Request: DOCUMENT_INVALID"), {
              code: 400,
              description: "Bad Request: DOCUMENT_INVALID",
            });
          if (JSON.stringify(payload).includes("not-modified"))
            throw Object.assign(new Error("not modified"), {
              code: 400,
              description: "Bad Request: message is not modified",
            });
          return { ok: method };
        },
      };
      const client = Object.create(proto) as import("telegraf").Telegram;
      emoji.installPremiumEmoji(client);
      emoji.installPremiumEmoji(client);
      assert.deepEqual(await client.callApi("sendMessage", { chat_id: 1, text: "🛍" } as never), {
        ok: "sendMessage",
      });
      assert.equal(calls.length, 2, "rejected rewrite is retried once unchanged");
      assert.equal(calls[1]!.payload.text, "🛍");
      // Paused after a rejection: no rewrite until resumed.
      await client.callApi("sendMessage", { chat_id: 1, text: "🛍" } as never);
      assert.equal(calls.length, 3);
      emoji.resumePremiumEmoji();
      reject = false;
      await client.callApi("sendMessage", { chat_id: 1, text: "🛍" } as never);
      assert.match(String(calls.at(-1)!.payload.text), /tg-emoji/);
      // Errors unrelated to emoji are thrown, not retried, and do not pause.
      await assert.rejects(
        client.callApi("editMessageText", {
          chat_id: 1,
          message_id: 1,
          text: "🛍 not-modified",
        } as never),
        /not modified/,
      );
      await client.callApi("sendMessage", { chat_id: 1, text: "🛍" } as never);
      assert.match(String(calls.at(-1)!.payload.text), /tg-emoji/);
      await assert.rejects(
        client.callApi("getUpdates", { offset: 1 } as never).then(() => assert.fail("x")),
        /x/,
      );
      assert.deepEqual(calls.at(-1)!.payload, { offset: 1 });
      // Turned off: payloads pass unchanged.
      await emoji.setEmojiEnabled(false);
      assert.equal(emoji.premiumPayload("sendMessage", { chat_id: 1, text: "🛍" }), undefined);
      await emoji.setEmojiEnabled(true);

      // Studio flow through a bot: one by one with auto-advance, bulk, exits.
      const { Telegraf, Telegram } = await import("telegraf");
      const { registerEmojiStudio, packLinks } = await import("../src/telegram/emoji-studio");
      await emoji.clearEmojis();
      const original = Telegram.prototype.callApi;
      const sent: { method: string; payload: Record<string, unknown> }[] = [];
      Telegram.prototype.callApi = async function (
        method: string,
        payload: Record<string, unknown>,
      ) {
        sent.push({ method, payload });
        const text = String(payload.text ?? "");
        // Synthetic packs: an emoji pack, a sticker pack, and an unknown name.
        if (method === "getStickerSet") {
          if (payload.name === "OostaPack")
            return {
              name: "OostaPack",
              title: "Oosta <Pack>",
              sticker_type: "custom_emoji",
              stickers: [
                { emoji: "🛍", custom_emoji_id: "901" },
                { emoji: "🛍", custom_emoji_id: "902" },
                { emoji: "⚠️", custom_emoji_id: "903" },
                { emoji: "😀", custom_emoji_id: "904" },
                { emoji: "✅", custom_emoji_id: "905" },
              ],
            } as never;
          if (payload.name === "ClosePack")
            return {
              name: "ClosePack",
              title: "Close",
              sticker_type: "custom_emoji",
              stickers: [
                { emoji: "🔍", custom_emoji_id: "811" },
                { emoji: "🔧", custom_emoji_id: "812" },
                { emoji: "❌", custom_emoji_id: "813" },
                { emoji: "🔄", custom_emoji_id: "814" },
              ],
            } as never;
          if (payload.name === "Stickers")
            return { name: "Stickers", title: "S", sticker_type: "regular", stickers: [] } as never;
          throw Object.assign(new Error("400: Bad Request: STICKERSET_INVALID"), { code: 400 });
        }
        if (method === "getCustomEmojiStickers")
          return (payload.custom_emoji_ids as string[]).map((id) => ({
            custom_emoji_id: id,
            ...(id === "777" ? { set_name: "OostaPack" } : {}),
          })) as never;
        return (
          method === "sendMessage"
            ? {
                message_id: sent.length,
                date: 1,
                chat: { id: 77, type: "private" },
                text,
                entities: text.includes("tg-emoji")
                  ? [{ type: "custom_emoji", offset: 0, length: 1, custom_emoji_id: "1" }]
                  : [],
              }
            : true
        ) as never;
      } as typeof Telegram.prototype.callApi;
      try {
        const bot = new Telegraf("1:test");
        bot.botInfo = { id: 1, is_bot: true, first_name: "b", username: "b" } as never;
        emoji.installPremiumEmojiBot(bot);
        registerEmojiStudio(bot);
        let passed = 0;
        bot.on("message", () => void passed++);
        const from = { id: 77, is_bot: false, first_name: "a" };
        let update = 900;
        const say = (text: string, entities: unknown[] = []) =>
          bot.handleUpdate({
            update_id: ++update,
            message: {
              message_id: update,
              date: 1,
              chat: { id: 77, type: "private" },
              from,
              text,
              entities,
            },
          } as never);
        const tap = (data: string) =>
          bot.handleUpdate({
            update_id: ++update,
            callback_query: {
              id: "q",
              chat_instance: "c",
              from,
              data,
              message: { message_id: 5, date: 1, chat: { id: 77, type: "private" }, text: "old" },
            },
          } as never);
        const lastText = () =>
          String([...sent].reverse().find((c) => c.payload.text)?.payload.text ?? "");
        await say("/emoji", [{ type: "bot_command", offset: 0, length: 6 }]);
        assert.match(lastText(), /ایموجی‌های پریمیوم ربات/);
        await tap("emo:s:0");
        assert.match(lastText(), /✅/);
        // Premium ✅ arrives; the next emoji (⚠) is asked for right away.
        await say("😀", [{ type: "custom_emoji", offset: 0, length: 2, custom_emoji_id: "111" }]);
        assert.equal(emoji.emojiState().map["✅"], "111");
        assert.match(lastText(), /<b>⚠<\/b>/);
        assert.match(lastText(), /tg-emoji emoji-id="111"/, "the reply already uses it");
        assert(
          !sent.some((c) => /ذخیره شد، ولی/.test(String(c.payload.text))),
          "shown, no warning",
        );
        // Text without premium emoji while waiting gets a hint and is not passed on.
        await say("سلام");
        assert.match(lastText(), /ایموجی پریمیومی در پیام نبود/);
        assert.equal(passed, 0);
        // Bulk: known bases are assigned, unknown ones reported.
        await tap("emo:bulk");
        await say("🛍🔥😀", [
          { type: "custom_emoji", offset: 0, length: 2, custom_emoji_id: "222" },
          { type: "custom_emoji", offset: 2, length: 2, custom_emoji_id: "333" },
          { type: "custom_emoji", offset: 4, length: 2, custom_emoji_id: "444" },
        ]);
        assert.equal(emoji.emojiState().map["🛍"], "222");
        assert.equal(emoji.emojiState().map["🔥"], "333");
        assert.equal(Object.values(emoji.emojiState().map).includes("444"), false);
        assert.match(lastText(), /استفاده نمی‌شوند/);
        // A command leaves the studio and is handled normally.
        await say("/menu", [{ type: "bot_command", offset: 0, length: 5 }]);
        assert.equal(passed, 1);
        await say("سلام");
        assert.equal(passed, 2, "studio no longer waiting");
        // Remove one, then clear all after confirming.
        await tap("emo:d:0");
        assert.equal(emoji.emojiState().map["✅"], undefined);
        await tap("emo:clear");
        assert.equal(Object.keys(emoji.emojiState().map).length, 2, "clear asks first");
        await tap("emo:clearok");
        assert.deepEqual(emoji.emojiState().map, {});
        // Pack import by link: fills unset bot emoji from the whole pack, first id per base.
        await tap("emo:s:0");
        await say("😀", [{ type: "custom_emoji", offset: 0, length: 2, custom_emoji_id: "555" }]);
        assert.equal(emoji.emojiState().map["✅"], "555");
        await tap("emo:pack");
        await say("https://t.me/addemoji/OostaPack");
        assert.equal(emoji.emojiState().map["🛍"], "901");
        assert.equal(emoji.emojiState().map["⚠"], "903");
        assert.equal(emoji.emojiState().map["✅"], "555", "already set emoji are kept");
        assert.equal(Object.values(emoji.emojiState().map).includes("904"), false);
        assert.match(lastText(), /Oosta &lt;Pack&gt;/, "pack title is escaped");
        assert.match(lastText(), /دست نخوردند/);
        // Replace on request, once.
        await tap("emo:pr");
        assert.equal(emoji.emojiState().map["✅"], "905");
        // An emoji from a pack finds the pack; one without a public pack gets a hint.
        await emoji.clearEmojis();
        await tap("emo:pack");
        await say("😀", [{ type: "custom_emoji", offset: 0, length: 2, custom_emoji_id: "777" }]);
        assert.equal(emoji.emojiState().map["🛍"], "901");
        await say("😀", [{ type: "custom_emoji", offset: 0, length: 2, custom_emoji_id: "778" }]);
        assert.match(lastText(), /پک عمومی ندارند/);
        // A bot emoji the pack lacks takes the closest one, from the pack or
        // from a bot emoji already premium; exact matches still win.
        await emoji.clearEmojis();
        await emoji.setEmojis({ "⚙": "700" });
        await say("t.me/addemoji/ClosePack");
        const closeMap = emoji.emojiState().map;
        assert.equal(closeMap["🔎"], "811", "🔎 from a premium 🔍");
        assert.equal(closeMap["❌"], "813", "exact match");
        assert.equal(closeMap["✖"], "813", "✖ from ❌");
        assert.equal(closeMap["🔄"], "814");
        assert.equal(closeMap["🔁"], "814", "🔁 from 🔄");
        assert.equal(closeMap["⚙"], "700", "already set is kept");
        assert.equal(closeMap["🛠"], "700", "🛠 from the already set ⚙");
        assert.equal(closeMap["🛍"], undefined, "no close match stays plain");
        assert.match(lastText(), /نزدیک‌ترین/);
        assert.match(lastText(), /هنوز .* معمولی است: .*🛍/s);
        // Without a pack, "fill the rest" uses bot emoji that are already premium.
        await emoji.clearEmojis();
        await emoji.setEmojis({ "🔄": "600", "❌": "601" });
        await tap("emo:fill");
        assert.equal(emoji.emojiState().map["🔁"], "600");
        assert.equal(emoji.emojiState().map["✖"], "601");
        assert.equal(emoji.emojiState().map["⛔"], "601");
        assert.equal(emoji.emojiState().map["🛍"], undefined);
        assert.match(lastText(), /هنوز معمولی/);
        // Sticker packs and unknown names are reported, nothing changes.
        await emoji.clearEmojis();
        await say("t.me/addstickers/Stickers t.me/addemoji/Nope");
        assert.deepEqual(emoji.emojiState().map, {});
        assert.match(lastText(), /پک استیکر است/);
        assert.match(lastText(), /پیدا نشد/);
        // Outside the studio a message that is only a link is still imported,
        // and /emoji takes a link too; other text with a link passes on.
        await say("/menu", [{ type: "bot_command", offset: 0, length: 5 }]);
        const before = passed;
        await say("https://t.me/addemoji/OostaPack");
        assert.equal(emoji.emojiState().map["🛍"], "901");
        assert.equal(passed, before);
        await emoji.clearEmojis();
        await say("/emoji t.me/addemoji/OostaPack", [
          { type: "bot_command", offset: 0, length: 6 },
        ]);
        assert.equal(emoji.emojiState().map["🛍"], "901");
        await say("/menu", [{ type: "bot_command", offset: 0, length: 5 }]);
        await say("ببین t.me/addemoji/OostaPack رو");
        assert.equal(passed, before + 2, "a link inside other text goes to the agent");
        assert.deepEqual(packLinks("x t.me/addemoji/A_1 https://telegram.me/addemoji/A_1"), [
          "A_1",
        ]);
        await emoji.clearEmojis();
        for (const [key, list] of Object.entries(emoji.similarEmoji))
          assert(!list!.includes(key), key + " is not its own substitute");
        // Out-of-range slot does nothing.
        const count = sent.length;
        await tap("emo:s:999");
        assert(sent.slice(count).every((c) => c.method === "answerCallbackQuery"));
      } finally {
        Telegram.prototype.callApi = original;
      }
    }

    // 3d) Bot profile: store menu button for customers, admin scope, never throws.
    {
      const { configureProfile } = await import("../src/telegram/profile");
      const calls: { method: string; args: unknown[] }[] = [];
      const fake = new Proxy(
        {},
        {
          get:
            (_t, method: string) =>
            async (...args: unknown[]) => {
              calls.push({ method, args });
              if (method === "setMyShortDescription") throw new Error("synthetic failure");
              return true;
            },
        },
      );
      await configureProfile(fake as never, 4242);
      const buttons = calls.filter((c) => c.method === "setChatMenuButton");
      const customer = buttons.find((c) => !(c.args[0] as { chatId?: number }).chatId);
      const shop = (customer?.args[0] as { menuButton: { type: string; web_app: { url: string } } })
        .menuButton;
      assert.equal(shop.type, "web_app");
      assert.equal(new URL(shop.web_app.url).searchParams.get("utm_source"), "telegram");
      assert(buttons.some((c) => (c.args[0] as { chatId?: number }).chatId === 4242));
      const scoped = calls.find(
        (c) =>
          c.method === "setMyCommands" && (c.args[1] as { scope?: { chat_id?: number } })?.scope,
      );
      assert.equal((scoped?.args[1] as { scope: { chat_id: number } }).scope.chat_id, 4242);
      assert(
        calls.some((c) => c.method === "setMyDescription"),
        "continues after a failed step",
      );
    }

    // 4) Stop ends polling and in-flight work without throwing.
    await bot.stopBot();
    assert.equal(bot.telegramStatus().state, "stopped");
    console.log(
      "PASS: Telegram polling survives conflicts/resets, isolates slow chats, retries rate-limited alerts and stops cleanly",
    );
  } finally {
    await bot.stopBot();
    Telegram.prototype.callApi = original;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
