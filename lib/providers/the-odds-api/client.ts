/**
 * HTTP client for The Odds API v4. Pure transport concern - no mapping to
 * our canonical shapes here (see normalize.ts) and no persistence (see
 * ../../ingest/pipeline.ts). Section 7.3: "Fetch provider payload with
 * request ID, quota headers, and observed_at."
 *
 * Every request goes through ./http.ts requestJson(): per-request timeout,
 * bounded retry with backoff on timeouts/network errors/5xx/429, and an
 * OddsApiError (never a raw fetch error) when it gives up.
 */
import type { QuotaInfo, RawEvent, RawScoreEvent, RawSport } from "./types";
import { requestJson } from "./http";
import { LEAGUE_TO_SPORT_KEY, MARKET_TYPE_TO_KEY, SPORTSBOOK_TO_BOOKMAKER_KEY } from "./mappings";
import type { LeagueKey, MarketType, SportsbookKey } from "../../types";

const DEFAULT_BASE_URL = "https://api.the-odds-api.com/v4";

export interface FetchedOdds {
  events: RawEvent[];
  quota: QuotaInfo;
  requestId: string;
  observedAt: Date;
  /** Requests made, including retries (1 = first try succeeded). */
  attempts: number;
}

function requireApiKey(): string {
  const key = process.env.ODDS_PROVIDER_API_KEY;
  if (!key) {
    throw new Error(
      "ODDS_PROVIDER_API_KEY is not set. This client is only reachable once a real key is configured - see .env.example."
    );
  }
  return key;
}

/** Our own correlation ID for internal tracing - the provider's API does not echo one back. */
function newRequestId(): string {
  return `req_${crypto.randomUUID()}`;
}

export async function fetchSports(): Promise<{ sports: RawSport[]; quota: QuotaInfo }> {
  const baseUrl = process.env.ODDS_PROVIDER_BASE_URL || DEFAULT_BASE_URL;
  const url = new URL(`${baseUrl}/sports/`);
  url.searchParams.set("apiKey", requireApiKey());
  const { body, quota } = await requestJson<RawSport[]>(url, "Failed to fetch sports list");
  return { sports: body, quota };
}

export interface FetchOddsParams {
  league: LeagueKey;
  markets: MarketType[];
  sportsbooks: SportsbookKey[];
  oddsFormat?: "american" | "decimal";
}

/**
 * Fetches current odds for one league. `bookmakers` takes priority over
 * `regions` per the API's own docs, so we always pass explicit bookmaker
 * keys rather than `regions=us` - keeps quota cost predictable and scoped
 * to exactly the 4 MVP books, not everything in the US region.
 */
export async function fetchOdds(params: FetchOddsParams): Promise<FetchedOdds> {
  const baseUrl = process.env.ODDS_PROVIDER_BASE_URL || DEFAULT_BASE_URL;
  const sportKey = LEAGUE_TO_SPORT_KEY[params.league];
  const marketKeys = params.markets.map((m) => MARKET_TYPE_TO_KEY[m]).join(",");
  const bookmakerKeys = params.sportsbooks.map((b) => SPORTSBOOK_TO_BOOKMAKER_KEY[b]).join(",");

  const url = new URL(`${baseUrl}/sports/${sportKey}/odds/`);
  url.searchParams.set("apiKey", requireApiKey());
  url.searchParams.set("markets", marketKeys);
  url.searchParams.set("bookmakers", bookmakerKeys);
  url.searchParams.set("oddsFormat", params.oddsFormat ?? "american");
  url.searchParams.set("dateFormat", "iso");

  const requestId = newRequestId();
  const { body, quota, attempts } = await requestJson<RawEvent[]>(url, `Failed to fetch odds for ${params.league} (${sportKey})`);
  const observedAt = new Date(); // when the successful response arrived, after any retries
  return { events: body, quota, requestId, observedAt, attempts };
}

export interface FetchScoresResult {
  events: RawScoreEvent[];
  quota: QuotaInfo;
}

/**
 * Real-result counterpart to fetchOdds() - Section 5.6's automatic
 * settlement needs to know who actually won, not just who was favored.
 * `daysFrom` (1-3 per the API's own docs) controls how far back completed
 * events are still returned; 3 is the max, chosen so a bet placed just
 * before this runs isn't missed for having settled slightly earlier.
 */
export async function fetchScores(league: LeagueKey, daysFrom = 3): Promise<FetchScoresResult> {
  const baseUrl = process.env.ODDS_PROVIDER_BASE_URL || DEFAULT_BASE_URL;
  const sportKey = LEAGUE_TO_SPORT_KEY[league];

  const url = new URL(`${baseUrl}/sports/${sportKey}/scores/`);
  url.searchParams.set("apiKey", requireApiKey());
  url.searchParams.set("daysFrom", String(daysFrom));
  url.searchParams.set("dateFormat", "iso");

  const { body, quota } = await requestJson<RawScoreEvent[]>(url, `Failed to fetch scores for ${league} (${sportKey})`);
  return { events: body, quota };
}
