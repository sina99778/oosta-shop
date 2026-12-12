import { prisma } from "../../lib/prisma";
import { notifyAdmin } from "../../bot";
import { AppError } from "../../utils/httpError";
import {
  fetchNavasan,
  fxStateSchema,
  mayAttempt,
  usableFxRates,
  FX_BUDGET,
  FX_EUR_MAX_AGE_MS,
  FX_INTERVAL_MS,
  FX_MAX_AGE_MS,
  FX_WINDOW_MS,
  type FxState,
} from "./navasan";
import type { Pricing } from "./pricing";

export const FX_SETTING_KEY = "fx.navasan.free";
function parseState(value: string): FxState {
  try {
    return fxStateSchema.parse(JSON.parse(value));
  } catch {
    throw new AppError(
      503,
      "FX_STATE_INVALID",
      "Exchange rate cache requires administrator review",
    );
  }
}
async function readState() {
  const row = await prisma.siteSetting.findUnique({ where: { key: FX_SETTING_KEY } });
  return row ? parseState(row.value) : null;
}
function newState(now: Date): FxState {
  const expiry = new Date(now);
  expiry.setUTCMonth(expiry.getUTCMonth() + 3);
  return {
    createdAt: now.toISOString(),
    expiresAt: expiry.toISOString(),
    attempts: [],
    blocked: false,
    snapshot: null,
    lastError: null,
  };
}
const FX_ALERT_COOLDOWN_MS = 2 * 3600000;
const FX_BUDGET_ALERT_COOLDOWN_MS = 12 * 3600000;
const FX_LOW_BUDGET_THRESHOLD = 5;
const FX_STALE_WARN_AGE_MS = 6 * 3600000;
let lastFxAlertAt = 0;
let lastFxBudgetAlertAt = 0;

function maybeAlertFx(message: string, now = Date.now()) {
  if (!process.env.TELEGRAM_BOT_TOKEN?.trim()) return;
  if (now - lastFxAlertAt < FX_ALERT_COOLDOWN_MS) return;
  lastFxAlertAt = now;
  void notifyAdmin(message).catch(() => {});
}

function maybeAlertLowBudget(remaining: number, now = Date.now()) {
  if (!process.env.TELEGRAM_BOT_TOKEN?.trim()) return;
  if (now - lastFxBudgetAlertAt < FX_BUDGET_ALERT_COOLDOWN_MS) return;
  lastFxBudgetAlertAt = now;
  void notifyAdmin(
    `⚠️ بودجهٔ ماهانهٔ دریافت نرخ نوسان رو به اتمام است: فقط ${remaining} درخواست از سقف ${FX_BUDGET} باقی مانده.`,
  ).catch(() => {});
}

