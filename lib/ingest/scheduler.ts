/**
 * Runs one scheduled-ingestion tick against the real database: gathers what
 * lib/ingest/schedule.ts's planner needs, carries out the plan with the
 * existing odds and results pipelines, then does the follow-up work that
 * costs no credits (derived snapshots, the realtime tick, settling bets on
 * finished games, CLV capture).
 * `npm run ingest:schedule` calls this every TICK_MINUTES.
 */
import type { PrismaClient } from "@prisma/client";
import { ingestLeague } from "./pipeline";
import { ingestResultsForLeague } from "./results-pipeline";
import { persistDerivedSnapshots } from "./recompute";
import { LEAGUES, ODDS_COST, SCORES_COST, planTick, type BudgetConfig, type Plan, type ScheduledEvent } from "./schedule";
import { captureClosingLines } from "../db/clv";
import { runAutoSettlement } from "../tracker/auto-settle";
import { checkLimitsAfter } from "../rg/service";
import { realtimeBus } from "../realtime/bus";
import { captureException, log } from "../observability";
import type { LeagueKey, MarketType, SportsbookKey } from "../types";

const PROVIDER_KEY = "the-odds-api";
const ALL_MARKETS: MarketType[] = ["moneyline", "spread", "total"];
const ALL_BOOKS: SportsbookKey[] = ["fanduel", "draftkings", "betmgm", "caesars"];
const DAY = 24 * 60 * 60_000;

/** Budget settings from the environment; see .env.example. */
export function budgetFromEnv(env: Record<string, string | undefined> = process.env): BudgetConfig {
  const int = (v: string | undefined, fallback: number | null) => (v && /^\d+$/.test(v.trim()) ? Number(v.trim()) : fallback);
  const resetDay = int(env.ODDS_API_QUOTA_RESET_DAY, null);
  return {
    monthlyCredits: int(env.ODDS_API_MONTHLY_CREDITS, 500)!,
    reserve: int(env.ODDS_API_CREDIT_RESERVE, 25)!,
    resetDay: resetDay !== null && resetDay >= 1 && resetDay <= 31 ? resetDay : null
  };
}

/** Everything the planner needs, read from the database. */
export async function gatherPlanInput(prisma: PrismaClient, now: Date, cfg: BudgetConfig) {
  const provider = await prisma.provider.findUnique({ where: { key: PROVIDER_KEY }, include: { health: true } });
  if (!provider) throw new Error(`Provider "${PROVIDER_KEY}" is not seeded. Run "npm run db:seed".`);

  // games from 3 days ago (results) to 1 day ahead (pre-start pulls)
  const rows = await prisma.event.findMany({
    where: { canonicalStartAt: { gte: new Date(now.getTime() - 3 * DAY), lte: new Date(now.getTime() + DAY) } },
    select: { id: true, canonicalStartAt: true, status: true, league: { select: { key: true } } }
  });
  const trackedIds = new Set(
    (await prisma.betEntry.findMany({ where: { status: "open", eventId: { in: rows.map((r) => r.id) } }, select: { eventId: true }, distinct: ["eventId"] })).map((b) => b.eventId)
  );
  const events: ScheduledEvent[] = rows
    .filter((r) => (LEAGUES as string[]).includes(r.league.key))
    .map((r) => ({ id: r.id, league: r.league.key as LeagueKey, startAt: r.canonicalStartAt.toISOString(), final: r.status === "final", tracked: trackedIds.has(r.id) }));

  const lastOdds: Partial<Record<LeagueKey, string>> = {};
  const lastScores: Partial<Record<LeagueKey, string>> = {};
  const lastOddsCost: Partial<Record<LeagueKey, number>> = {};
  for (const league of LEAGUES) {
    const odds = await prisma.ingestionRun.findFirst({ where: { providerId: provider.id, kind: "odds", league, status: { in: ["success", "partial"] } }, orderBy: { startedAt: "desc" } });
    if (odds) {
      lastOdds[league] = odds.startedAt.toISOString();
      if (odds.creditsUsed !== null) lastOddsCost[league] = odds.creditsUsed;
    }
    // a failed scores run counts too, so a broken provider isn't retried every tick (the circuit breaker also guards this)
    const scores = await prisma.ingestionRun.findFirst({ where: { providerId: provider.id, kind: "scores", league, status: { not: "skipped" } }, orderBy: { startedAt: "desc" } });
    if (scores) lastScores[league] = scores.startedAt.toISOString();
  }

  // credits since 00:00 UTC: the provider's own figure, or the full price when unknown (a failed call may still be charged)
  const midnight = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const today = await prisma.ingestionRun.findMany({ where: { providerId: provider.id, startedAt: { gte: midnight }, kind: { not: null } }, select: { kind: true, creditsUsed: true } });
  const spentToday = today.reduce((t, r) => t + (r.creditsUsed ?? (r.kind === "scores" ? SCORES_COST : ODDS_COST)), 0);

  return { now, events, lastOdds, lastScores, lastOddsCost, spentToday, remaining: provider.health?.quotaRemaining ?? null, cfg };
}

