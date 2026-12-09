/**
 * Scheduled Odds API ingestion: what to fetch on each tick, within a credit
 * budget. Pure: no I/O (lib/ingest/scheduler.ts gathers the inputs and runs
 * the plan).
 *
 * Founder decision 2026-12-08: stay on the free plan (500 credits a month)
 * and spend credits on tracked bets first. Costs, from the Odds API's docs:
 * odds for one league with our 3 markets and 4 bookmakers = 3 credits (no
 * charge when no games come back); scores with daysFrom = 2 credits.
 *
 * Priority on each tick:
 *  1. results for leagues with a tracked open bet whose game should be over;
 *  2. a pre-start odds pull for leagues with a tracked bet starting in
 *     10-50 minutes, so its closing price is within lib/clv/capture.ts's
 *     60-minute window;
 *  3. a daily odds pull per league, which is how new games appear at all;
 *  4. pre-start pulls for games nobody has bet on, only while under three
 *     quarters of the day's budget (the rest is kept for tracked bets).
 * Every action must fit the day's credit cap and leave the reserve untouched.
 */
import type { LeagueKey } from "../types";

export const LEAGUES: LeagueKey[] = ["nfl", "nba", "mlb", "nhl"];
export const ODDS_COST = 3;
export const SCORES_COST = 2;
export const TICK_MINUTES = 5;

const MIN = 60_000;
const HOUR = 60 * MIN;
/** A game is assumed over this long after its start before results are fetched. */
const RESULT_AFTER_START = 2.5 * HOUR;
/** Scores with daysFrom=3 only return games from the last 3 days. */
const RESULT_LOOKBACK = 3 * 24 * HOUR;
const RESULT_RETRY = 2 * HOUR;
/** Pull when a game starts in (PRE_START_MIN, PRE_START_MAX] minutes. */
const PRE_START_MIN = 10;
const PRE_START_MAX = 50;
/** A pull at least this close to the start already gives a closing price. */
const CLOSE_ENOUGH = 55 * MIN;
const DISCOVERY_EVERY = 20 * HOUR;
const UNTRACKED_SHARE = 0.75;

export interface BudgetConfig {
  /** Credits the plan grants each month (free plan: 500). */
  monthlyCredits: number;
  /** Never spend below this many remaining credits. */
  reserve: number;
  /** Day of the month the quota resets, if known (the Odds API docs don't say; it's on the account page). */
  resetDay: number | null;
}

/** Days until the next reset; 30 when unknown, which can only under-spend (a reset is never more than a month away). */
export function daysUntilReset(now: Date, resetDay: number | null): number {
  if (resetDay === null) return 30;
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const clamp = (year: number, month: number) => Math.min(resetDay, new Date(Date.UTC(year, month + 1, 0)).getUTCDate());
  let next = Date.UTC(y, m, clamp(y, m));
  if (next <= now.getTime()) next = Date.UTC(y, m + 1, clamp(y, m + 1));
  return Math.max(1, Math.ceil((next - now.getTime()) / (24 * HOUR)));
}

/** Credits that may be spent today: what's left above the reserve, spread evenly until the reset. */
export function dailyCreditCap(remaining: number | null, now: Date, cfg: BudgetConfig): number {
  const usable = Math.max(0, (remaining ?? cfg.monthlyCredits) - cfg.reserve);
  return Math.floor(usable / daysUntilReset(now, cfg.resetDay));
}

export interface ScheduledEvent {
  id: string;
  league: LeagueKey;
  startAt: string;
  final: boolean;
  /** Has at least one open tracked bet. */
  tracked: boolean;
}

export interface PlanInput {
  now: Date;
  events: ScheduledEvent[];
  lastOdds: Partial<Record<LeagueKey, string>>;
  lastScores: Partial<Record<LeagueKey, string>>;
  /** The last odds pull's actual cost per league: 0 when it returned no games (off-season). */
  lastOddsCost: Partial<Record<LeagueKey, number>>;
  /** Credits spent since 00:00 UTC. */
  spentToday: number;
  remaining: number | null;
  cfg: BudgetConfig;
}

export interface PlannedAction {
  kind: "odds" | "scores";
  league: LeagueKey;
  cost: number;
  priority: 1 | 2 | 3 | 4;
  reason: string;
}

export interface Plan {
  cap: number;
  actions: PlannedAction[];
  skipped: (PlannedAction & { why: string })[];
}

const ms = (iso: string | undefined) => (iso ? new Date(iso).getTime() : -Infinity);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function planTick(input: PlanInput): Plan {
  const { now, events, cfg } = input;
  const t = now.getTime();
  const cap = dailyCreditCap(input.remaining, now, cfg);
  const candidates: PlannedAction[] = [];

  for (const league of LEAGUES) {
    const games = events.filter((e) => e.league === league);
    const oddsCost = input.lastOddsCost[league] ?? ODDS_COST;

    const awaiting = games.filter((e) => e.tracked && !e.final && t - ms(e.startAt) >= RESULT_AFTER_START && t - ms(e.startAt) <= RESULT_LOOKBACK);
    if (awaiting.length && t - ms(input.lastScores[league]) >= RESULT_RETRY) {
      candidates.push({ kind: "scores", league, cost: SCORES_COST, priority: 1, reason: `${plural(awaiting.length, "tracked game")} awaiting a result` });
    }

    const startingSoon = (tracked: boolean) =>
      games.filter((e) => {
        const minutes = (ms(e.startAt) - t) / MIN;
        return e.tracked === tracked && minutes > PRE_START_MIN && minutes <= PRE_START_MAX && ms(input.lastOdds[league]) < ms(e.startAt) - CLOSE_ENOUGH;
      });
    const trackedSoon = startingSoon(true);
    if (trackedSoon.length) {
      candidates.push({ kind: "odds", league, cost: ODDS_COST, priority: 2, reason: `closing price for ${plural(trackedSoon.length, "tracked game")} starting soon` });
    } else if (t - ms(input.lastOdds[league]) >= DISCOVERY_EVERY) {
      candidates.push({ kind: "odds", league, cost: oddsCost, priority: 3, reason: "daily refresh: new games and current prices" });
    } else {
      const untrackedSoon = startingSoon(false);
      if (untrackedSoon.length) candidates.push({ kind: "odds", league, cost: ODDS_COST, priority: 4, reason: `closing price for ${plural(untrackedSoon.length, "game")} starting soon` });
    }
  }

  candidates.sort((a, b) => a.priority - b.priority);
  const actions: PlannedAction[] = [];
  const skipped: Plan["skipped"] = [];
  let planned = 0;
  for (const c of candidates) {
    const spent = input.spentToday + planned;
    let why: string | null = null;
    if (spent + c.cost > cap) why = `today's budget is used up (${spent} of ${cap} credits)`;
    else if (input.remaining !== null && input.remaining - planned - c.cost < cfg.reserve) why = `would go below the ${cfg.reserve}-credit reserve`;
    else if (c.priority === 4 && spent + c.cost > Math.floor(cap * UNTRACKED_SHARE)) why = "the rest of today's budget is kept for tracked bets";
    if (why) skipped.push({ ...c, why });
    else {
      actions.push(c);
      planned += c.cost;
    }
  }
  return { cap, actions, skipped };
}
