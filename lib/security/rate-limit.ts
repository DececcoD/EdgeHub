/**
 * Fixed-window rate limiting (Section 14 QA pass; hardened in sprint stage 5,
 * audit §7 #5).
 *
 * In-process only, by design, matching this project's existing "in-
 * process default, Redis for cross-process correctness" pattern (see
 * lib/realtime/bus.ts) - but NOT extended to Redis here. A real multi-
 * instance deployment needs a shared store for this to actually work (an
 * attacker could otherwise spread requests across instances to bypass a
 * per-instance counter entirely) - that's a stated, deliberate scope
 * boundary, not an oversight: this project has no live multi-instance
 * environment to size or test a distributed limiter against, and a
 * single-instance limiter is still real protection against the common
 * single-source scripted-abuse case.
 *
 * Who is the client? (stage 5) Every forwarding header can be forged by the
 * client unless a proxy WE control overwrites it, and Next's own server only
 * fills in X-Forwarded-For when the request didn't already carry one
 * (verified in next/dist/server/base-server.js). So:
 *   - TRUSTED_CLIENT_IP_HEADER names the one header the deployment's proxy
 *     sets and clients cannot forge - "cf-connecting-ip" behind Cloudflare.
 *     When it's set, nothing else is consulted, and a request missing it
 *     shares one "unknown" bucket (fails towards limiting, not away from it).
 *   - Unset (local development): the first X-Forwarded-For value, as before.
 *     Forgeable, so every limited route ALSO has a route-wide ceiling
 *     (`globalLimit`) that a forged IP per request cannot get around.
 */
import { apiError } from "../api/error";

interface Bucket {
  count: number;
  windowStartedAt: number;
}

const buckets = new Map<string, Bucket>();

const IPV4_OR_V6 = /^[0-9a-fA-F:.]{2,45}$/;

/** The client identifier used for per-client limits - see the header comment for the trust rules. */
export function getClientKey(request: Request): string {
  const trusted = process.env.TRUSTED_CLIENT_IP_HEADER?.trim().toLowerCase();
  if (trusted) {
    const value = request.headers.get(trusted)?.trim();
    return value && IPV4_OR_V6.test(value) ? value : "unknown";
  }
  const forwardedFor = request.headers.get("x-forwarded-for");
  return forwardedFor?.split(",")[0]?.trim() || "unknown";
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

export function checkRateLimit(key: string, opts: { limit: number; windowSeconds: number }): RateLimitResult {
  const now = Date.now();
  const windowMs = opts.windowSeconds * 1000;
  const existing = buckets.get(key);

  if (!existing || now - existing.windowStartedAt >= windowMs) {
    buckets.set(key, { count: 1, windowStartedAt: now });
    return { allowed: true, retryAfterSeconds: 0 };
  }

  if (existing.count >= opts.limit) {
    return { allowed: false, retryAfterSeconds: Math.ceil((existing.windowStartedAt + windowMs - now) / 1000) };
  }

  existing.count += 1;
  return { allowed: true, retryAfterSeconds: 0 };
}

export interface RoutePolicy {
  /** Requests per client per window. */
  limit: number;
  /** Requests per window across ALL clients - the backstop against forged client IPs. */
  globalLimit: number;
  windowSeconds: number;
  message: string;
}

/**
 * Per-route limits. Generous enough that no person using the app normally
 * comes near them; the point is to stop scripted loops.
 */
export const RATE_LIMITS = {
  // No password in mock auth: the risk is enumerating emails / spamming accounts.
  login: { limit: 10, globalLimit: 300, windowSeconds: 60, message: "Too many login attempts - try again shortly." },
  signup: { limit: 10, globalLimit: 300, windowSeconds: 60, message: "Too many signup attempts - try again shortly." },
  // Each uncached explanation can be a paid AI call; the per-plan daily quota is per account,
  // but the demo account is shared, so this also caps it per client.
  explain: { limit: 20, globalLimit: 300, windowSeconds: 60, message: "Too many explanation requests - try again shortly." },
  // Every other state-changing /api/v1 route (tracker, alerts, watchlist, account, predictions, simulate-tick).
  write: { limit: 60, globalLimit: 1200, windowSeconds: 60, message: "Too many requests - try again shortly." }
} as const satisfies Record<string, RoutePolicy>;

export type RateLimitName = keyof typeof RATE_LIMITS;

/**
 * Applies `RATE_LIMITS[name]` to this request: null when allowed, otherwise
 * the 429 response (with Retry-After) the route should return as-is.
 *
 * Per-client limit first; only requests it allows count towards the
 * route-wide ceiling. So one client hammering away can use up at most its
 * own `limit` of the ceiling and cannot lock everyone else out, while a
 * client forging a new IP on every request still runs into the ceiling.
 */
export function enforceRateLimit(request: Request, name: RateLimitName): Response | null {
  const policy: RoutePolicy = RATE_LIMITS[name];
  const perClient = checkRateLimit(`${name}:${getClientKey(request)}`, { limit: policy.limit, windowSeconds: policy.windowSeconds });
  const result = perClient.allowed
    ? checkRateLimit(`${name}:*`, { limit: policy.globalLimit, windowSeconds: policy.windowSeconds })
    : perClient;
  if (result.allowed) return null;
  const res = apiError("RATE_LIMITED", policy.message, 429, { retryable: true });
  res.headers.set("Retry-After", String(result.retryAfterSeconds));
  return res;
}

/** Test seam: forget every counter. */
export function resetRateLimits(): void {
  buckets.clear();
}
