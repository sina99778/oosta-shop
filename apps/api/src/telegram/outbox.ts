// Serial delivery queue for admin alerts. Telegram rate-limits one chat to about
// one message per second; bursts (sweeps, supplier sync) used to fail silently.
// Each send is retried on 429 (honoring retry_after) and on network/5xx errors,
// and given up immediately when retrying cannot help (400/403/401).
// Pure: the send function and sleep are injected.
import { classifyTelegramError, describeFailure } from "./errors";

export type OutboxOptions = {
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
  maxAttempts?: number;
  maxQueue?: number;
  maxWaitMs?: number;
  baseDelayMs?: number;
  attemptTimeoutMs?: number;
};

type Job = { label: string; task: () => Promise<unknown>; resolve: (value: unknown) => void };

const realSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms).unref?.());

export function createOutbox(options: OutboxOptions = {}) {
  const {
    sleep = realSleep,
    log = (line: string) => console.error(line),
    maxAttempts = 5,
    maxQueue = 200,
    maxWaitMs = 60_000,
    baseDelayMs = 1_000,
    attemptTimeoutMs = 30_000,
  } = options;
  const queue: Job[] = [];
  let busy = false;
  let dropped = 0;

  function withTimeout<T>(work: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    return Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(Object.assign(new Error("send timed out"), { name: "SendTimeout" })),
          attemptTimeoutMs,
        );
        timer.unref?.();
      }),
    ]).finally(() => clearTimeout(timer));
  }

  async function attempt(job: Job): Promise<unknown> {
    for (let n = 1; ; n++) {
      try {
        return await withTimeout(job.task());
      } catch (error) {
        const failure = classifyTelegramError(error);
        const retry =
          n < maxAttempts && (failure.kind === "rateLimited" || failure.kind === "transient");
        if (!retry) {
          // A timed-out send may still arrive; resending could duplicate the alert.
          log(`[telegram] ${job.label} not delivered (${describeFailure(failure)})`);
          return undefined;
        }
        await sleep(
          Math.min(
            maxWaitMs,
            failure.kind === "rateLimited" ? failure.retryAfterMs : baseDelayMs * 2 ** (n - 1),
          ),
        );
      }
    }
  }

  async function pump() {
    busy = true;
    try {
      while (queue.length) {
        const job = queue.shift()!;
        job.resolve(await attempt(job));
      }
    } finally {
      busy = false;
    }
  }

  return {
    /** Resolves with the send result, or undefined when it was not delivered. Never rejects. */
    send<T>(label: string, task: () => Promise<T>): Promise<T | undefined> {
      if (queue.length >= maxQueue) {
        dropped++;
        if (dropped === 1 || dropped % 50 === 0)
          log(`[telegram] alert queue full; ${dropped} alert(s) dropped`);
        return Promise.resolve(undefined);
      }
      return new Promise((resolve) => {
        queue.push({ label, task, resolve: resolve as (value: unknown) => void });
        if (!busy) void pump();
      });
    },
    size: () => queue.length,
  };
}

export type Outbox = ReturnType<typeof createOutbox>;
