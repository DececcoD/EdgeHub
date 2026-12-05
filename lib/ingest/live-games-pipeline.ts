/**
 * Live game-state ingestion from ESPN's unofficial scoreboard - the
 * TypeScript port of the founder-supplied Python prototype
 * (sports_ingest.py). Same data (score, clock, period, venue, stat
 * leaders), but written to Postgres through the same provider/identity/
 * circuit-breaker machinery every other pipeline here uses, instead of to
 * a parallel tree of JSON files.
 *
 * INTERNAL ONLY until DECISIONS.md item 9 is cleared (see
 * lib/providers/espn/types.ts's header). Two internal uses today:
 * 1. LiveGameState - in-game context (clock/period/score) per canonical Event.
 * 2. A settlement cross-check: when ESPN reports a game final and the Odds
 *    API's result is already on Event, a disagreement is flagged
 *    (LiveGameState.resultDiscrepancy + a warn log) for a human to look at.
 *
 * Never writes Event.status/homeScore/awayScore - the licensed Odds API
 * (lib/ingest/results-pipeline.ts) stays the settlement source of truth.
 *
 * Never creates Events either. ESPN games are matched onto Events the
 * odds pipeline already created (same league, same home/away teams, start
 * within a window); a game with no such Event is counted and skipped -
 * there are no odds to give context to. Ambiguous matches become a
 * MappingException, never a guess (lib/ingest/identity.ts's rule).
 */
import type { PrismaClient } from "@prisma/client";
import { fetchScoreboard } from "../providers/espn/client";
import { normalizeScoreboard, type NormalizedLiveGame } from "../providers/espn/normalize";
import { log } from "../observability";
import { recordFailure, recordSuccess, shouldSkip } from "./circuit-breaker";
import { resolveTeam } from "./identity";
import type { LeagueKey } from "../types";

export const PROVIDER_KEY = "espn";
const MATCH_WINDOW_MS = 12 * 60 * 60_000; // ESPN vs Odds API start times can differ (TBD kickoffs, flex scheduling)
const DOUBLEHEADER_TIEBREAK_MS = 90 * 60_000; // same teams twice in one window (MLB doubleheaders): only accept the one clearly closest

