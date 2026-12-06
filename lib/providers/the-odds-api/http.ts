/**
 * Request hardening for The Odds API (audit item 6 / backlog stage 4):
 * a timeout on every request, a bounded retry with backoff for failures a
 * retry can fix, and nothing more. Before this, client.ts called a bare
 * `fetch()` - a hung connection stalled the whole ingestion run, and one
 * transient 502 or 429 counted as a full failure towards the circuit breaker.
 *
 * What is retried (verified against the provider, 2026-12-06):
 *   - timeouts and network failures (no response arrived)
 *   - HTTP 5xx
 *   - HTTP 429 (EXCEEDED_FREQ_LIMIT - "consider retrying the request after a
 *     couple of seconds", provider docs). A Retry-After header is honoured if
 *     sent; the docs don't promise one.
 * Never retried - a retry cannot succeed and could cost credits:
 *   - every other 4xx (bad parameters, unknown sport, ...)
 *   - the provider error codes in NON_RETRYABLE_CODES, whatever the status
 *     (its error body is `{message, error_code, details_url}`, checked live).
 *
 * Credit note: the provider charges per successful odds/scores request
 * (x-requests-last). Whether a timed-out request is charged is not
 * documented, so a timeout retry may cost the call once more. Attempts are
 * capped (DEFAULT_RETRY_POLICY.maxAttempts) to bound that.
 *
 * The API key travels in the query string, so nothing here ever puts the URL
 * in an error or log, and any message from the network layer is redacted.
 */
import { log } from "../../observability";
import { OddsApiError, type OddsApiFailureKind, type QuotaInfo } from "./types";

export interface RetryPolicy {
  /** Total requests, including the first. */
  maxAttempts: number;
  /** Per attempt, covering the response body too. */
  timeoutMs: number;
  /** First wait after a 5xx/timeout/network failure; doubles each retry. */
  baseDelayMs: number;
  /** First wait after a 429 with no Retry-After; doubles each retry. */
  rateLimitDelayMs: number;
  /** Never wait longer than this; a Retry-After above it means give up now. */
  maxDelayMs: number;
  /** Random extra wait (0..jitterMs) so parallel runs don't retry in lockstep. */
  jitterMs: number;
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxAttempts: 3,
  timeoutMs: 20_000,
  baseDelayMs: 1_000,
  rateLimitDelayMs: 2_000,
  maxDelayMs: 30_000,
  jitterMs: 250
};

export const NON_RETRYABLE_CODES = new Set(["OUT_OF_USAGE_CREDITS", "INVALID_KEY", "MISSING_KEY", "DEACTIVATED_KEY"]);

export function isRetryable(error: OddsApiError): boolean {
  if (error.errorCode && NON_RETRYABLE_CODES.has(error.errorCode)) return false;
  if (error.kind === "timeout" || error.kind === "network") return true;
  return error.status === 429 || error.status >= 500;
}

/**
 * Wait before the next attempt, after attempt number `attempt` (1-based)
 * failed with `error`; null means don't retry (provider asked for a longer
 * wait than we're prepared to block an ingestion run for).
 */
export function retryDelayMs(error: OddsApiError, attempt: number, policy: RetryPolicy, random: () => number = Math.random): number | null {
  let delay: number;
  if (error.status === 429 && error.retryAfterSeconds !== null) {
    delay = error.retryAfterSeconds * 1000;
    if (delay > policy.maxDelayMs) return null;
    return delay;
  }
  const base = error.status === 429 ? policy.rateLimitDelayMs : policy.baseDelayMs;
  delay = base * 2 ** (attempt - 1) + Math.floor(random() * policy.jitterMs);
  return Math.min(delay, policy.maxDelayMs);
}

export function parseQuota(headers: Headers): QuotaInfo {
  const toIntOrNull = (v: string | null) => {
    if (v === null) return null;
    const n = Number.parseInt(v, 10);
    return Number.isFinite(n) ? n : null;
  };
  return {
    remaining: toIntOrNull(headers.get("x-requests-remaining")),
    used: toIntOrNull(headers.get("x-requests-used")),
    lastCost: toIntOrNull(headers.get("x-requests-last"))
  };
}