export interface SettlementResult {
  users: number;
  settled: number;
  /** Not settled automatically (e.g. a fuzzy match or a line conflict); the user reviews them on the Tracker. */
  pendingReview: number;
  skipped?: string;
}

export interface TickResult {
  plan: Plan;
  ran: { kind: "odds" | "scores"; league: LeagueKey; ok: boolean; detail: string }[];
  settlement: SettlementResult | null;
  clv: { checked: number; captured: number; unavailable: number } | null;
}

/**
 * Settles open tracked bets on games that are final, with the same rules as a Tracker
 * visit (lib/tracker/auto-settle.ts: only exact-match results settle themselves) and the
 * same limit check afterwards (RG stage C). Free, so it runs every tick: that also covers
 * games that became final while the scheduler wasn't running. A bet settled by a Tracker
 * visit at the same moment is settled once (settleTrackedBet locks it; onlyIfStatus "open").
 */
export async function settleFinishedGames(prisma: PrismaClient, now: Date): Promise<SettlementResult> {
  // auto-settlement goes through lib/user-activity.ts, which only uses Postgres in real mode
  if (process.env.USE_MOCK_DATA !== "false") return { users: 0, settled: 0, pendingReview: 0, skipped: 'USE_MOCK_DATA is not "false": settlement would use the in-memory store, not this database' };
  const finals = await prisma.event.findMany({ where: { status: "final", canonicalStartAt: { gte: new Date(now.getTime() - 7 * DAY) } }, select: { id: true } });
  if (finals.length === 0) return { users: 0, settled: 0, pendingReview: 0 };
  const owners = await prisma.betEntry.findMany({ where: { status: "open", eventId: { in: finals.map((e) => e.id) } }, select: { userId: true }, distinct: ["userId"] });
  const result: SettlementResult = { users: owners.length, settled: 0, pendingReview: 0 };
  for (const { userId } of owners) {
    try {
      const r = await runAutoSettlement(userId);
      result.settled += r.autoConfirmed.length;
      result.pendingReview += r.pendingReview.length;
      if (r.autoConfirmed.length) await checkLimitsAfter(userId, "auto_settled", null); // RG stage C: record a reached limit, as the Tracker visit does
    } catch (error) {
      captureException(error, { stage: "scheduled_settlement" }); // one user's failure doesn't stop the others
    }
  }
  return result;
}

/** One tick. With `dryRun`, plans and reports without calling the provider or writing anything. */
export async function runTick(prisma: PrismaClient, opts: { now?: Date; dryRun?: boolean; cfg?: BudgetConfig } = {}): Promise<TickResult> {
  const now = opts.now ?? new Date();
  const plan = planTick(await gatherPlanInput(prisma, now, opts.cfg ?? budgetFromEnv()));
  const result: TickResult = { plan, ran: [], settlement: null, clv: null };
  if (opts.dryRun) return result;

  for (const action of plan.actions) {
    try {
      if (action.kind === "odds") {
        const s = await ingestLeague(prisma, { league: action.league, markets: ALL_MARKETS, sportsbooks: ALL_BOOKS });
        result.ran.push({ ...action, ok: !s.circuitBreakerOpen, detail: s.circuitBreakerOpen ? "skipped: circuit breaker open" : `${s.eventsFetched} games, ${s.snapshotsWritten} prices` });
      } else {
        const s = await ingestResultsForLeague(prisma, action.league);
        result.ran.push({ ...action, ok: !s.circuitBreakerOpen, detail: s.circuitBreakerOpen ? "skipped: circuit breaker open" : `${s.eventsCompleted} finished, ${s.eventsMatched} matched` });
      }
    } catch (error) {
      captureException(error, { stage: "scheduled_ingest", kind: action.kind, league: action.league });
      result.ran.push({ ...action, ok: false, detail: error instanceof Error ? error.message : String(error) });
    }
  }

  if (result.ran.some((r) => r.kind === "odds" && r.ok)) {
    try {
      const derived = await persistDerivedSnapshots(prisma);
      if (derived.marketsSnapshotted > 0 || derived.outcomesSnapshotted > 0) {
        await realtimeBus.publish({ type: "odds_tick", affectedMarkets: derived.marketsSnapshotted, affectedOutcomes: derived.outcomesSnapshotted, at: new Date().toISOString() });
      }
    } catch (error) {
      captureException(error, { stage: "scheduled_ingest_derived" });
    }
  }
  // free: settle bets on finished games, before CLV, so both see the same tick
  try {
    result.settlement = await settleFinishedGames(prisma, now);
  } catch (error) {
    captureException(error, { stage: "scheduled_settlement" });
  }
  // free: closing prices for any tracked game that started 15+ minutes ago
  try {
    result.clv = await captureClosingLines({ now });
  } catch (error) {
    captureException(error, { stage: "scheduled_ingest_clv" });
  }
  log.info("scheduled_ingest_tick", { cap: plan.cap, ran: result.ran.map((r) => `${r.kind}:${r.league}:${r.ok ? "ok" : "failed"}`), skipped: plan.skipped.length, settlement: result.settlement, clv: result.clv });
  return result;
}
