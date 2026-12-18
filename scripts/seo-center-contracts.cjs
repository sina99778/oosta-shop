/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
process.env.TSX_TSCONFIG_PATH = require("node:path").resolve(
  __dirname,
  "../apps/web/tsconfig.json",
);
require("tsx/cjs");
const { readMetrics, totals, auditCatalog, compareDays } = require("../apps/web/lib/seo-center.ts");
const { rankSummary } = require("../apps/web/lib/seo-ranks.ts");
const sampleRanks = [
  ["2026-12-01", "brand", "irn", "MOBILE", 1, 10, 4, null],
  ["2026-12-01", "brand", "irn", "MOBILE", 1, 10, 4, "/fa"],
  ["2026-12-01", "brand", "ita", "DESKTOP", 0, 30, 8, null],
  ["2026-12-09", "brand", "irn", "MOBILE", 0, 10, 7, null],
];
const ranks = rankSummary(sampleRanks, "2026-12-14", "irn", "MOBILE", 7);
assert.equal(ranks.get("brand").change, 3);
assert.equal(ranks.get("brand").before.impressions, 10);
assert.equal(ranks.get("brand").after.impressions, 10);
assert.equal(rankSummary(sampleRanks, "2026-12-14", "", "", 7).get("brand").before.position, 7);
assert.equal(rankSummary(sampleRanks, "2026-12-14", "other", "", 7).get("brand").change, null);
assert.equal(rankSummary(sampleRanks, "2026-12-16", "", "", 7, "2026-12-09").has("brand"), false);
assert.equal(
  rankSummary(sampleRanks, "2026-12-14", "", "", 7, "2026-12-07").get("brand").change,
  0,
);
const csv =
  "Date,Clicks,Impressions,CTR,Position\r\n2026-12-01,2,10,20%,5\r\n2026-12-02,0,0,,\r\n2026-12-03,1,30,3.3%,9";
const rows = readMetrics(csv).rows;
assert.deepEqual(totals(rows), { clicks: 3, impressions: 40, ctr: 7.5, position: 8 });
assert.equal(
  readMetrics('Top queries,Clicks,Impressions,CTR,Position\n"one, two",1,2,50%,1').rows[0].key,
  "one, two",
);
for (const invalid of [
  "bad",
  csv.replace("2,10", "-1,10"),
  csv.replace("2,10", "abc,10"),
  csv.replace("2026-12-01", "2026-14-31"),
  csv.replace("2026-12-02", "2026-12-01"),
])
  assert.throws(() => readMetrics(invalid));
assert.equal(compareDays(rows, 1).current.clicks, 1);
assert.equal(compareDays(rows, 7), null);
const sample = {
  id: "p",
  slug: "test",
  name: "Test",
  description: "[x](/fa/products/gone)",
  metaTitle: "duplicate",
  shortDescription: "one",
  metaDescription: null,
  hasImage: false,
  planCount: 1,
  specCount: 0,
};
const audit = auditCatalog([sample, { ...sample, slug: "valid", id: "v" }], [], []);
assert(audit[0].issues.includes("duplicate"));
assert(audit[0].broken.includes("/fa/products/gone"));
assert(audit[0].issues.includes("thin"));
console.log("PASS: SEO metrics, invalid input, comparison, duplicate content and link audit");
