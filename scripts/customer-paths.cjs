/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const web = (p) => fs.readFileSync("apps/web/components/" + p + ".tsx", "utf8");
const { parseMoney } = require("../apps/web/lib/money-input.ts");
const { planDisplayLabel, purchasePlanLabel } = require("../apps/web/lib/product-variant.ts");
const { searchDestination } = require("../apps/web/lib/catalog-editorial.ts");
const test = require("node:test");
test("FX timestamps stay on Tehran time across server and browser zones", () => {
  const { formatDate } = require("../apps/web/lib/format.ts");
  const original = process.env.TZ;
  try {
    for (const zone of ["UTC", "Europe/Rome", "America/New_York"]) {
      process.env.TZ = zone;
      assert.match(formatDate("2026-12-15T11:22:41Z", "fa"), /۱۴:۵۲/);
      assert.match(formatDate("2026-12-15T11:22:41Z", "en"), /2:52/);
    }
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});
test("Deployment standby serves the same API without polling or scheduled work", () => {
  const entry = fs.readFileSync("apps/api/src/standby.ts", "utf8");
  assert.match(entry, /createApp\(\).listen/);
  assert.match(entry, /initAdminSender\(\)/);
  assert.doesNotMatch(entry, /startBot|setInterval|\.start\(|migrate deploy/);
});
test("Localized inputs never concatenate fractional digits", () => {
  for (const raw of ["۱۲٫۵", "١٢٫٥", "12.50"]) assert.equal(parseMoney(raw), 12.5);
  for (const raw of [
    "-25",
    "۱۲,۵",
    "1 2",
    "2e4",
    "20.001",
    "1..2",
    "0",
    "100001",
    "12USD",
    "1,23,456",
  ])
    assert.ok(Number.isNaN(parseMoney(raw)));
  assert.equal(parseMoney("۱٬۲۰۰٬۰۰۰", true), 1200000);
  assert.ok(Number.isNaN(parseMoney("۱۲٫۵", true)));
});
test("Search routes categories and services only for exact intent", () => {
  assert.equal(searchDestination("خرید اکانت هوش مصنوعی"), "/products?category=ai-tools");
  assert.equal(searchDestination("پرداخت ارزی"), "/currency-payment");
  assert.equal(searchDestination("خرید جیپیتی"), null);
});
test("Narrow price cards reserve a full column per long price", () => {
  const css = fs.readFileSync("apps/web/components/ai-guide.module.css","utf8");
  assert.match(css,/repeat\(auto-fit, minmax\(min\(100%, 10rem\), 1fr\)\)/);
});
test("A damaged title cannot turn a warranty into subscription duration", () => {
  const label = "ChatGPT Plus 1 th ng warranty 15D";
  assert.equal(purchasePlanLabel(label,true),"ChatGPT Plus");
  assert.equal(purchasePlanLabel(label,false),"ChatGPT Plus");
  const {purchaseTrustSummary}=require("../apps/web/lib/product-variant.ts");
  const summary=purchaseTrustSummary({label,durationDays:15,quoteRequired:true},"fa");
  assert.match(summary.access,/تأیید مدت/);
  assert.doesNotMatch(summary.access,/۱۵ روز/);
});
test("Customer plan names", () => {
  assert.equal(planDisplayLabel("ChatGPT Plus 1 th ng", true), "ChatGPT Plus ۱ th ng");
  assert.equal(purchasePlanLabel("ChatGPT Plus 1 th ng", true), "ChatGPT Plus ۱ ماهه");
  assert.match(purchasePlanLabel("Gemini Plus (Need card) 12 h hold", true), /کارت/);
});
test("Viewport action escapes the blurred card", () =>
  assert.match(web("product-purchase-action"), /createPortal\([\s\S]*document.body/));
test("Offer links and delivery are bound to displayed plan", () => {
  const view = web("products-bento");
  assert.match(view, /offerHref\(spotlight\)/);
  assert.match(view, /product.priceDelivery/);
  assert.doesNotMatch(view, /product.type === "ACCOUNT" && product.inStock/);
});
