/**
 * Maps ESPN scoreboard events to a provider-neutral live-game shape. Pure,
 * no I/O. A malformed event (missing competition, missing home/away
 * competitor) is skipped and counted, not thrown - one odd event (ESPN
 * occasionally lists TBD playoff slots) shouldn't fail a whole league's run.
 */
import type { LeagueKey } from "../../types";
import type { EspnGameState, RawEspnCompetitor, RawEspnEvent, RawEspnLeaderCategory } from "./types";

export interface NormalizedLeader {
  category: string; // "passingYards", "points", ...
  displayValue: string | null;
  athleteName: string | null;
  /** "home" | "away" for per-competitor leaders (NBA/NHL); null for competition-level (NFL). */
  side: "home" | "away" | null;
}

export interface NormalizedLiveGame {
  providerEventId: string;
  league: LeagueKey;
  startTime: string; // ISO
  state: EspnGameState;
  statusName: string | null; // "STATUS_FINAL", ...
  statusDetail: string | null; // "Final", "Q3 6:42", ...
  completed: boolean;
  period: number | null;
  clock: string | null;
  homeTeamName: string;
  awayTeamName: string;
  /** null when ESPN gives no parseable score (e.g. not started). */
  homeScore: number | null;
  awayScore: number | null;
  venueName: string | null;
  leaders: NormalizedLeader[];
}

function parseScore(raw: string | undefined): number | null {
  if (raw === undefined || raw === null || raw === "") return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

function mapLeaders(categories: RawEspnLeaderCategory[] | undefined, side: "home" | "away" | null): NormalizedLeader[] {
  if (!categories) return [];
  return categories.map((c) => {
    const top = c.leaders?.[0];
    return {
      category: c.name,
      displayValue: top?.displayValue ?? null,
      athleteName: top?.athlete?.displayName ?? null,
      side
    };
  });
}

export function normalizeEvent(league: LeagueKey, event: RawEspnEvent): NormalizedLiveGame | null {
  const competition = event.competitions?.[0];
  if (!competition) return null;
  const status = competition.status ?? event.status;
  if (!status?.type?.state) return null;

  const home: RawEspnCompetitor | undefined = competition.competitors?.find((c) => c.homeAway === "home");
  const away: RawEspnCompetitor | undefined = competition.competitors?.find((c) => c.homeAway === "away");
  if (!home?.team?.displayName || !away?.team?.displayName) return null;

  // Pre-game, ESPN reports "0"-"0" - that's not a real score, so don't store it as one.
  const scored = status.type.state !== "pre";

  return {
    providerEventId: event.id,
    league,
    startTime: new Date(event.date).toISOString(),
    state: status.type.state,
    statusName: status.type.name ?? null,
    statusDetail: status.type.detail ?? status.type.description ?? null,
    completed: status.type.completed === true,
    period: typeof status.period === "number" ? status.period : null,
    clock: status.displayClock ?? null,
    homeTeamName: home.team.displayName,
    awayTeamName: away.team.displayName,
    homeScore: scored ? parseScore(home.score) : null,
    awayScore: scored ? parseScore(away.score) : null,
    venueName: competition.venue?.fullName ?? null,
    leaders: [...mapLeaders(competition.leaders, null), ...mapLeaders(home.leaders, "home"), ...mapLeaders(away.leaders, "away")]
  };
}

export function normalizeScoreboard(league: LeagueKey, events: RawEspnEvent[]): { games: NormalizedLiveGame[]; skipped: number } {
  const games: NormalizedLiveGame[] = [];
  let skipped = 0;
  for (const event of events) {
    const game = normalizeEvent(league, event);
    if (game) games.push(game);
    else skipped += 1;
  }
  return { games, skipped };
}
