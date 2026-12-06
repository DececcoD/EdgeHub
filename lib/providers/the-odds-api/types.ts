/**
 * Raw response shapes for The Odds API v4 - https://the-odds-api.com/liveapi/guides/v4/
 *
 * Verified against their public docs 2026-09-20. Field names here must match
 * exactly what the API returns - this file has no business logic, only the
 * wire format. Any deviation from the real API response breaks silently at
 * runtime, not at compile time, so keep this in lockstep with their docs if
 * their schema ever changes.
 */

export interface RawOutcome {
  name: string;
  price: number;
  /** Present for spreads/totals; absent for h2h. */
  point?: number;
}

export interface RawMarket {
  key: "h2h" | "spreads" | "totals" | string;
  last_update?: string;
  outcomes: RawOutcome[];
}

export interface RawBookmaker {
  key: string;
  title: string;
  last_update: string; // ISO 8601
  markets: RawMarket[];
}

export interface RawEvent {
  id: string;
  sport_key: string;
  sport_title: string;
  commence_time: string; // ISO 8601
  home_team: string;
  away_team: string;
  bookmakers: RawBookmaker[];
}

/** GetScores' own shape - confirmed 2026-09-28 with a real call against
 * /v4/sports/{sport}/scores/, not assumed from docs alone: `scores` is
 * `null` (not an empty array) for a not-yet-started event, and each
 * element's `score` is a numeric STRING, not a number. */
export interface RawScoreEvent {
  id: string;
  sport_key: string;
  commence_time: string; // ISO 8601
  completed: boolean;
  home_team: string;
  away_team: string;
  scores: { name: string; score: string }[] | null;
  last_update: string | null;
}

export interface RawSport {
  key: string;
  group: string;
  title: string;
  description: string;
  active: boolean;
  has_outrights: boolean;
}

/** Parsed from x-requests-remaining / x-requests-used / x-requests-last response headers. */
export interface QuotaInfo {
  remaining: number | null;
  used: number | null;
  lastCost: number | null;
}

/** How a request to the provider failed - see ./http.ts for which kinds are retried. */
export type OddsApiFailureKind = "http" | "timeout" | "network";

export interface OddsApiErrorDetails {
  kind?: OddsApiFailureKind;
  /** The provider's own `error_code` from its JSON error body, e.g. "INVALID_KEY", "OUT_OF_USAGE_CREDITS". */
  errorCode?: string | null;
  /** Seconds, from a Retry-After header when the provider sends one. */
  retryAfterSeconds?: number | null;
  /** How many requests were made before giving up (1 = no retry). */
  attempts?: number;
}

export class OddsApiError extends Error {
  readonly kind: OddsApiFailureKind;
  readonly errorCode: string | null;
  readonly retryAfterSeconds: number | null;
  readonly attempts: number;

  constructor(
    message: string,
    /** HTTP status; 0 when no response arrived (timeout or network failure). */
    public readonly status: number,
    public readonly quota: QuotaInfo,
    details: OddsApiErrorDetails = {}
  ) {
    super(message);
    this.name = "OddsApiError";
    this.kind = details.kind ?? "http";
    this.errorCode = details.errorCode ?? null;
    this.retryAfterSeconds = details.retryAfterSeconds ?? null;
    this.attempts = details.attempts ?? 1;
  }
}