/** "YYYYMMDD" for the current US Eastern date - the calendar ESPN's scoreboard uses. */
export function easternDateKey(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get("year")}${get("month")}${get("day")}`;
}

/**
 * ESPN's default scoreboard keeps showing the previous day's slate for
 * hours after midnight Eastern (observed live 2026-12-05 ~01:00 ET: the
 * default NHL view had only Dec 4 games, missing every game that night).
 * The Python prototype had the same blind spot. Fetching the default view
 * (yesterday's late finals - useful for the results cross-check - and the
 * NFL's full week) plus an explicit today's-date view, deduped by event ID,
 * covers both. A failure of either request fails the run.
 */
async function fetchCurrentSlate(league: LeagueKey) {
  const [defaultView, todayView] = await Promise.all([fetchScoreboard(league), fetchScoreboard(league, { date: easternDateKey() })]);
  const byId = new Map(defaultView.events.map((e) => [e.id, e]));
  for (const e of todayView.events) byId.set(e.id, e);
  return [...byId.values()];
}

export interface LiveIngestSummary {
  runId: string;
  gamesFetched: number;
  gamesSkippedMalformed: number;
  gamesMatched: number;
  gamesUnmatched: number;
  gamesLive: number;
  resultDiscrepancies: number;
  circuitBreakerOpen: boolean;
}

interface MatchedEvent {
  id: string;
  status: string;
  homeScore: number | null;
  awayScore: number | null;
}

async function recordAmbiguousEvent(prisma: PrismaClient, providerId: string, sourceKey: string, reason: string) {
  const existing = await prisma.mappingException.findFirst({ where: { providerId, entityType: "event", sourceKey, status: "open" } });
  if (!existing) await prisma.mappingException.create({ data: { providerId, entityType: "event", sourceKey, reason, status: "open" } });
}

async function matchEvent(prisma: PrismaClient, providerId: string, leagueId: string, game: NormalizedLiveGame): Promise<MatchedEvent | null> {
  const select = { id: true, status: true, homeScore: true, awayScore: true } as const;

  const cached = await prisma.sourceEntity.findUnique({
    where: { providerId_sourceKey_entityType: { providerId, sourceKey: game.providerEventId, entityType: "event" } }
  });
  if (cached?.canonicalEntityId) {
    return prisma.event.findUnique({ where: { id: cached.canonicalEntityId }, select });
  }

  const [homeTeamId, awayTeamId] = await Promise.all([
    resolveTeam(prisma, providerId, leagueId, game.homeTeamName),
    resolveTeam(prisma, providerId, leagueId, game.awayTeamName)
  ]);
  if (!homeTeamId || !awayTeamId) return null; // resolveTeam already recorded the MappingException

  const start = new Date(game.startTime).getTime();
  const candidates = await prisma.event.findMany({
    where: {
      leagueId,
      canonicalStartAt: { gte: new Date(start - MATCH_WINDOW_MS), lte: new Date(start + MATCH_WINDOW_MS) },
      AND: [
        { participants: { some: { teamId: homeTeamId, side: "home" } } },
        { participants: { some: { teamId: awayTeamId, side: "away" } } }
      ]
    },
    select: { ...select, canonicalStartAt: true }
  });

  let chosen = candidates.length === 1 ? candidates[0] : undefined;
  if (candidates.length > 1) {
    const close = candidates.filter((c) => Math.abs(c.canonicalStartAt.getTime() - start) <= DOUBLEHEADER_TIEBREAK_MS);
    if (close.length === 1) chosen = close[0];
    else {
      await recordAmbiguousEvent(
        prisma,
        providerId,
        game.providerEventId,
        `Ambiguous: ${candidates.length} canonical events match ESPN game "${game.awayTeamName} @ ${game.homeTeamName}" at ${game.startTime}.`
      );
      return null;
    }
  }
  if (!chosen) return null; // odds pipeline never ingested this game - nothing to attach to

  await prisma.sourceEntity.create({
    data: { providerId, sourceKey: game.providerEventId, entityType: "event", canonicalEntityId: chosen.id, confidence: 1.0 }
  });
  return { id: chosen.id, status: chosen.status, homeScore: chosen.homeScore, awayScore: chosen.awayScore };
}

export function hasResultDiscrepancy(game: NormalizedLiveGame, event: MatchedEvent): boolean {
  if (!game.completed || event.status !== "final") return false;
  if (event.homeScore === null || event.awayScore === null || game.homeScore === null || game.awayScore === null) return false;
  return event.homeScore !== game.homeScore || event.awayScore !== game.awayScore;
}

export async function ingestLiveGamesForLeague(prisma: PrismaClient, league: LeagueKey): Promise<LiveIngestSummary> {
  const provider = await prisma.provider.findUnique({ where: { key: PROVIDER_KEY } });
  if (!provider) throw new Error(`Provider "${PROVIDER_KEY}" is not seeded. Run "npm run db:seed" before ingesting.`);
  const providerId = provider.id;

  const leagueRow = await prisma.league.findUnique({ where: { key: league } });
  if (!leagueRow) throw new Error(`League "${league}" is not seeded. Run "npm run db:seed" before ingesting.`);

  const empty = { gamesFetched: 0, gamesSkippedMalformed: 0, gamesMatched: 0, gamesUnmatched: 0, gamesLive: 0, resultDiscrepancies: 0 };

  if (await shouldSkip(prisma, providerId)) {
    const run = await prisma.ingestionRun.create({
      data: {
        providerId,
        status: "skipped",
        finishedAt: new Date(),
        errorSummary: `Circuit breaker open for "${PROVIDER_KEY}" - skipped without calling the provider.`
      }
    });
    return { runId: run.id, ...empty, circuitBreakerOpen: true };
  }

  const run = await prisma.ingestionRun.create({ data: { providerId, status: "running" } });
  const startedAt = Date.now();

  try {
    const events = await fetchCurrentSlate(league);
    const observedAt = new Date();
    const { games, skipped } = normalizeScoreboard(league, events);

    let matched = 0;
    let unmatched = 0;
    let discrepancies = 0;

    for (const game of games) {
      const event = await matchEvent(prisma, providerId, leagueRow.id, game);
      if (!event) {
        unmatched += 1;
        continue;
      }
      matched += 1;

      const resultDiscrepancy = hasResultDiscrepancy(game, event);
      if (resultDiscrepancy) {
        discrepancies += 1;
        log.warn("live_ingest_result_discrepancy", {
          league,
          eventId: event.id,
          espnEventId: game.providerEventId,
          oddsApiScore: `${event.awayScore}-${event.homeScore}`,
          espnScore: `${game.awayScore}-${game.homeScore}`
        });
      }

      const data = {
        providerId,
        providerEventId: game.providerEventId,
        state: game.state,
        statusName: game.statusName,
        statusDetail: game.statusDetail,
        completed: game.completed,
        period: game.period,
        clock: game.clock,
        homeScore: game.homeScore,
        awayScore: game.awayScore,
        venueName: game.venueName,
        leaders: game.leaders as unknown as object,
        resultDiscrepancy,
        observedAt
      };
      await prisma.liveGameState.upsert({ where: { eventId: event.id }, update: data, create: { eventId: event.id, ...data } });
    }

    await prisma.ingestionRun.update({
      where: { id: run.id },
      data: { status: "success", finishedAt: new Date(), recordsProcessed: matched }
    });
    await prisma.providerHealth.upsert({
      where: { providerId },
      update: { latencyMs: Date.now() - startedAt, lastSuccessAt: new Date() },
      create: { providerId, latencyMs: Date.now() - startedAt, lastSuccessAt: new Date() }
    });
    await recordSuccess(prisma, providerId);

    return {
      runId: run.id,
      gamesFetched: events.length,
      gamesSkippedMalformed: skipped,
      gamesMatched: matched,
      gamesUnmatched: unmatched,
      gamesLive: games.filter((g) => g.state === "in").length,
      resultDiscrepancies: discrepancies,
      circuitBreakerOpen: false
    };
  } catch (error) {
    await prisma.ingestionRun.update({
      where: { id: run.id },
      data: { status: "failed", finishedAt: new Date(), errorSummary: error instanceof Error ? error.message : String(error) }
    });
    await recordFailure(prisma, providerId);
    throw error;
  }
}
