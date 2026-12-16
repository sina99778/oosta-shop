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
