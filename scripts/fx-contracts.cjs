/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
require("tsx/cjs");
const {
  normalizeNavasan,
  fetchNavasan,
  usableFxRates,
  mayAttempt,
  FX_INTERVAL_MS,
  FX_MAX_RETRIES_PER_INCIDENT,
} = require("../apps/api/src/modules/suppliers/navasan.ts");
const now = new Date("2026-11-07T12:00:00Z");
const stamp = Math.floor(now.getTime() / 1000) - 7200;
const raw = {
  usd_sell: { value: "100000", timestamp: stamp },
  usdt: { value: "101000", timestamp: stamp - 60 },
  eur: { value: "108500", timestamp: stamp - 30 },
};
const snapshot = normalizeNavasan(raw, now);
assert.equal(snapshot.rates.USD.irr, "1000000");
assert.equal(snapshot.rates.USDT.irr, "1010000");
assert.equal(snapshot.rates.EUR.irr, "1085000");
assert.equal(snapshot.rates.USD.updatedAt, new Date(stamp * 1000).toISOString());
assert.equal(usableFxRates(snapshot, now.getTime()).USD, "1000000");
assert.equal(usableFxRates(snapshot, now.getTime()).EUR, "1085000");
assert.equal(
  normalizeNavasan({ eur_sell: { value: "109000", timestamp: stamp } }, now).rates.EUR.irr,
  "1090000",
);
assert.equal(
  normalizeNavasan(
    { eur_hav: { value: "110500", timestamp: stamp - 48 * 3600 } },
    now,
  ).rates.EUR.irr,
  "1105000",
);
assert.deepEqual(usableFxRates(snapshot, now.getTime() + 11 * 3600000), {});
assert.throws(() => normalizeNavasan({ error: "fixture" }, now));
assert.throws(() => normalizeNavasan({ usd_sell: { value: "-1", timestamp: stamp } }, now));
assert.throws(() => normalizeNavasan({ usd_sell: { value: "1", timestamp: stamp + 8000 } }, now));
const partial = normalizeNavasan({ usd_sell: raw.usd_sell }, now);
assert(!partial.rates.USDT, "Never peg USDT to USD");
const state = {
  attempts: [],
  createdAt: now.toISOString(),
  expiresAt: "2027-02-07T12:00:00Z",
  blocked: false,
  snapshot: null,
  lastError: null,
};
assert(mayAttempt(state, now.getTime()));
assert(
  !mayAttempt({ ...state, attempts: [now.toISOString()] }, now.getTime() + FX_INTERVAL_MS - 1),
);
assert(!mayAttempt({ ...state, blocked: true }, now.getTime()));
assert(!mayAttempt({ ...state, expiresAt: now.toISOString() }, now.getTime()));
assert(
  !mayAttempt(
    { ...state, attempts: Array(100).fill(new Date(now.getTime() - 86400000).toISOString()) },
    now.getTime(),
  ),
);
assert(
  mayAttempt(
    { ...state, attempts: [new Date(now.getTime() - 32 * 86400000).toISOString()] },
    now.getTime(),
  ),
);
const backoffFail1 = {
  ...state,
  lastError: "UNAVAILABLE",
  attempts: [now.toISOString()],
};
assert(!mayAttempt(backoffFail1, now.getTime() + 4 * 60000), "Retry must wait 5m after 1st failure");
assert(mayAttempt(backoffFail1, now.getTime() + 5 * 60000), "1st failure retries after 5m");
const backoffFail2 = {
  ...backoffFail1,
  attempts: [now.toISOString(), new Date(now.getTime() + 5 * 60000).toISOString()],
};
assert(!mayAttempt(backoffFail2, now.getTime() + 19 * 60000), "2nd failure waits 15m");
assert(mayAttempt(backoffFail2, now.getTime() + 20 * 60000), "2nd failure retries after 15m");
const backoffFail3 = {
  ...backoffFail2,
  attempts: [
    ...backoffFail2.attempts,
    new Date(now.getTime() + 20 * 60000).toISOString(),
  ],
};
assert(!mayAttempt(backoffFail3, now.getTime() + 79 * 60000), "3rd failure waits 60m");
assert(mayAttempt(backoffFail3, now.getTime() + 80 * 60000), "3rd failure retries after 60m");
assert(
  !mayAttempt(
    { ...backoffFail1, attempts: Array(100).fill(now.toISOString()) },
    now.getTime() + 24 * 3600000,
  ),
  "Backoff never bypasses monthly FX_BUDGET",
);
const usableSnapAt = new Date(now.getTime() - 6 * 3600000).toISOString();
const usableSnap = {
  fetchedAt: usableSnapAt,
  rates: { USD: { irr: "1000000", updatedAt: usableSnapAt } },
};
const backoffFail4WithUsable = {
  ...backoffFail3,
  snapshot: usableSnap,
  attempts: [
    ...backoffFail3.attempts,
    new Date(now.getTime() + 80 * 60000).toISOString(),
  ],
};
assert.equal(FX_MAX_RETRIES_PER_INCIDENT, 4);
assert(
  !mayAttempt(backoffFail4WithUsable, now.getTime() + 140 * 60000),
  "With usable FX still valid after 4 failures, wait for normal FX_INTERVAL_MS",
);
assert(
  mayAttempt(backoffFail4WithUsable, now.getTime() + 80 * 60000 + FX_INTERVAL_MS),
  "With usable FX, retry resumes after FX_INTERVAL_MS",
);
const backoffFail4Unusable = { ...backoffFail4WithUsable, snapshot: null };
assert(
  mayAttempt(backoffFail4Unusable, now.getTime() + 140 * 60000),
  "When no usable FX remains, must keep retrying hourly instead of waiting 8h",
);

