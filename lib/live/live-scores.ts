/**
 * User-facing live scores (DECISIONS.md item 9): turns a LiveGameState row
 * (written by lib/ingest/live-games-pipeline.ts from ESPN) into the
 * LiveGameView the UI renders.
 *
 * SHOW_LIVE_SCORES=false is the kill switch: it removes live data from
 * every screen and API response without a deploy or a revert - set it if
 * ESPN objects or the feed misbehaves. Defaults to on.
 */
import type { LiveGameView } from "../types";

/** An in-progress game whose data is older than this is shown as stale, not current. */
export const LIVE_STALE_AFTER_MS = 5 * 60_000; // ingest:live --watch polls live games every 60s

export function liveScoresEnabled(): boolean {
  return process.env.SHOW_LIVE_SCORES !== "false";
}

export interface LiveGameStateRow {
  state: string;
  statusDetail: string | null;
  period: number | null;
  clock: string | null;
  homeScore: number | null;
  awayScore: number | null;
  leaders: unknown;
  observedAt: Date;
}

function parseLeaders(raw: unknown): LiveGameView["leaders"] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((l): l is Record<string, unknown> => typeof l === "object" && l !== null && typeof (l as any).category === "string")
    .map((l) => ({
      category: l.category as string,
      displayValue: typeof l.displayValue === "string" ? l.displayValue : null,
      athleteName: typeof l.athleteName === "string" ? l.athleteName : null,
      side: l.side === "home" || l.side === "away" ? l.side : null
    }));
}

/**
 * Null for a game that hasn't started - pre-game ESPN data adds nothing
 * users don't already see (start time), and a 0-0 "score" would mislead.
 */
export function toLiveGameView(row: LiveGameStateRow | null | undefined, now: Date = new Date()): LiveGameView | null {
  if (!row || !liveScoresEnabled()) return null;
  if (row.state !== "in" && row.state !== "post") return null;
  const ageMs = now.getTime() - row.observedAt.getTime();
  return {
    state: row.state,
    statusDetail: row.statusDetail,
    period: row.period,
    clock: row.clock,
    homeScore: row.homeScore,
    awayScore: row.awayScore,
    leaders: parseLeaders(row.leaders),
    observedAt: row.observedAt.toISOString(),
    stale: row.state === "in" && ageMs > LIVE_STALE_AFTER_MS,
    source: "espn"
  };
}
