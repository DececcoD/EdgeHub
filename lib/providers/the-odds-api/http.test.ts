/**
 * Timeout / retry / 429 behaviour of requestJson (backlog stage 4). fetch is
 * mocked; waits go through an injected sleep that records them, so nothing
 * here actually waits except the one real-timeout test (50 ms).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_RETRY_POLICY, isRetryable, parseRetryAfter, requestJson, retryDelayMs } from "./http";
import { OddsApiError } from "./types";

const originalFetch = global.fetch;
const KEY = "secret_key_abc123";
const url = () => new URL(`https://api.the-odds-api.com/v4/sports/basketball_nba/odds/?apiKey=${KEY}&markets=h2h`);
const noQuota = { remaining: null, used: null, lastCost: null };

afterEach(() => {
  global.fetch = originalFetch;
  vi.restoreAllMocks();
});

type Reply = { status: number; body?: unknown; rawBody?: string; headers?: Record<string, string> } | Error;

function fetchSequence(...replies: Reply[]) {
  const fn = vi.fn();
  for (const reply of replies) {
    if (reply instanceof Error) {
      fn.mockRejectedValueOnce(reply);
      continue;
    }
    const raw = reply.rawBody ?? JSON.stringify(reply.body ?? []);
    fn.mockResolvedValueOnce({
      ok: reply.status >= 200 && reply.status < 300,
      status: reply.status,
      headers: new Headers(reply.headers ?? {}),
      json: async () => JSON.parse(raw),
      text: async () => raw
    });
  }
  global.fetch = fn as unknown as typeof fetch;
  return fn;
}

function recorder() {
  const waits: number[] = [];
  return { waits, sleep: async (ms: number) => void waits.push(ms), random: () => 0 };
}

async function failure(p: Promise<unknown>): Promise<OddsApiError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(OddsApiError);
    return e as OddsApiError;
  }
  throw new Error("expected the request to fail");
}

const timeoutError = () => Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
const networkError = () => Object.assign(new TypeError("fetch failed"), { cause: new Error("getaddrinfo ENOTFOUND api.the-odds-api.com") });

describe("timeouts", () => {
  it("aborts a request that never answers, and gives up after maxAttempts", async () => {
    const fn = vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason))));
    global.fetch = fn as unknown as typeof fetch;
    const r = recorder();
    const err = await failure(requestJson(url(), "Failed to fetch odds", { policy: { timeoutMs: 50, maxAttempts: 2 }, ...r }));
    expect(err.kind).toBe("timeout");
    expect(err.status).toBe(0);
    expect(err.attempts).toBe(2);
    expect(err.message).toMatch(/no response within 50 ms \(after 2 attempts\)/);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("passes a timeout signal on every request", async () => {
    const fn = fetchSequence({ status: 200, body: [] });
    await requestJson(url(), "x");
    expect(fn.mock.calls[0]![1].signal).toBeInstanceOf(AbortSignal);
  });

  it("a timeout followed by a good response succeeds, reporting 2 attempts", async () => {
    fetchSequence(timeoutError(), { status: 200, body: [{ id: "e1" }], headers: { "x-requests-remaining": "250" } });
    const r = recorder();
    const result = await requestJson<{ id: string }[]>(url(), "x", r);
    expect(result).toEqual({ body: [{ id: "e1" }], quota: { remaining: 250, used: null, lastCost: null }, attempts: 2 });
    expect(r.waits).toEqual([1000]);
  });
});

describe("5xx and network failures", () => {
  it("retries a 503 with exponential backoff, then succeeds", async () => {
    const fn = fetchSequence({ status: 503, body: { message: "unavailable" } }, { status: 502 }, { status: 200, body: [] });
    const r = recorder();
    const result = await requestJson(url(), "x", r);
    expect(result.attempts).toBe(3);
    expect(r.waits).toEqual([1000, 2000]);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("gives up after 3 attempts with the last error, and never waits after the final one", async () => {
    fetchSequence({ status: 500 }, { status: 500 }, { status: 500, body: { message: "boom" }, headers: { "x-requests-remaining": "7" } });
    const r = recorder();
    const err = await failure(requestJson(url(), "Failed to fetch odds for nba", r));
    expect(err.status).toBe(500);
    expect(err.attempts).toBe(3);
    expect(err.quota.remaining).toBe(7);
    expect(err.message).toBe("Failed to fetch odds for nba: 500 boom (after 3 attempts)");
    expect(r.waits).toEqual([1000, 2000]);
  });

  it("retries a network failure", async () => {
    fetchSequence(networkError(), { status: 200, body: [] });
    expect((await requestJson(url(), "x", recorder())).attempts).toBe(2);
  });

  it("adds jitter, capped at maxDelayMs", () => {
    const err = new OddsApiError("x", 503, noQuota);
    expect(retryDelayMs(err, 1, DEFAULT_RETRY_POLICY, () => 0.5)).toBe(1125);
    expect(retryDelayMs(err, 10, DEFAULT_RETRY_POLICY, () => 0)).toBe(DEFAULT_RETRY_POLICY.maxDelayMs);
  });
});

describe("429 rate limiting", () => {
  it("waits a couple of seconds (doubling) when no Retry-After is sent", async () => {
    fetchSequence(
      { status: 429, body: { message: "Too many requests", error_code: "EXCEEDED_FREQ_LIMIT" } },
      { status: 429, body: { message: "Too many requests", error_code: "EXCEEDED_FREQ_LIMIT" } },
      { status: 200, body: [] }
    );
    const r = recorder();
    expect((await requestJson(url(), "x", r)).attempts).toBe(3);
    expect(r.waits).toEqual([2000, 4000]);
  });

  it("honours Retry-After in seconds", async () => {
    fetchSequence({ status: 429, headers: { "retry-after": "5" } }, { status: 200, body: [] });
    const r = recorder();
    await requestJson(url(), "x", r);
    expect(r.waits).toEqual([5000]);
  });

  it("honours Retry-After as an HTTP date", () => {
    const now = Date.parse("2026-12-06T12:00:00Z");
    expect(parseRetryAfter("Sun, 06 Dec 2026 12:00:07 GMT", now)).toBe(7);
    expect(parseRetryAfter("garbage", now)).toBeNull();
    expect(parseRetryAfter(null, now)).toBeNull();
  });

  it("does not block a run for a Retry-After longer than maxDelayMs - fails at once and reports it", async () => {
    const fn = fetchSequence({ status: 429, headers: { "retry-after": "120" } });
    const r = recorder();
    const err = await failure(requestJson(url(), "x", r));
    expect(err.status).toBe(429);
    expect(err.retryAfterSeconds).toBe(120);
    expect(err.attempts).toBe(1);
    expect(r.waits).toEqual([]);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe("failures a retry cannot fix are not retried (would only cost credits)", () => {
  it.each([
    [401, "INVALID_KEY"],
    [401, "OUT_OF_USAGE_CREDITS"],
    [429, "OUT_OF_USAGE_CREDITS"],
    [401, "DEACTIVATED_KEY"],
    [422, "INVALID_MARKET"],
    [404, null]
  ])("HTTP %s %s", async (status, code) => {
    const fn = fetchSequence({ status, body: code ? { message: "nope", error_code: code, details_url: "https://the-odds-api.com/x" } : "Not found" });
    const r = recorder();
    const err = await failure(requestJson(url(), "x", r));
    expect(err.status).toBe(status);
    expect(err.errorCode).toBe(code);
    expect(err.attempts).toBe(1);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(r.waits).toEqual([]);
  });

  it("a 200 whose body isn't JSON fails once, without retrying", async () => {
    const fn = fetchSequence({ status: 200, rawBody: "<html>oops</html>" });
    const err = await failure(requestJson(url(), "x", recorder()));
    expect(err.message).toMatch(/not valid JSON/);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("classification", () => {
    expect(isRetryable(new OddsApiError("x", 0, noQuota, { kind: "timeout" }))).toBe(true);
    expect(isRetryable(new OddsApiError("x", 0, noQuota, { kind: "network" }))).toBe(true);
    expect(isRetryable(new OddsApiError("x", 400, noQuota))).toBe(false);
    expect(isRetryable(new OddsApiError("x", 503, noQuota, { errorCode: "OUT_OF_USAGE_CREDITS" }))).toBe(false);
  });
});

describe("the API key never leaks into errors", () => {
  it("is redacted from a provider body that echoes the request URL", async () => {
    fetchSequence({ status: 400, rawBody: `bad request for /odds?apiKey=${KEY}` });
    const err = await failure(requestJson(url(), "x", recorder()));
    expect(err.message).not.toContain(KEY);
    expect(err.message).toContain("[redacted]");
  });

  it("is redacted from a network-layer error message", async () => {
    const leaky = Object.assign(new TypeError(`fetch failed for https://api.the-odds-api.com/v4?apiKey=${KEY}`), {});
    fetchSequence(leaky, leaky, leaky);
    const err = await failure(requestJson(url(), "x", recorder()));
    expect(err.kind).toBe("network");
    expect(err.message).not.toContain(KEY);
  });

  it("retry log lines carry no URL or key", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchSequence({ status: 503 }, { status: 200, body: [] });
    await requestJson(url(), "Failed to fetch odds for nba", recorder());
    const logged = spy.mock.calls.map((c) => String(c[0])).join("\n");
    expect(logged).toContain("odds_api_retry");
    expect(logged).not.toContain(KEY);
    expect(logged).not.toContain("the-odds-api.com");
  });
});