function simulateOutage(outageMinutes) {
  const t0 = now.getTime();
  const sim = {
    createdAt: new Date(t0).toISOString(),
    expiresAt: "2027-02-07T12:00:00Z",
    attempts: [new Date(t0).toISOString()],
    blocked: false,
    snapshot: {
      fetchedAt: new Date(t0).toISOString(),
      rates: { USD: { irr: "1000000", updatedAt: new Date(t0).toISOString() } },
    },
    lastError: null,
  };
  const outageStart = 8 * 60;
  const outageEnd = outageStart + outageMinutes;
  let unpricedMinutes = 0;
  let recoveredAt = null;
  for (let m = 1; m <= 20 * 60; m++) {
    const t = t0 + m * 60000;
    if (mayAttempt(sim, t)) {
      sim.attempts = [...sim.attempts.filter((a) => Date.parse(a) > t - 31 * 86400000), new Date(t).toISOString()];
      if (m >= outageStart && m < outageEnd) {
        sim.lastError = "UNAVAILABLE";
      } else {
        sim.lastError = null;
        sim.snapshot = {
          fetchedAt: new Date(t).toISOString(),
          rates: { USD: { irr: "1000000", updatedAt: new Date(t).toISOString() } },
        };
        if (m >= outageEnd && recoveredAt === null) recoveredAt = m;
      }
    }
    if (!Object.keys(usableFxRates(sim.snapshot, t)).length) unpricedMinutes++;
  }
  return { unpricedMinutes, recoveryLagMinutes: recoveredAt === null ? Infinity : recoveredAt - outageEnd };
}

assert.equal(simulateOutage(30).unpricedMinutes, 0, "30m outage must leave 0m unpriced");
const out90 = simulateOutage(90);
assert(out90.unpricedMinutes <= 25, `90m outage unpriced ${out90.unpricedMinutes}m must stay <= 25m`);
for (const mins of [180, 360]) {
  const res = simulateOutage(mins);
  assert(
    res.recoveryLagMinutes <= 60,
    `${mins}m outage must recover within 60m after outage ends (got ${res.recoveryLagMinutes}m)`,
  );
}
async function transport() {
  const before = global.fetch;
  try {
    global.fetch = async (url, options) => {
      const u = new URL(url);
      assert.equal(u.origin, "https://api.navasan.tech");
      assert.equal(u.pathname, "/latest/");
      assert.equal(u.searchParams.get("api_key"), "SYNTHETIC-FX-KEY");
      assert.equal(options.redirect, "error");
      assert.equal(options.method, "GET");
      return new Response(JSON.stringify(raw), { status: 200 });
    };
    assert.equal((await fetchNavasan("SYNTHETIC-FX-KEY", now)).rates.USD.irr, "1000000");
    for (const status of [401, 429, 500]) {
      global.fetch = async () => new Response("SYNTHETIC-FX-KEY", { status });
      await assert.rejects(
        () => fetchNavasan("SYNTHETIC-FX-KEY", now),
        (e) =>
          !JSON.stringify(e).includes("SYNTHETIC-FX-KEY") &&
          !e.message.includes("SYNTHETIC-FX-KEY"),
      );
    }
    global.fetch = async () => {
      throw new Error("https://api.navasan.tech/?api_key=SYNTHETIC-FX-KEY");
    };
    await assert.rejects(
      () => fetchNavasan("SYNTHETIC-FX-KEY", now),
      (e) => !e.message.includes("SYNTHETIC-FX-KEY"),
    );
    console.log(
      "PASS: free FX units, source timestamps, partial currencies, quota pacing and sanitized HTTPS transport",
    );
  } finally {
    global.fetch = before;
  }
}
transport().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
