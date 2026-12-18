// Supervised long polling for the Telegram bot.
//
// Telegraf's own launch() stops for good on a 409 conflict (two pollers during a
// deploy), a 401, or a getMe failure at boot, and it handles every update of a
// batch before fetching the next one, so one slow handler (AI agent, media upload)
// stalls every chat. This poller retries with backoff, keeps per-chat ordering,
// runs different chats concurrently and reports an outage when polling stays down.
// Pure: Telegram access is injected, so it is testable without network.
import type { Update } from "telegraf/types";
import { classifyTelegramError, describeFailure, type TelegramFailure } from "./errors";

export type PollerState =
  | "idle"
  | "starting"
  | "running"
  | "retrying"
  | "conflict"
  | "unauthorized"
  | "stopped";

export type PollerStatus = {
  state: PollerState;
  since: number;
  lastPollAt: number | null;
  /** Consecutive failed attempts; 0 while healthy. */
  failures: number;
  /** Failed attempts since start. */
  retries: number;
  lastError: string | null;
  pending: number;
};

export type PollingApi = {
  /** Connect: resolve bot identity and remove any webhook. Repeated after a conflict. */
  start(): Promise<void>;
  getUpdates(
    offset: number,
    timeoutSeconds: number,
    signal: AbortSignal,
    limit?: number,
  ): Promise<Update[]>;
};

export type OutageEvent =
  | { kind: "down"; reason: string; sinceMs: number }
  | { kind: "recovered"; downMs: number };

export type PollerOptions = {
  api: PollingApi;
  handle: (update: Update) => Promise<void>;
  /** Updates handled at the same time across different chats. */
  concurrency?: number;
  /** Stop fetching while this many updates are queued or running. */
  maxPending?: number;
  pollTimeoutSeconds?: number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  random?: () => number;
  now?: () => number;
  log?: (line: string) => void;
  onOutage?: (event: OutageEvent) => void;
  outageAfterMs?: number;
  drainMs?: number;
};

export const defaultSleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    timer.unref?.();
    signal.addEventListener("abort", done, { once: true });
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
  });

export function retryDelay(failure: TelegramFailure, attempt: number, random = Math.random) {
  const grow = (base: number, max: number) =>
    Math.min(max, base * 2 ** Math.min(attempt - 1, 16)) * (1 + 0.2 * random());
  switch (failure.kind) {
    case "rateLimited":
      return failure.retryAfterMs;
    case "conflict":
      return Math.round(grow(5_000, 60_000));
    case "unauthorized":
      return 300_000;
    default:
      return Math.round(grow(1_000, 300_000));
  }
}

// Messages from one chat stay in order; callback taps get their own lane so an
// approval button is not stuck behind a long AI request from the same chat.
export function laneOf(update: Update): string {
  if ("callback_query" in update) {
    const query = update.callback_query;
    return "cb:" + (query.message?.chat.id ?? query.from.id);
  }
  for (const value of Object.values(update)) {
    if (!value || typeof value !== "object") continue;
    const body = value as { chat?: { id?: number }; from?: { id?: number } };
    if (typeof body.chat?.id === "number") return "chat:" + body.chat.id;
    if (typeof body.from?.id === "number") return "user:" + body.from.id;
  }
  return "global";
}

