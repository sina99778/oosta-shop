// Classifies Telegram Bot API and network failures so polling and alert delivery
// can decide between waiting, retrying and giving up. Pure: no env, no I/O.

export type TelegramFailure =
  | { kind: "conflict" } // 409: another process is polling or a webhook is set
  | { kind: "unauthorized" } // 401/404: token revoked or wrong
  | { kind: "rateLimited"; retryAfterMs: number } // 429
  | { kind: "transient" } // 5xx or network
  | { kind: "rejected"; status: number } // other 4xx: retrying cannot help
  | { kind: "unknown" };

const networkCodes = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ECONNABORTED",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "ENOTFOUND",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "EPIPE",
  "UND_ERR_SOCKET",
  "UND_ERR_CONNECT_TIMEOUT",
]);

export function classifyTelegramError(error: unknown): TelegramFailure {
  const e = (error ?? {}) as {
    name?: unknown;
    code?: unknown;
    cause?: { code?: unknown };
    response?: { error_code?: unknown; parameters?: { retry_after?: unknown } };
  };
  const status = typeof e.response?.error_code === "number" ? e.response.error_code : undefined;
  if (status !== undefined) {
    if (status === 409) return { kind: "conflict" };
    if (status === 401 || status === 404) return { kind: "unauthorized" };
    if (status === 429) {
      const seconds = Number(e.response?.parameters?.retry_after);
      return {
        kind: "rateLimited",
        retryAfterMs: (Number.isFinite(seconds) && seconds > 0 ? seconds : 5) * 1000,
      };
    }
    if (status >= 500) return { kind: "transient" };
    return { kind: "rejected", status };
  }
  if (
    e.name === "FetchError" ||
    e.name === "TimeoutError" ||
    networkCodes.has(String(e.code)) ||
    networkCodes.has(String(e.cause?.code))
  )
    return { kind: "transient" };
  return { kind: "unknown" };
}

export function describeFailure(failure: TelegramFailure): string {
  switch (failure.kind) {
    case "conflict":
      return "conflict (409)";
    case "unauthorized":
      return "unauthorized";
    case "rateLimited":
      return "rate limited";
    case "transient":
      return "network/server";
    case "rejected":
      return "rejected (" + failure.status + ")";
    default:
      return "unknown";
  }
}