/** Retry-After is either delta-seconds or an HTTP date. */
export function parseRetryAfter(value: string | null, now: number = Date.now()): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number.parseInt(trimmed, 10);
  const at = Date.parse(trimmed);
  if (Number.isNaN(at)) return null;
  return Math.max(0, Math.ceil((at - now) / 1000));
}

function redact(text: string, secret: string | null): string {
  return secret ? text.split(secret).join("[redacted]") : text;
}

function describeBody(body: string): { errorCode: string | null; text: string } {
  try {
    const parsed = JSON.parse(body) as { message?: unknown; error_code?: unknown };
    const errorCode = typeof parsed.error_code === "string" ? parsed.error_code : null;
    const message = typeof parsed.message === "string" ? parsed.message : body;
    return { errorCode, text: `${errorCode ? `${errorCode} ` : ""}${message}`.slice(0, 300) };
  } catch {
    return { errorCode: null, text: body.slice(0, 300) };
  }
}

function noResponseError(cause: unknown, what: string, quota: QuotaInfo, secret: string | null, timeoutMs: number): OddsApiError {
  const name = cause instanceof Error ? cause.name : "";
  const kind: OddsApiFailureKind = name === "TimeoutError" || name === "AbortError" ? "timeout" : "network";
  const detail =
    kind === "timeout"
      ? `no response within ${timeoutMs} ms`
      : redact(
          cause instanceof Error ? `${cause.message}${cause.cause instanceof Error ? ` (${cause.cause.message})` : ""}` : String(cause),
          secret
        );
  return new OddsApiError(`${what}: ${kind} - ${detail}`, 0, quota, { kind });
}

export interface RequestOptions {
  policy?: Partial<RetryPolicy>;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

export interface JsonResult<T> {
  body: T;
  quota: QuotaInfo;
  attempts: number;
}

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * GET `url` and parse JSON, with the timeout/retry policy above. `what`
 * names the request in errors and logs ("Failed to fetch odds for nba ...").
 * Throws OddsApiError, with `attempts` set to how many requests were made.
 */
export async function requestJson<T>(url: URL, what: string, options: RequestOptions = {}): Promise<JsonResult<T>> {
  const policy = { ...DEFAULT_RETRY_POLICY, ...options.policy };
  const sleep = options.sleep ?? realSleep;
  const secret = url.searchParams.get("apiKey");
  let lastQuota: QuotaInfo = { remaining: null, used: null, lastCost: null };

  for (let attempt = 1; ; attempt += 1) {
    let error: OddsApiError;
    try {
      const response = await fetch(url.toString(), { signal: AbortSignal.timeout(policy.timeoutMs) });
      lastQuota = parseQuota(response.headers);
      if (response.ok) {
        return { body: (await response.json()) as T, quota: lastQuota, attempts: attempt };
      }
      const { errorCode, text } = describeBody(await response.text().catch(() => ""));
      error = new OddsApiError(`${what}: ${response.status} ${redact(text, secret)}`, response.status, lastQuota, {
        kind: "http",
        errorCode,
        retryAfterSeconds: response.status === 429 ? parseRetryAfter(response.headers.get("retry-after")) : null
      });
    } catch (cause) {
      if (cause instanceof SyntaxError) {
        // 200 with a body that isn't JSON: the provider's problem, and the same bytes would come back again.
        throw new OddsApiError(`${what}: response was not valid JSON`, 200, lastQuota, { kind: "http", attempts: attempt });
      }
      error = noResponseError(cause, what, lastQuota, secret, policy.timeoutMs);
    }

    const delay = attempt < policy.maxAttempts && isRetryable(error) ? retryDelayMs(error, attempt, policy, options.random) : null;
    if (delay === null) {
      throw new OddsApiError(attempt > 1 ? `${error.message} (after ${attempt} attempts)` : error.message, error.status, error.quota, {
        kind: error.kind,
        errorCode: error.errorCode,
        retryAfterSeconds: error.retryAfterSeconds,
        attempts: attempt
      });
    }
    log.warn("odds_api_retry", {
      request: what,
      attempt,
      nextAttemptInMs: delay,
      status: error.status,
      kind: error.kind,
      errorCode: error.errorCode
    });
    await sleep(delay);
  }
}
