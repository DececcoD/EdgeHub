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
 * Pre-game games are included (shown as "Scheduled" with venue and season
 * leaders, so users can see the feed is connected before tip-off), but
 * never with a score - a pre-game 0-0 would mislead. normalize.ts already
 * stores null scores for "pre"; they're forced null here too in case an
 * older row predates that.
 */
export function toLiveGameView(row: LiveGameStateRow | null | undefined, now: Date = new Date()): LiveGameView | null {
  if (!row || !liveScoresEnabled()) return null;
  if (row.state !== "pre" && row.state !== "in" && row.state !== "post") return null;
  const isPre = row.state === "pre";
  const ageMs = now.getTime() - row.observedAt.getTime();
  return {
    state: row.state,
    statusDetail: row.statusDetail,
    period: row.period,
    clock: row.clock,
    homeScore: isPre ? null : row.homeScore,
    awayScore: isPre ? null : row.awayScore,
    leaders: parseLeaders(row.leaders),
    observedAt: row.observedAt.toISOString(),
    stale: row.state === "in" && ageMs > LIVE_STALE_AFTER_MS,
    source: "espn"
  };
}

/** True when any of these events is in progress - pages use it to auto-refresh only while it matters. */
export function anyGameInProgress(events: { live?: LiveGameView | null }[]): boolean {
  return events.some((e) => e.live?.state === "in");
}