export function createPoller(options: PollerOptions) {
  const {
    api,
    handle,
    concurrency = 8,
    maxPending = 100,
    pollTimeoutSeconds = 50,
    sleep = defaultSleep,
    random = Math.random,
    now = Date.now,
    log = (line: string) => console.error(line),
    onOutage,
    outageAfterMs = 5 * 60_000,
    drainMs = 10_000,
  } = options;

  const stopper = new AbortController();
  const lanes = new Map<string, Promise<void>>();
  const slotWaiters: Array<() => void> = [];
  const capacityWaiters: Array<() => void> = [];
  let running = 0;
  let pending = 0;
  let offset = 0;
  let loop: Promise<void> | undefined;
  let stopping = false;
  let downSince: number | null = null;
  let outageReported = false;
  const status: PollerStatus = {
    state: "idle",
    since: now(),
    lastPollAt: null,
    failures: 0,
    retries: 0,
    lastError: null,
    pending: 0,
  };

  function setState(state: PollerState) {
    if (status.state !== state) {
      status.state = state;
      status.since = now();
    }
  }

  function acquire(): Promise<void> {
    if (running < concurrency) {
      running++;
      return Promise.resolve();
    }
    return new Promise((resolve) => slotWaiters.push(resolve));
  }
  function release() {
    const next = slotWaiters.shift();
    if (next) next();
    else running--;
  }

  function dispatch(update: Update) {
    const key = laneOf(update);
    pending++;
    status.pending = pending;
    const previous = lanes.get(key) ?? Promise.resolve();
    const tail: Promise<void> = previous
      .then(async () => {
        await acquire();
        try {
          await handle(update);
        } catch {
          log("[telegram] update handler failed");
        } finally {
          release();
        }
      })
      .finally(() => {
        pending--;
        status.pending = pending;
        if (lanes.get(key) === tail) lanes.delete(key);
        capacityWaiters.splice(0).forEach((wake) => wake());
      });
    lanes.set(key, tail);
  }

  async function poll(): Promise<Update[]> {
    const request = new AbortController();
    const cancel = () => request.abort();
    stopper.signal.addEventListener("abort", cancel, { once: true });
    const watchdog = setTimeout(cancel, (pollTimeoutSeconds + 15) * 1000);
    watchdog.unref?.();
    try {
      const updates = await api.getUpdates(offset, pollTimeoutSeconds, request.signal);
      if (!Array.isArray(updates)) throw new Error("Invalid getUpdates response");
      return updates;
    } catch (error) {
      if (!stopping && request.signal.aborted)
        throw Object.assign(new Error("getUpdates timed out"), { name: "TimeoutError" });
      throw error;
    } finally {
      clearTimeout(watchdog);
      stopper.signal.removeEventListener("abort", cancel);
    }
  }

  function markHealthy() {
    status.failures = 0;
    status.lastError = null;
    status.lastPollAt = now();
    setState("running");
    if (downSince !== null) {
      const downMs = now() - downSince;
      if (outageReported) onOutage?.({ kind: "recovered", downMs });
      log("[telegram] polling recovered");
      downSince = null;
      outageReported = false;
    }
  }

  async function run() {
    let connected = false;
    while (!stopping) {
      try {
        if (!connected) {
          setState("starting");
          await api.start();
          connected = true;
        }
        while (pending >= maxPending && !stopping)
          await new Promise<void>((resolve) => capacityWaiters.push(resolve));
        if (stopping) break;
        const updates = await poll();
        markHealthy();
        for (const update of updates) {
          if (update.update_id >= offset) offset = update.update_id + 1;
          dispatch(update);
        }
      } catch (error) {
        if (stopping) break;
        const failure = classifyTelegramError(error);
        if (failure.kind === "conflict") connected = false;
        status.failures++;
        status.retries++;
        status.lastError = describeFailure(failure);
        setState(
          failure.kind === "conflict"
            ? "conflict"
            : failure.kind === "unauthorized"
              ? "unauthorized"
              : "retrying",
        );
        downSince ??= now();
        if (!outageReported && now() - downSince >= outageAfterMs) {
          outageReported = true;
          onOutage?.({ kind: "down", reason: status.lastError, sinceMs: downSince });
        }
        const delay = retryDelay(failure, status.failures, random);
        if (status.failures === 1 || status.failures % 10 === 0)
          log(
            `[telegram] polling failed (${status.lastError}); retry #${status.failures} in ${Math.round(delay / 1000)}s`,
          );
        await sleep(delay, stopper.signal).catch(() => {});
      }
    }
  }

  return {
    start() {
      loop ??= run();
    },
    status(): PollerStatus {
      return { ...status };
    },
    async stop() {
      if (stopping) return;
      stopping = true;
      stopper.abort();
      capacityWaiters.splice(0).forEach((wake) => wake());
      await loop?.catch(() => {});
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        Promise.allSettled([...lanes.values()]),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, drainMs);
          timer.unref?.();
        }),
      ]);
      clearTimeout(timer);
      // Confirm handled updates so a restart does not receive them again.
      if (offset > 0)
        await api.getUpdates(offset, 0, new AbortController().signal, 1).catch(() => {});
      setState("stopped");
    },
  };
}

export type Poller = ReturnType<typeof createPoller>;
