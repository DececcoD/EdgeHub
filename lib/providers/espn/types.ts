/**
 * Raw response shapes for ESPN's public "site" scoreboard endpoint
 * (https://site.api.espn.com/apis/site/v2/sports/{sport}/{league}/scoreboard).
 *
 * UNOFFICIAL, UNDOCUMENTED, UNLICENSED. ESPN publishes no contract for this
 * endpoint and grants no commercial redistribution rights by making it
 * publicly reachable. This adapter is internal-only (live game state and a
 * results cross-check, never rendered to end users) until DECISIONS.md
 * item 9 is cleared - see that item before surfacing any of this data in
 * the UI.
 *
 * Only the fields this adapter actually reads are typed. Shapes below were
 * confirmed against real responses for all four leagues on 2026-12-05, not
 * taken from third-party docs. Notable real-data facts:
 * - `score` is a STRING ("107"), not a number.
 * - `date` omits seconds ("2026-12-04T01:15Z") - still valid for Date.parse.
 * - stat `leaders` live on the competition for NFL, but on each competitor
 *   for NBA/NHL (and are absent entirely for MLB scheduled games). The
 *   original Python prototype only read the competition-level array, so it
 *   silently returned no leaders for NBA/NHL.
 */

export type EspnGameState = "pre" | "in" | "post";

export interface RawEspnStatus {
  clock?: number;
  displayClock?: string;
  period?: number;
  type: {
    id?: string;
    name?: string; // "STATUS_FINAL", "STATUS_SCHEDULED", "STATUS_IN_PROGRESS", "STATUS_POSTPONED", ...
    state: EspnGameState;
    completed?: boolean;
    description?: string;
    detail?: string;
    shortDetail?: string;
  };
}

export interface RawEspnLeaderCategory {
  name: string;
  displayName?: string;
  leaders?: { displayValue?: string; value?: number; athlete?: { id?: string; displayName?: string } }[];
}

export interface RawEspnCompetitor {
  id: string;
  homeAway: "home" | "away";
  winner?: boolean;
  score?: string;
  team: {
    id: string;
    displayName: string;
    location?: string;
    name?: string;
    abbreviation?: string;
  };
  leaders?: RawEspnLeaderCategory[];
}

export interface RawEspnCompetition {
  id: string;
  date?: string;
  status?: RawEspnStatus;
  venue?: { fullName?: string };
  competitors: RawEspnCompetitor[];
  leaders?: RawEspnLeaderCategory[];
}

export interface RawEspnEvent {
  id: string;
  date: string;
  name?: string;
  status: RawEspnStatus;
  competitions: RawEspnCompetition[];
}

export interface EspnScoreboardResponse {
  events: RawEspnEvent[];
}

export class EspnApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    /** Seconds, parsed from a 429's Retry-After header when present. */
    public readonly retryAfterSeconds?: number
  ) {
    super(message);
    this.name = "EspnApiError";
  }
}
