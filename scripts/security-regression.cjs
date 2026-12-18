/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
// Shared VPS otherwise rejects all writes outside explicit locations.
for (const [file, endpoint, methods] of [
  ["auth-session", "/api/auth/telegram/link", "POST"],
  ["auth-session", "/api/auth/telegram", "GET|HEAD|OPTIONS|PATCH|DELETE"],
  ["admin-catalog", "/api/admin/suppliers/delivery-guides", "GET|HEAD|OPTIONS|POST"],
]) {
  const conf = fs.readFileSync(path.join(__dirname, "../deploy/nginx/oosta-" + file + "-preview.conf"), "utf8");
  const block = conf.split("location = " + endpoint + " {")[1]?.split("\n}")[0];
  assert.ok(block, endpoint);
  assert.ok(block.includes("if ($scheme != https)"));
  assert.ok(block.includes("if ($request_method !~ ^(" + methods + ")$) { return 405; }"));
  assert.ok(block.includes("proxy_pass http://127.0.0.1:4400;"));
}
Object.assign(process.env, {
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://unused:unused@127.0.0.1:1/unused",
  JWT_SECRET: "regression-secret-for-local-testing-only",
  PAYMENT_PROVIDER: "zarinpal",
  ZARINPAL_MERCHANT_ID: "11111111-1111-4111-8111-111111111111",
  ZARINPAL_SANDBOX: "false",
  WEB_BASE_URL: "https://shop.example",
  TELEGRAM_ADMIN_ID: "12345",
  TELEGRAM_BOT_TOKEN: "12345:SYNTHETIC",
  BACKUP_INTERVAL_HOURS: "0",
  BACKUP_AGE_RECIPIENT: "",
  OPENROUTER_API_KEY: "synthetic-not-a-key",
});
require("tsx/cjs");
global.fetch = async () => {
  throw new Error("Unexpected network call blocked");
};
async function main() {
  for (const patch of [
    { JWT_SECRET: "replace-with-a-long-random-secret" },
    { ZARINPAL_SANDBOX: "true" },
  ]) {
    const result = spawnSync(
      process.execPath,
      ["-r", "tsx/cjs", "-e", "require('./apps/api/src/config/env.ts')"],
      {
        cwd: path.resolve(__dirname, ".."),
        env: { ...process.env, ...patch },
        encoding: "utf8",
        timeout: 10000,
      },
    );
    assert.notEqual(result.status, 0);
  }
  const { Telegram } = require("telegraf");
  const calls = [];
  Telegram.prototype.callApi = async function (method, payload) {
    calls.push({ method, payload });
    return { message_id: 1, date: 1, chat: { id: payload.chat_id, type: "private" } };
  };
  const { prisma } = require("../apps/api/src/lib/prisma.ts");
  prisma.order.findMany = async () => {
    throw new Error("Group must not read orders");
  };
  let lookup;
  const telegramEntry = require("../apps/api/src/bot.ts");
  telegramEntry.startBot(undefined, slugs => lookup(slugs), { polling: false });
  const bot = telegramEntry.telegramBot();
  bot.botInfo = { id: 888, is_bot: true, first_name: "Audit", username: "audit_bot" };
  const from = { id: 12345, is_bot: false, first_name: "Admin" };
  await bot.handleUpdate({
    update_id: 1,
    callback_query: {
      id: "test",
      chat_instance: "test",
      from,
      data: "orders",
      message: { message_id: 1, date: 1, chat: { id: -100123, type: "supergroup", title: "Test" } },
    },
  });
  assert(!calls.some((c) => c.method === "sendMessage"), "no reply in groups");
  assert(!calls.some((c) => JSON.stringify(c.payload).includes("Unauthorized")));
  const chat = async (id, text) => {
    const start = calls.length;
    await bot.handleUpdate({ update_id: 501, message: {
      message_id: 501, date: 1, chat: { id, type: "private" }, from: { ...from, id }, text,
      entities: text.startsWith("/") ? [{ type: "bot_command", offset: 0, length: text.split(" ")[0].length }] : [],
    } });
    return calls.slice(start).map(c => c.payload);
  };
  const local = { id:"starter", label:"ChatGpt Plus 1M Non Warrnaty", inStock:true, availability:"LOCAL_STOCK",
    currency:"IRR", effectivePrice:8500000, durationDays:30, quoteRequired:false };
  const estimate = { ...local, id:"business", label:"Business", durationDays:90,
    availability:"SUPPLIER_STOCK", quoteRequired:true, supplierCheckoutEligible:true,
    indicativePrice:{currency:"IRR", amount:12000000, expiresAt:new Date(Date.now()+60000).toISOString()} };
  lookup = async slugs => {
    assert(slugs.includes("chatgpt"));
    return [{ name:"ChatGPT", slug:"chatgpt", plans:[
      local, estimate, {...local, id:"disabled",inStock:false}, {...estimate,id:"expired",
        indicativePrice:{amount:50,currency:"IRR",expiresAt:"2020-01-01"}},
      {...local, id:"unknown",currency:"USD",effectivePrice:20},
      {...local, id:"paid",currency:"IRT",effectivePrice:1300000},
    ] }];
  };
  const tap = async (id, data) => {
    const start = calls.length;
    await bot.handleUpdate({update_id:510,callback_query:{id:"g",data,chat_instance:"c",
      from:{...from,id},message:{date:1,message_id:7,chat:{id,type:"private"}}}});
    return JSON.stringify(calls.slice(start).map(c=>c.payload));
  };
  const menu = (await chat(12345,"/admin"))[0];
  assert(menu?.reply_markup?.inline_keyboard, "admin workspace missing");
  assert.match(JSON.stringify(menu), /desk:sales/);
  // Customers get a Persian explanation, never the admin workspace.
  const denied = JSON.stringify(await chat(321,"/admin"));
  assert.match(denied,/فقط برای مدیر/);
  assert.doesNotMatch(denied,/Unauthorized|desk:/);
  const deniedTap = await tap(321,"desk:sales");
  assert.match(deniedTap,/فقط برای مدیر/);
  assert.doesNotMatch(deniedTap,/Unauthorized|desk:/);
  assert.doesNotMatch(await tap(12345,"desk:../settings"), /web_app|shop.example/);
  const links = new Set();
  for (const section of ["sales","store","growth","system"]) {
    const pages = JSON.parse(await tap(12345,"desk:"+section));
    for (const b of pages.flatMap(p=>p.reply_markup?.inline_keyboard.flat()??[])) {
      if(!b.web_app) continue;
      const link = new URL(b.web_app.url);
      assert.equal(link.origin,"https://shop.example");
      assert(!link.search);
      links.add(link.pathname);
    }
  }
  const root = path.resolve("apps/web/app/[locale]/admin");
  for(const entry of fs.readdirSync(root)) {
    if(fs.existsSync(path.join(root,entry,"page.tsx"))) assert(links.has("/fa/admin/"+entry),entry);
  }
  assert(links.has("/fa/admin/products/new") && links.has("/fa/admin/blog/new"));
  const browser = JSON.stringify(await chat(12345,"/panel"));
  assert.match(browser,/shop.example/);
  assert.doesNotMatch(browser,/web_app/);
  const previous = prisma.order.findMany;
  let reads = 0;
  prisma.order.findMany = async args => {
    reads++;
    assert.equal(args.take,7);
    assert.deepEqual(args.select,{id:true,paymentStatus:true});
    return Array.from({length:7},(_,i)=>({id:"order"+i,paymentStatus:"PAID",secret:"NEVER_ECHO"}));
  };
  await tap(321,"desk:orders:0");
  await tap(12345,"desk:orders:99999999");
  assert.equal(reads,0);
  const recent = await tap(12345,"desk:orders:0");
  assert.match(recent,/orders\/order0/);
  assert.match(recent,/desk:orders:1/);
  assert.doesNotMatch(recent,/order6|NEVER_ECHO/);
  prisma.order.findMany = previous;
  const deskFailure = await tap(12345,"desk:orders:1");
  assert.doesNotMatch(deskFailure,/Group must/);
  assert.match(deskFailure,/انجام نشد|دریافت نشد/);
  assert.match(JSON.stringify(await chat(321, "/start")), /guide:menu/);
  assert.match(await tap(321,"guide:code"), /بودجه/);
  const choice = JSON.stringify(await chat(321,"۸۵۰٬۰۰۰"));
  assert.match(choice,/ضمانت لاگین اوستا ای آی/);
  assert.match(choice,/chatgpt\?plan=starter/);
  assert.doesNotMatch(choice, /plan=(?:business|expired|disabled|unknown|paid)/);
  const compare = JSON.stringify(await chat(322,"مقایسه پلن جیپیتی تا ۱٫۲ میلیون تومان"));
  assert.match(compare,/plan=business/);
  assert.match(compare,/تخمینی/);
  assert.match(compare,/۳۰ روز/);
  assert.match(compare,/۹۰ روز/);
  assert.match(compare,/۶۰ روز بیشتر/);
  assert.doesNotMatch(compare,/plan=paid/);
  assert.match(await tap(323,"guide:p-chatgpt:1300000"),/plan=paid/);
  assert.doesNotMatch(await tap(321,"orders"),/callback_data|سفارش‌های اخیر/);
  // In-bot catalog: only purchasable plans, cheapest first, each with a way back;
  // the purchase is a site link with the plan preselected.
  const planList = await tap(340,"shop:p:chatgpt:s");
  assert.match(planList,/shop:v:chatgpt:s:0/);
  assert.match(planList,/shop:v:chatgpt:s:2/);
  assert.doesNotMatch(planList,/shop:v:chatgpt:s:3/);
  assert.match(planList,/۳ پلن/);
  assert.match(planList,/shop:home/);
  assert.match(planList,/shop:menu/);
  const card = JSON.parse(await tap(340,"shop:v:chatgpt:s:0")).at(-1);
  const buy = card.reply_markup.inline_keyboard.flat().find((b) => b.url);
  const buyUrl = new URL(buy.url);
  assert.equal(buyUrl.origin + buyUrl.pathname, "https://shop.example/fa/products/chatgpt");
  assert.equal(buyUrl.searchParams.get("plan"), "starter");
  assert.equal(buy.style, "success");
  assert.match(JSON.stringify(card), /shop:p:chatgpt:s/);
  assert.match(JSON.stringify(card), /درگاه/);
  const lastPlan = JSON.parse(await tap(340,"shop:v:chatgpt:s:2")).at(-1);
  assert.equal(new URL(lastPlan.reply_markup.inline_keyboard.flat().find((b) => b.url).url).searchParams.get("plan"), "paid");
  // A stale or out-of-range plan falls back to the plan list; bad data does nothing.
  assert.match(await tap(340,"shop:v:chatgpt:s:9"),/shop:v:chatgpt:s:0/);
  assert.doesNotMatch(await tap(340,"shop:p:../orders:s"),/plan=|shop:v|سفارش‌های اخیر/);
  assert.doesNotMatch(await tap(340,"shop:v:chatgpt:s:0:x"),/plan=/);
  assert.match(await tap(340,"shop:menu"),/به اوستا خوش آمدی/);
  // The premium emoji studio is admin-only.
  for (const data of ["emo:home", "emo:clearok", "emo:s:0", "emo:pack", "emo:pr", "emo:fill"]) {
    const studio = await tap(341, data);
    assert.match(studio, /فقط برای مدیر/);
    assert.doesNotMatch(studio, /ایموجی‌های پریمیوم ربات|emo:/);
  }
  assert.doesNotMatch(JSON.stringify(await chat(341, "/emoji")), /emo:|ایموجی‌های پریمیوم ربات/);
  // A customer's pack link is never read as an emoji pack.
  for (const text of ["https://t.me/addemoji/OostaPack", "/emoji t.me/addemoji/OostaPack"]) {
    const before = calls.length;
    assert.doesNotMatch(JSON.stringify(await chat(341, text)), /emo:|ایموجی ربات پریمیوم شد/);
    assert(!calls.slice(before).some((c) => /StickerSet|CustomEmojiStickers/.test(c.method)), "customer pack link is not read");
  }
  assert.doesNotMatch(await tap(321,"guide:p-../orders"),/plan=|سفارش‌های اخیر/);
  assert.match(JSON.stringify(await chat(322,"برنامه نویسی تا ۸۰۰ هزار تومان")),/پیدا نکردم/);
  assert.doesNotMatch(JSON.stringify(await chat(324,"برنامه نویسی -۹۰۰۰۰۰ تومان")),/plan=/);
  assert.match(JSON.stringify(await chat(12345,"/guide")),/guide:menu|guide:code/);
  assert.match(JSON.stringify(await chat(331,"۸۵۰ هزار تومان")),/guide:code:850000/);
  assert.match(JSON.stringify(await chat(331,"برنامه نویسی")),/plan=starter/);
  assert.match(JSON.stringify(await chat(325,"برنامه نویسی")),/بودجه/);
  assert.match(JSON.stringify(await chat(12345,"برنامه نویسی تا یک میلیون تومان")),/plan=starter/);
  assert.match(await tap(12345,"guide:code"),/بودجه/);
  assert.match(JSON.stringify(await chat(12345,"تا ۱ میلیون")),/plan=starter/);
  assert.match(await tap(326,"guide:code:all"),/plan=paid/);
  const {readBudget}=require("../apps/api/src/lib/telegram-advisor.ts");
  for (const invalid of ["3,50","1.5","۴ تا ۵ میلیون","-۵۰۰","۱۲ ریال","0","1234567890123456"]) {
    assert.equal(readBudget(invalid),null);
  }
  assert.equal(readBudget("٢ میلیون"),2000000);
  assert.equal(readBudget("۲ و نیم میلیون"),2500000);
  const beforeRanking = lookup;
  const variant = { access: "PERSONAL", fulfillment: "ACCOUNT", delivery: "AUTOMATIC", warranty: {kind:"NONE"} };
  const aiPro = { ...local, id:"gemini90", label:"CDK GOOGLE AI PRO 3M", durationDays:90,
    variant:{...variant,fulfillment:"CODE"} };
  lookup = async () => [
    {slug:"chatgpt",name:"ChatGPT",plans:[{...local,variant}]},
    {slug:"gemini",name:"Gemini",plans:[aiPro,{...aiPro,id:"xiaomi",label:"Xiaomi Gemini Pro CDK 3 months no warranty",effectivePrice:11000000}]},
  ];
  const rec = (await chat(441,"برنامه نویسی تا ۲ میلیون تومان"))[0];
  assert.match(rec.text,/پیشنهاد.*Gemini AI Pro/);
  assert.match(rec.text,/۶۰ روز بیشتر/);
  assert.match(rec.text,/کد فعال‌سازی/);
  assert.match(rec.text,/حساب آماده/);
  assert.doesNotMatch(rec.text,/CDK|1M|Warrnaty|Xiaomi|3M/);
  const recUrl = new URL(rec.reply_markup.inline_keyboard[0][0].url);
  assert.equal(recUrl.pathname, "/fa/products/gemini");
  assert.equal(recUrl.searchParams.get("plan"), "gemini90");
  // The best match is highlighted and the visit is attributed to the bot.
  assert.equal(rec.reply_markup.inline_keyboard[0][0].style, "primary");
  assert.equal(recUrl.searchParams.get("utm_source"), "telegram");
  assert.match(rec.reply_markup.inline_keyboard[1][0].text,/ChatGPT Plus/);
  const ready = (await chat(441,"حساب آماده می‌خوام"))[0];
  assert.match(ready.text,/پیشنهاد من <b>ChatGPT Plus/);
  assert.match(ready.text,/۲٬۰۰۰٬۰۰۰/);
  assert.doesNotMatch(JSON.stringify(ready),/gemini90/);
  assert.match(JSON.stringify(await chat(441,"کد فعال سازی می‌خوام")),/gemini90/);
  const variants = (await chat(442,"مقایسه جمنای"))[0];
  assert.match(variants.text,/شیائومی/);
  assert.match(variants.text,/ضمانت لاگین اوستا ای آی/);
  lookup = async () => [{slug:"chatgpt",name:"ChatGPT",plans:[
    {...local,label:"<a> Test & Plan",id:"normal",variant},
    {...aiPro,id:"card",label:"Gemini Plus 12M (Card Needed)",effectivePrice:100000},
  ]}];
  const safe = (await chat(443,"برنامه نویسی تا دو میلیون"))[0];
  assert.equal(new URL(safe.reply_markup.inline_keyboard[0][0].url).searchParams.get("plan"), "normal");
  assert.doesNotMatch(safe.text,/<a>/);
  // Three turns, with cheaper partial matches, undocumented and contradictory warranties.
  const warranty = {kind:"WARRANTED",days:30,coverage:"FULL"};
  const covered = {...local, label:"ChatGPT Plus", id:"covered",variant:{...variant,warranty}};
  const candidates = [
    {...local,variant},
    {...covered,id:"card",label:"Plus (Card Needed)"},
    {...covered,id:"hiddenCard",activationTerms:"برای فعال‌سازی نیاز به کارت بانکی دارید"},
    {...covered,id:"redeem",variant:{...aiPro.variant,warranty}},
    {...covered,id:"conflict",label:"Plus (NW)"},
    {...covered,id:"unknown",label:"Plus FW",variant},
    {...covered,id:"expensive",effectivePrice:21000000},
  ];
  lookup = async () => [{slug:"chatgpt",name:"ChatGPT",plans:candidates}];
  const ask = async (id,text) => (await chat(id,text))[0];
  const plans = msg => msg.reply_markup.inline_keyboard.flat()
    .filter(b=>b.url?.includes("?plan=")).map(b=>new URL(b.url).searchParams.get("plan"));
  await ask(450,"برای برنامه‌نویسی با بودجه ۲ میلیون تومن چی پیشنهاد می‌دی؟");
  await ask(450,"حساب آماده می‌خوام");
  const noMatch = await ask(450,"کارت ندارم و حساب آماده با ضمانت میخوام");
  assert.deepEqual(plans(noMatch), []);
  for (const phrase of ["برنامه‌نویسی","۲٬۰۰۰٬۰۰۰","حساب آماده","بدون نیاز به کارت","ضمانت","پیدا نکردم"])
    assert(noMatch.text.includes(phrase),phrase);
  assert.deepEqual(plans(await ask(450,"بدون ضمانت نمی‌خوام")), []);
  assert.deepEqual(plans(await ask(450,"تا ۳ میلیون تومان")), ["expensive"]);
  assert.deepEqual(plans(await ask(451,"برای برنامه نویسی با گارانتی تا ۲ میلیون حساب آماده میخوام کارت ندارم")), []);
  assert.match(await tap(451,"guide:code:2000000"),/پیدا نکردم/);
  assert(plans(await ask(451,"الان کارت دارم")).includes("card"));
  candidates.push(covered);
  assert.deepEqual(plans(await ask(450,"تا ۲ میلیون تومان")), ["covered"]);
  assert.deepEqual(plans(await ask(452,"کارت ندارم برای برنامه نویسی تا دو میلیون حساب آماده با ضمانت")),["covered"]);
  assert.deepEqual(plans(await ask(452,"کد فعال‌سازی میخوام")),["redeem"]);
  assert(plans(await ask(450,"ضمانت لازم نیست")).includes("starter"));
  await tap(452,"guide:menu");
  assert(plans(await ask(452,"برنامه نویسی تا دو میلیون")).includes("starter"));
  candidates.push({...covered,id:"short",effectivePrice:7000000,variant:{...variant,warranty:{kind:"WARRANTED",days:7,coverage:"LOGIN"}}});
  assert.deepEqual(plans(await ask(453,"برای برنامه نویسی، تا ۲ میلیون، حساب آماده با ضمانت ۳۰ روزه میخوام، کارت ندارم")),["covered"]);
  assert.deepEqual(plans(await ask(453,"ضمانت حداقل ۴۵ روزه میخوام")),[]);
  assert.deepEqual(plans(await ask(454,"برنامه نویسی تا دو میلیون حساب آماده با ضمانت کامل و بدون کارت")),["covered"]);
  assert.deepEqual(plans(await ask(455,"برنامه نویسی تا دو میلیون حساب آماده با ضمانت کامل و بدون کارت و تحویل فوری")),["covered"]);
  lookup = beforeRanking;
  await chat(12345,"/menu");
  lookup = async () => { throw new Error("offline"); };
  assert.match(await tap(321,"guide:code:all"), /دریافت قیمت ممکن نشد/);
  const raw = prisma.$queryRaw;
  const find = prisma.product.findMany;
  prisma.$queryRaw = async () => [{ id: "p", slug: "chatgpt" }];
  prisma.product.findMany = async ({ where }) => {
    assert.equal(where.isActive, true);
    return [{ name: "ChatGPT", slug: "chatgpt", id: "p" }];
  };
  // Customer links follow WEB_BASE_URL instead of a hard-coded domain.
  const started = JSON.stringify(await chat(222, "/start"));
  assert.match(started, /shop.example\/fa\/products/);
  assert.doesNotMatch(started, /oostaai.store/);
  // The welcome opens the store inside Telegram and links orders and support.
  const welcome = (await chat(227, "/start"))[0];
  const welcomeButtons = welcome.reply_markup.inline_keyboard.flat();
  const store = welcomeButtons.find((b) => b.web_app);
  assert.equal(new URL(store.web_app.url).origin, "https://shop.example");
  // The catalog inside the bot is the highlighted first action.
  const browseButton = welcome.reply_markup.inline_keyboard[0][0];
  assert.equal(browseButton.callback_data, "shop:home");
  assert.equal(browseButton.style, "primary");
  assert(welcomeButtons.some((b) => b.callback_data === "me:home"));
  assert(welcomeButtons.some((b) => b.url && new URL(b.url).pathname === "/fa/support"));
  assert(welcomeButtons.every((b) => !b.callback_data || /^(?:guide|shop|fx|me):/.test(b.callback_data)));
  assert(welcomeButtons.some((b) => b.callback_data === "shop:premium"));
  assert(welcomeButtons.some((b) => b.callback_data === "fx:home"));
  assert.equal(welcome.parse_mode, "HTML");
  // "My account" in the bot: the account comes from the tapping chat's link only.
  const chatLinks = { 228: { userId: "u-alice", notify: true, user: { name: "Alice", role: "USER", suspendedAt: null } } };
  const orderQueries = [];
  const guardedOrders = prisma.order.findMany;
  const linkModel = prisma.telegramLink;
  prisma.telegramLink = { findUnique: async ({ where }) => chatLinks[Number(where.chatId)] ?? null };
  prisma.order.findMany = async (args) => {
    orderQueries.push(args.where);
    return [{ id: "order-alice-1", createdAt: new Date(0), paymentStatus: "PAID", totalAmount: 50000, currency: "IRR",
      items: [{ product: { name: "ChatGPT <Plus>" } }] }];
  };
  try {
    const unlinked = await tap(227, "me:orders");
    assert.match(unlinked, /dashboard\/security/);
    assert.doesNotMatch(unlinked, /order-alice|ChatGPT/);
    assert.equal(orderQueries.length, 0, "an unlinked chat reads no orders");
    const own = await tap(228, "me:orders");
    assert.deepEqual(orderQueries, [{ userId: "u-alice" }]);
    assert.match(own, /ChatGPT &lt;Plus&gt;/);
    assert.match(own, /dashboard\/orders\/order-alice-1/);
    // Forged data cannot pick another account or reach the orders screen.
    for (const forged of ["me:orders:u-bob", "me:orders u-bob", "me:o:order-bob"])
      assert.doesNotMatch(await tap(227, forged), /order-alice|سفارش‌های اخیر/);
    assert.equal(orderQueries.length, 1);
    // A malformed or unknown link code links nothing.
    assert.match(JSON.stringify(await chat(229, "/start link_../../x")), /نامعتبر است یا منقضی/);
    // Groups get nothing.
    const start = calls.length;
    await bot.handleUpdate({update_id:511,callback_query:{id:"g",data:"me:orders",chat_instance:"c",
      from:{...from,id:228},message:{date:1,message_id:7,chat:{id:-100555,type:"supergroup"}}}});
    assert(!calls.slice(start).some((c) => /order-alice/.test(JSON.stringify(c.payload))));
    assert.equal(orderQueries.length, 1);
  } finally {
    prisma.order.findMany = guardedOrders;
    prisma.telegramLink = linkModel;
  }
  // Questions with punctuation and filler words still find the product.
  // Customers open a found product's plans inside the bot.
  assert.match(JSON.stringify(await chat(226, "قیمت اکانت جیپیتی چنده؟")), /shop:p:chatgpt:s/);
  const { searchTerm } = require("../apps/api/src/lib/telegram-store.ts");
  assert.equal(searchTerm("قیمت اکانت جمنای چنده؟"), "جمنای");
  assert.equal(searchTerm("/search مایکروسافت ۳۶۵"), "مایکروسافت ۳۶۵");
  assert.equal(searchTerm("لطفا اشتراک کلود میخوام"), "کلود");
  assert.match(JSON.stringify(await chat(223, "خرید جیپیتی")), /shop:p:chatgpt:s/);
  assert.match(JSON.stringify(await chat(12345, "/link ChatGPT")), /products\/chatgpt/);
  assert.doesNotMatch(JSON.stringify(await chat(224, "/orders")), /callback_data|سفارش‌های اخیر/);
  prisma.$queryRaw = async () => { throw new Error("PRIVATE-ERROR"); };
  const failed = JSON.stringify(await chat(225, "Gemini"));
  assert.match(failed, /shop.example/);
  assert.doesNotMatch(failed, /PRIVATE-ERROR|callback_data/);
  // A rate-limited customer is told once per window instead of being ignored.
  for (let i = 0; i < 12; i++) assert.equal((await chat(777, "/start")).length, 1);
  assert.match(JSON.stringify(await chat(777, "/start")), /چند لحظه/);
  assert.equal((await chat(777, "/start")).length, 0, "one notice per window");
  // During a restore customers hear why, once; the admin gets Persian text.
  const maintenance = require("../apps/api/src/lib/maintenance.ts");
  await maintenance.beginMaintenance();
  try {
    assert.match(JSON.stringify(await chat(778, "جیپیتی")), /به‌روزرسانی/);
    assert.equal((await chat(778, "جیپیتی")).length, 0, "one maintenance notice per window");
    assert.match(JSON.stringify(await tap(779, "guide:menu")), /به‌روزرسانی/);
    const adminDuringRestore = JSON.stringify(await chat(12345, "/status"));
    assert.match(adminDuringRestore, /بازیابی/);
    assert.doesNotMatch(adminDuringRestore, /retry shortly/);
  } finally {
    maintenance.endMaintenance();
  }
  console.log("PASS: customer bot uses WEB_BASE_URL links, Persian denials, rate-limit and maintenance notices and tolerant search terms");
  const tickets = prisma.ticket.count;
  const queues = [prisma.order, prisma.customInvoice, prisma.walletTopup, prisma.review, prisma.supplierFulfillment];
  const savedCounts = queues.map(m=>m.count);
  queues.forEach((m,i)=>{m.count = async ()=> i+1;});
  prisma.ticket.count = async () => 3;
  const inbox = await tap(12345,"desk:queue");
  assert.match(inbox, /فاکتور نیازمند اقدام: <b>۲<\/b>/);
  assert.match(inbox, /orders#supplier-orders/);
  assert.match(inbox, /شارژ منتظر بررسی: <b>۳<\/b>/);
  assert.match(inbox, /نظر منتظر تأیید: <b>۴<\/b>/);
  assert.match(inbox, /پیگیری تأمین‌کننده: <b>۵<\/b>/);
  assert.match(JSON.stringify(await chat(12345, "/today")), /تیکت باز: <b>۳<\/b>/);
  // The main menu shows the same queues and fits on one screen.
  const home = JSON.parse(await tap(12345, "desk:home")).at(-1);
  assert.match(home.text, /تیکت باز: ۳/);
  assert(home.reply_markup.inline_keyboard.length <= 6, "compact main menu");
  assert.doesNotMatch(JSON.stringify(await chat(226, "/today")), /تیکت باز|callback_data/);
  prisma.ticket.count = tickets;
  queues.forEach((m,i)=>{m.count=savedCounts[i];});
  prisma.$queryRaw = raw;
  prisma.product.findMany = find;
  for (const [index, caption] of ["do not restore", "restore"].entries()) {
    await bot.handleUpdate({
      update_id: 2 + index,
      message: {
        message_id: 2 + index,
        date: 1,
        from,
        chat: { id: 12345, type: "private" },
        caption,
        document: {
          file_id: "test",
          file_unique_id: "test",
          file_name: "x/../../target.sql",
          file_size: 10,
        },
      },
    });
  }
  assert(!calls.some((c) => c.method === "getFile"));
  assert(
    !calls.some((c) =>
      c.payload.reply_markup?.inline_keyboard
        ?.flat()
        .some((button) => button.callback_data?.startsWith("restore_confirm_")),
    ),
  );
  const clicked = async (data, updateId) =>
    bot.handleUpdate({
      update_id: updateId,
      callback_query: {
        id: String(updateId),
        chat_instance: "test",
        from,
        data,
        message: { message_id: updateId, date: 1, chat: { id: 12345, type: "private" } },
      },
    });
  await clicked("restore", 4);
  assert(calls.some((c) => c.payload.text?.includes("بازیابی از تلگرام غیرفعال است")));
  await clicked("restore_confirm_abcdefabcdefabcdefabcdef", 6);
  assert(
    calls.some(
      (c) =>
        c.method === "answerCallbackQuery" &&
        c.payload.text?.includes("بازیابی از تلگرام غیرفعال است"),
    ),
  );
  await clicked("backup", 5);
  assert(calls.some((c) => c.payload.text?.includes("کلید عمومی بکاپ تنظیم نشده")));
  assert(!calls.some((c) => ["getFile", "sendDocument"].includes(c.method)));
  console.log("PASS: production guards, private chat and backup fails closed without encryption");
  const settings = new Map();
  prisma.siteSetting.findMany = async () => [...settings].map(([key, value]) => ({ key, value }));
  prisma.siteSetting.upsert = async ({ create }) => {
    settings.set(create.key, create.value);
    return create;
  };
  const audits = [];
  const originalTransaction = prisma.$transaction;
  prisma.$transaction = async (operations) =>
    typeof operations === "function"
      ? operations({
          siteSetting: prisma.siteSetting,
          auditLog: { create: async ({ data }) => (audits.push(data), data) },
        })
      : Promise.all(operations);
  let step = 0;
  global.fetch = async () =>
    Response.json({
      choices: [
        {
          message:
            step++ % 2 === 0
              ? {
                  role: "assistant",
                  content: null,
                  tool_calls: [
                    {
                      id: "write",
                      type: "function",
                      function: {
                        name: "update_payment_settings",
                        arguments: '{"cardHolder":"UNAPPROVED"}',
                      },
                    },
                  ],
                }
              : { role: "assistant", content: "Approval required" },
        },
      ],
    });
  const {
    runAgent,
    pendingAgentActions,
    approveAgentAction,
  } = require("../apps/api/src/lib/agent.ts");
  const approvals = new Set();
  await runAgent("Summarize only; do not change settings", { approvals });
  assert.equal(settings.has("pay.cardHolder"), false);
  const [unattributed] = pendingAgentActions(approvals);
  assert(unattributed.description.includes("UNAPPROVED"));
  // Payment settings change only as the configured site admin, never anonymously.
  await assert.rejects(approveAgentAction(unattributed.id), /SUPPLIER_TELEGRAM_ADMIN_USER_ID/);
  assert.equal(settings.has("pay.cardHolder"), false);
  const attributed = new Set();
  await runAgent("Summarize only; do not change settings", { approvals: attributed });
  const [action] = pendingAgentActions(attributed);
  await approveAgentAction(action.id, { actorId: "fixture-admin", actorType: "ADMIN", ip: null });
  assert.equal(settings.get("pay.cardHolder"), "UNAPPROVED");
  assert.equal(audits.at(-1)?.actorId, "fixture-admin");
  assert.doesNotMatch(JSON.stringify(audits), /UNAPPROVED/);
  await assert.rejects(approveAgentAction(action.id));
  // A rejected proposal can no longer be approved.
  const rejected = new Set();
  await runAgent("Summarize only; do not change settings", { approvals: rejected });
  const [toReject] = pendingAgentActions(rejected);
  const { discardAgentAction } = require("../apps/api/src/lib/agent.ts");
  assert.equal(discardAgentAction(toReject.id), true);
  await assert.rejects(approveAgentAction(toReject.id, { actorId: "fixture-admin", actorType: "ADMIN", ip: null }));
  assert(!pendingAgentActions(rejected).length);
  await assert.rejects(
    require("../apps/api/src/lib/gatewayConfig.ts").patchGatewayConfig({ zarinpalSandbox: true }),
  );
  prisma.$transaction = originalTransaction;
  console.log("PASS: model mutations require single-use approval; runtime sandbox blocked");
  const { inject } = require("light-my-request");
  const { createApp } = require("../apps/api/src/app.ts");
  const app = createApp();
  for (const url of ["/auth/me", "/orders", "/tickets", "/admin/stats", "/admin/suppliers"]) {
    const response = await inject(app, { method: "GET", url, remoteAddress: "203.0.113.45" });
    assert.equal(response.statusCode, 401);
    assert.match(response.headers["cache-control"] || "", /no-store/, `${url} must not be cached`);
  }
  const malformedQuote = await inject(app, {
    method: "POST",
    url: "/supplier-quotes",
    remoteAddress: "203.0.113.46",
    headers: { "content-type": "application/json" },
    payload: "{",
  });
  assert.equal(malformedQuote.statusCode, 400);
  assert.match(
    malformedQuote.headers["cache-control"] || "",
    /no-store/,
    "Private quote parser errors must never be cached",
  );
  console.log("PASS: authentication, account, order and admin responses are never cached");
  const failure = new Error("Synthetic API key database outage");
  const originalLookup = prisma.apiKey.findUnique;
  prisma.apiKey.findUnique = async () => {
    throw failure;
  };
  try {
    let result;
    await require("../apps/api/src/middleware/auth.ts").authenticate(
      { headers: { authorization: "Bearer oosta_sk_synthetic" } },
      {},
      (error) => {
        result = error;
      },
    );
    assert.equal(
      result,
      failure,
      "API-key infrastructure failures must not be reported as bad credentials",
    );
  } finally {
    prisma.apiKey.findUnique = originalLookup;
  }
  console.log("PASS: API-key database outages preserve the session error contract");

  // C2 + N1: CGNAT login limiter (per IP+identifier, skipSuccessfulRequests) + coarse per-IP failure cap
  const express = require("express");
  const {
    createLoginIpRateLimiter,
    createLoginRateLimiter,
    globalRateLimiter,
  } = require("../apps/api/src/middleware/rateLimit.ts");
  const rlApp = express();
  rlApp.use(express.json());
  rlApp.use(globalRateLimiter);
  rlApp.post("/auth/login", createLoginIpRateLimiter(), createLoginRateLimiter(), (req, res) => {
    if (req.body.ok) res.json({ ok: true });
    else res.status(401).json({ error: { code: "INVALID_CREDENTIALS" } });
  });
  rlApp.get("/products/:id/image", (_req, res) => res.status(200).send("ok"));
  rlApp.get("/auth/session", (_req, res) => res.json({ user: null }));

  for (let i = 0; i < 15; i++) {
    const okLogin = await inject(rlApp, {
      method: "POST",
      url: "/auth/login",
      remoteAddress: "198.51.100.7",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ identifier: `buyer${i}@example.invalid`, ok: true }),
    });
    assert.equal(okLogin.statusCode, 200, `Successful login #${i} from shared IP must not 429`);
  }
  for (let i = 0; i < 10; i++) {
    const badLogin = await inject(rlApp, {
      method: "POST",
      url: "/auth/login",
      remoteAddress: "198.51.100.7",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ identifier: i === 0 ? "Victim@Example.Invalid" : "victim@example.invalid", ok: false }),
    });
    assert.equal(badLogin.statusCode, 401);
  }
  const blockedLogin = await inject(rlApp, {
    method: "POST",
    url: "/auth/login",
    remoteAddress: "198.51.100.7",
    headers: { "content-type": "application/json" },
    payload: JSON.stringify({ identifier: "victim@example.invalid", ok: false }),
  });
  assert.equal(blockedLogin.statusCode, 429, "11th failed login for same IP+identifier must 429");
  const otherBuyer = await inject(rlApp, {
    method: "POST",
    url: "/auth/login",
    remoteAddress: "198.51.100.7",
    headers: { "content-type": "application/json" },
    payload: JSON.stringify({ identifier: "other@example.invalid", ok: false }),
  });
  assert.equal(otherBuyer.statusCode, 401, "CGNAT IP block on one account must not lock other users");

  // Iranian mobile variants (+98 / Persian digits / leading 0) must share one bucket.
  for (let i = 0; i < 5; i++) {
    const faPhone = await inject(rlApp, {
      method: "POST",
      url: "/auth/login",
      remoteAddress: "198.51.100.9",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ identifier: "۰۹۱۲۳۴۵۶۷۸۹", ok: false }),
    });
    assert.equal(faPhone.statusCode, 401);
  }
  for (let i = 0; i < 5; i++) {
    const intlPhone = await inject(rlApp, {
      method: "POST",
      url: "/auth/login",
      remoteAddress: "198.51.100.9",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ identifier: "+989123456789", ok: false }),
    });
    assert.equal(intlPhone.statusCode, 401);
  }
  const blockedPhone = await inject(rlApp, {
    method: "POST",
    url: "/auth/login",
    remoteAddress: "198.51.100.9",
    headers: { "content-type": "application/json" },
    payload: JSON.stringify({ identifier: "09123456789", ok: false }),
  });
  assert.equal(blockedPhone.statusCode, 429, "Equivalent phone variants must share the login limiter bucket");

  // Coarse per-IP cap (100 failures across distinct identifiers from one IP -> 101st returns 429).
  for (let i = 0; i < 100; i++) {
    const spray = await inject(rlApp, {
      method: "POST",
      url: "/auth/login",
      remoteAddress: "198.51.100.10",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ identifier: `spray${i}@example.invalid`, ok: false }),
    });
    assert.equal(spray.statusCode, 401);
  }
  const sprayBlocked = await inject(rlApp, {
    method: "POST",
    url: "/auth/login",
    remoteAddress: "198.51.100.10",
    headers: { "content-type": "application/json" },
    payload: JSON.stringify({ identifier: "spray100@example.invalid", ok: false }),
  });
  assert.equal(sprayBlocked.statusCode, 429, "Coarse per-IP failure cap must stop credential stuffing across accounts");
  for (let i = 0; i < 320; i++) {
    const imgRes = await inject(rlApp, {
      method: "GET",
      url: `/products/p${i}/image?v=1`,
      remoteAddress: "198.51.100.8",
    });
    assert.equal(imgRes.statusCode, 200, "Product image reads must be exempt from global limiter");
  }
  console.log("PASS: CGNAT-safe login rate limiter and exempt image/session reads");

  // C3: versioned product image gets immutable Cache-Control
  const { productImage } = require("../apps/api/src/modules/catalog/catalog.controller.ts");
  const origFindProduct = prisma.product.findUnique;
  prisma.product.findUnique = async () => ({
    imageData: Buffer.from("webp"),
    imageMimeType: "image/webp",
  });
  try {
    const makeRes = () => {
      const headers = {};
      return {
        headers,
        setHeader(k, v) {
          headers[k.toLowerCase()] = v;
        },
        send() {
          return this;
        },
      };
    };
    const versioned = makeRes();
    await productImage({ params: { id: "p1" }, query: { v: "12345" } }, versioned);
    assert.equal(versioned.headers["cache-control"], "public, max-age=31536000, immutable");
    const unversioned = makeRes();
    await productImage({ params: { id: "p1" }, query: {} }, unversioned);
    assert.equal(unversioned.headers["cache-control"], "public, max-age=3600, stale-while-revalidate=86400");
  } finally {
    prisma.product.findUnique = origFindProduct;
  }
  console.log("PASS: versioned product images use immutable Cache-Control");

  // I3: prevent binary blob includes (product: true / receipts: true) across apps/api/src
  const apiSrcRoot = path.resolve(__dirname, "../apps/api/src");
  const walkTs = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? walkTs(full) : entry.name.endsWith(".ts") ? [full] : [];
    });
  for (const file of walkTs(apiSrcRoot)) {
    const src = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(
      src,
      /\b(?:product|receipts)\s*:\s*true\b/,
      `${path.relative(apiSrcRoot, file)} must omit binary blobs instead of product:true/receipts:true`,
    );
  }
  console.log("PASS: no unscoped product:true or receipts:true blob queries in apps/api/src");

  // N5: behavioral catalog cache verification (hits, invalidation, and non-caching of rejections)
  const {
    invalidateCatalogCache,
    listCategories,
  } = require("../apps/api/src/modules/catalog/catalog.service.ts");
  const prevCatalogCache = process.env.CATALOG_CACHE;
  const origCategoryFindMany = prisma.category.findMany;
  const origProductGroupBy = prisma.product.groupBy;
  let dbCatCalls = 0;
  let shouldFailCat = false;
  process.env.CATALOG_CACHE = "on";
  invalidateCatalogCache();
  prisma.category.findMany = async () => {
    dbCatCalls++;
    if (shouldFailCat) throw new Error("transient failure");
    return [{ id: "c1", name: "Cat", slug: "cat" }];
  };
  prisma.product.groupBy = async () => [{ categoryId: "c1", _count: { _all: 2 } }];
  try {
    const first = await listCategories();
    const second = await listCategories();
    assert.equal(first.length, 1);
    assert.equal(second[0].productCount, 2);
    assert.equal(dbCatCalls, 1, "Repeated listCategories() within TTL must hit cache");

    invalidateCatalogCache();
    await listCategories();
    assert.equal(dbCatCalls, 2, "invalidateCatalogCache() must evict cached categories");

    invalidateCatalogCache();
    shouldFailCat = true;
    await assert.rejects(() => listCategories(), /transient failure/);
    shouldFailCat = false;
    await listCategories();
    assert.equal(dbCatCalls, 4, "Rejected loader must not be cached");
  } finally {
    invalidateCatalogCache();
    if (prevCatalogCache === undefined) delete process.env.CATALOG_CACHE;
    else process.env.CATALOG_CACHE = prevCatalogCache;
    prisma.category.findMany = origCategoryFindMany;
    prisma.product.groupBy = origProductGroupBy;
  }
  console.log("PASS: catalog TTL cache hits, invalidation, and rejection non-caching");

  // N7: /health and /health/ready strip operational metadata for public callers
  const { healthRouter } = require("../apps/api/src/routes/health.ts");
  const origQueryRaw = prisma.$queryRaw;
  const origSiteSettingFindMany = prisma.siteSetting.findMany;
  const origSiteSettingFindUnique = prisma.siteSetting.findUnique;
  const origPlanFindMany = prisma.productPlan.findMany;
  prisma.$queryRaw = async () => [{ "?column?": 1 }];
  prisma.siteSetting.findMany = async () => [];
  prisma.siteSetting.findUnique = async () => null;
  prisma.productPlan.findMany = async () => [];
  const healthApp = express();
  healthApp.use("/health", healthRouter);
  try {
    const pubHealth = await inject(healthApp, {
      method: "GET",
      url: "/health",
      remoteAddress: "198.51.100.55",
    });
    assert.equal(pubHealth.statusCode, 200);
    const pubHealthJson = JSON.parse(pubHealth.body);
    assert.equal(pubHealthJson.status, "ok");
    assert.equal("uptime" in pubHealthJson, false, "Public /health must omit uptime");

    const pubReady = await inject(healthApp, {
      method: "GET",
      url: "/health/ready",
      remoteAddress: "198.51.100.55",
    });
    assert.equal(pubReady.statusCode, 200);
    const pubReadyJson = JSON.parse(pubReady.body);
    assert.deepEqual(Object.keys(pubReadyJson), ["status"]);

    const internalReady = await inject(healthApp, {
      method: "GET",
      url: "/health/ready",
      remoteAddress: "127.0.0.1",
    });
    assert.equal(internalReady.statusCode, 200);
    const internalReadyJson = JSON.parse(internalReady.body);
    assert.equal(internalReadyJson.database, "connected");
    assert.equal(typeof internalReadyJson.suppliers.changedMappings, "number");
  } finally {
    prisma.$queryRaw = origQueryRaw;
    prisma.siteSetting.findMany = origSiteSettingFindMany;
    prisma.siteSetting.findUnique = origSiteSettingFindUnique;
    prisma.productPlan.findMany = origPlanFindMany;
  }
  console.log("PASS: health endpoints redact operational metadata for public requests");

  await prisma.$disconnect();
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
