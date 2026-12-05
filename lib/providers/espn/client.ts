/**
 * HTTP client for ESPN's public scoreboard endpoint. Pure transport - no
 * mapping (see normalize.ts), no persistence. No API key: the endpoint is
 * unauthenticated. See types.ts's header for the licensing caveat - this
 * is an unofficial endpoint with no SLA, which is why the ingestion
 * pipeline wraps it in the same circuit breaker as every other provider.
 *
 * Ported from the founder-supplied Python prototype (sports_ingest.py),
 * which fetched the same URLs. NHL is added here since EdgeHub's catalog
 * covers it and ESPN serves it at the same path shape.
 */
import type { LeagueKey } from "../../types";
import { EspnApiError, type EspnScoreboardResponse } from "./types";

const DEFAULT_BASE_URL = "https://site.api.espn.com/apis/site/v2/sports";
const REQUEST_TIMEOUT_MS = 15_000; // same as the Python prototype's urlopen timeout

export const ESPN_LEAGUE_PATHS: Record<LeagueKey, string> = {
  nfl: "football/nfl",
  nba: "basketball/nba",
  mlb: "baseball/mlb",
  nhl: "hockey/nhl"
};

function baseUrl(): string {
  return process.env.ESPN_API_BASE_URL || DEFAULT_BASE_URL;
}

export interface FetchScoreboardParams {
  /** "YYYYMMDD" - ESPN's own query format. Omit for ESPN's default "today" window. */
  date?: string;
}

export async function fetchScoreboard(league: LeagueKey, params: FetchScoreboardParams = {}): Promise<EspnScoreboardResponse> {
  const url = new URL(`${baseUrl()}/${ESPN_LEAGUE_PATHS[league]}/scoreboard`);
  if (params.date) url.searchParams.set("dates", params.date);

  const response = await fetch(url.toString(), {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });
  if (!response.ok) {
    const retryAfterRaw = response.headers?.get?.("retry-after");
    const retryAfter = retryAfterRaw ? Number.parseInt(retryAfterRaw, 10) : undefined;
    const body = await response.text().catch(() => "");
    throw new EspnApiError(
      `Failed to fetch ESPN ${league} scoreboard: ${response.status} ${body.slice(0, 200)}`,
      response.status,
      Number.isFinite(retryAfter) ? retryAfter : undefined
    );
  }

  const json = (await response.json()) as Partial<EspnScoreboardResponse>;
  if (!Array.isArray(json.events)) {
    // Unofficial endpoint - treat a shape change as a provider failure (trips the circuit breaker) rather than silently ingesting nothing.
    throw new EspnApiError(`ESPN ${league} scoreboard response had no "events" array - endpoint shape may have changed.`, response.status);
  }
  return json as EspnScoreboardResponse;
}