export async function refreshNavasan(force = false) {
  const key = process.env.NAVASAN_API_KEY?.trim();
  if (!key) return;
  // Commit the quota reservation BEFORE network I/O, including failures and process crashes.
  const reserved = await prisma.$transaction(async (tx) => {
    const [lock] = await tx.$queryRaw<
      { locked: boolean }[]
    >`SELECT pg_try_advisory_xact_lock(hashtext(${FX_SETTING_KEY})) AS locked`;
    if (!lock.locked) return false;
    const row = await tx.siteSetting.findUnique({ where: { key: FX_SETTING_KEY } });
    const now = new Date(),
      state = row ? parseState(row.value) : newState(now);
    const recentCount = state.attempts.filter(
      (t) => Date.parse(t) > now.getTime() - FX_WINDOW_MS,
    ).length;
    if (
      state.blocked ||
      Date.parse(state.expiresAt) <= now.getTime() ||
      recentCount >= FX_BUDGET
    )
      return false;
    if (!force && !mayAttempt(state, now.getTime())) return false;
    state.attempts = state.attempts.filter((t) => Date.parse(t) > now.getTime() - FX_WINDOW_MS);
    state.attempts.push(now.toISOString());
    await tx.siteSetting.upsert({
      where: { key: FX_SETTING_KEY },
      create: { key: FX_SETTING_KEY, value: JSON.stringify(state) },
      update: { value: JSON.stringify(state) },
    });
    return true;
  });
  if (!reserved) return;
  let snapshot: FxState["snapshot"] = null,
    lastError: FxState["lastError"] = null;
  try {
    snapshot = await fetchNavasan(key);
  } catch (error) {
    const code = error instanceof AppError ? error.code : "";
    lastError =
      code === "FX_AUTH"
        ? "AUTH"
        : code === "FX_LIMIT"
          ? "LIMIT"
          : code === "FX_INVALID"
            ? "INVALID"
            : "UNAVAILABLE";
  }
  const savedState = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${FX_SETTING_KEY}))`;
    const row = await tx.siteSetting.findUniqueOrThrow({ where: { key: FX_SETTING_KEY } });
    const state = parseState(row.value);
    if (snapshot) state.snapshot = snapshot;
    state.lastError = lastError;
    if (lastError === "AUTH") state.blocked = true;
    await tx.siteSetting.update({
      where: { key: FX_SETTING_KEY },
      data: { value: JSON.stringify(state) },
    });
    return state;
  });
  const nowMs = Date.now();
  const ageMs = savedState.snapshot ? nowMs - Date.parse(savedState.snapshot.fetchedAt) : Infinity;
  if (lastError) {
    const ageLabel = Number.isFinite(ageMs) ? `${Math.round(ageMs / 60000)} دقیقه` : "نامشخص";
    maybeAlertFx(
      `⚠️ خطا در دریافت نرخ ارز نوسان (${lastError}). عمر آخرین نرخ: ${ageLabel}. تلاش مجدد خودکار با backoff فعال است.`,
      nowMs,
    );
  } else if (ageMs >= FX_STALE_WARN_AGE_MS) {
    maybeAlertFx(`⚠️ نرخ ارز بیش از ۶ ساعت به‌روزرسانی موفق نداشته است.`, nowMs);
  }
  const usedLast31Days = savedState.attempts.filter(
    (t) => Date.parse(t) > nowMs - FX_WINDOW_MS,
  ).length;
  const remainingBudget = Math.max(0, FX_BUDGET - usedLast31Days);
  if (remainingBudget < FX_LOW_BUDGET_THRESHOLD) {
    maybeAlertLowBudget(remainingBudget, nowMs);
  }
}
export async function fxStatus() {
  const state = await readState(),
    now = Date.now();
  return {
    source: "NAVASAN_FREE" as const,
    configured: !!process.env.NAVASAN_API_KEY?.trim(),
    snapshot: state?.snapshot ?? null,
    lastError: state?.lastError ?? null,
    blocked: state?.blocked ?? false,
    expiresAt: state?.expiresAt ?? null,
    usedLast31Days: state?.attempts.filter((t) => Date.parse(t) > now - FX_WINDOW_MS).length ?? 0,
    budget: FX_BUDGET,
    intervalHours: FX_INTERVAL_MS / 3600000,
    nextAttemptAt: state?.attempts.length
      ? new Date(Math.max(...state.attempts.map(Date.parse)) + FX_INTERVAL_MS).toISOString()
      : null,
  };
}
export async function publicFxRates(now = Date.now()) {
  const state = await readState();
  const snapshot = state && !state.blocked && Date.parse(state.expiresAt) > now ? state.snapshot : null;
  const usable = usableFxRates(snapshot, now);
  const usdCode = usable.USD ? "USD" : usable.USDT ? "USDT" : null;
  const buildEntry = (irrStr: string | undefined, updatedAt: string | undefined) => {
    if (!irrStr || !updatedAt) return undefined;
    const irr = Math.round(Number(irrStr));
    if (!Number.isFinite(irr) || irr <= 0) return undefined;
    return { irr, toman: Math.round(irr / 10), updatedAt };
  };
  const usd = usdCode
    ? buildEntry(usable[usdCode], snapshot?.rates[usdCode]?.updatedAt)
    : undefined;
  const eurRaw = snapshot?.rates.EUR;
  const eurValid =
    eurRaw &&
    Date.parse(snapshot.fetchedAt) <= now + 60000 &&
    Date.parse(eurRaw.updatedAt) <= now + 60000 &&
    now - Date.parse(eurRaw.updatedAt) < FX_EUR_MAX_AGE_MS;
  const eur = eurValid ? buildEntry(eurRaw.irr, eurRaw.updatedAt) : undefined;
  return {
    available: Boolean(usd || eur),
    fetchedAt: snapshot?.fetchedAt ?? null,
    currencies: {
      ...(usd ? { USD: usd } : {}),
      ...(eur ? { EUR: eur } : {}),
    },
  };
}

export async function quotePricing(policy: Pricing, now = Date.now()) {
  if (policy.rateSource !== "NAVASAN_FREE")
    return {
      policy,
      fx: null,
      rateExpiresAt: Date.parse(policy.updatedAt) + policy.ttlSeconds * 1000,
    };
  const state = await readState();
  if (
    !process.env.NAVASAN_API_KEY?.trim() ||
    !state?.snapshot ||
    state.blocked ||
    Date.parse(state.expiresAt) <= now
  )
    throw new AppError(503, "PRICING_UNAVAILABLE", "Sampled exchange rate is unavailable");
  const sampledRates = usableFxRates(state.snapshot, now);
  const referenceCurrency = sampledRates.USDT ? "USDT" : "USD";
  const referenceRate = sampledRates[referenceCurrency];
  const referenceTime = state.snapshot.rates[referenceCurrency]?.updatedAt;
  if (!referenceRate || !referenceTime)
    throw new AppError(503, "PRICING_UNAVAILABLE", "Sampled exchange rate is too old");
  // Navasan pricing uses fresh Tether as the Toman reference for USD-listed supplier costs.
  const rates = { ...sampledRates, USD: referenceRate };
  return {
    // Fresh estimate calculation time is separate from the explicitly disclosed original FX times.
    policy: { ...policy, rates, updatedAt: new Date(now).toISOString(), ttlSeconds: 60 },
    fx: {
      source: "NAVASAN_FREE" as const,
      referenceCurrency,
      sampled: true,
      fetchedAt: state.snapshot.fetchedAt,
      updatedAt: referenceTime,
      refreshIntervalHours: 8,
    },
    rateExpiresAt: Math.min(Date.parse(referenceTime) + FX_MAX_AGE_MS, Date.parse(state.expiresAt)),
  };
}
export function startFxRefresh(): () => void {
  if (!process.env.NAVASAN_API_KEY?.trim()) return () => {};
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await refreshNavasan();
    } catch {
      console.error("[fx] refresh unavailable; private state retained");
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), 60000);
  timer.unref();
  return () => clearInterval(timer);
}
