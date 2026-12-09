/**
 * Postgres-backed read layer - the real counterpart to lib/mock/store.ts,
 * exposing the exact same function signatures so callers don't need to
 * know which data source is behind them (see ../data-source.ts).
 *
 * Deliberate scope boundary, stated plainly: consensus/edge/EV/score are
 * computed HERE, at read time, directly from CurrentOdds - exactly like
 * lib/mock/store.ts does from its in-memory quotes, rather than reading
 * back the persisted ConsensusSnapshot/OpportunitySnapshot rows that
 * lib/ingest/recompute.ts writes after each ingestion run. Those rows exist
 * for lineage/audit/historical-analysis (Section 8.1), not to serve reads -
 * recomputing at read time is always at least as fresh as the latest
 * snapshot, so this is still fully correct, just not the "compute once,
 * read cheaply forever" architecture a higher-traffic production system
 * should eventually move to by reading getAllMarketViewsWithScores's output
 * from storage instead of recomputing it below.
 *
 * Smoke-tested against a real, locally containerized Postgres (see
 * DEPLOYMENT.md) with the schema migrated and the catalog seeded but no
 * odds data ingested - confirms every function here runs cleanly against
 * a genuinely empty-but-real database instead of throwing. Not yet
 * exercised with actual odds data flowing through it (that needs a real
 * ODDS_PROVIDER_API_KEY, which doesn't exist in this environment) - that
 * gap is closed by structural parity with lib/mock/store.ts instead (same
 * calc functions, same gating rules, same shapes).
 */
import { cache as reactCache } from "react";
import { liveScoresEnabled, toLiveGameView } from "../live/live-scores";
import { prisma } from "./prisma";

/**
 * React's `cache()` only exists under the RSC runtime (Next.js maps "react"
 * to a server-specific build there). Under plain Node - e.g. Vitest, which
 * loads this module transitively through lib/data-source.ts even when
 * USE_MOCK_DATA means it's never called - that import resolves to
 * undefined, and calling it at module-load time throws before any test
 * even runs. Fall back to an identity wrapper outside the RSC runtime.
 */
const cache: typeof reactCache =
  typeof reactCache === "function" ? reactCache : (<T extends (...args: any[]) => any>(fn: T): T => fn) as typeof reactCache;
import { computeFreshness } from "../calc/freshness";
import { isOddsProviderDown } from "./data-status";
import { parseLineKey } from "../markets/lines";
import { activeQuoteKeys, computeOutcomeViews, isEligible } from "../markets/outcome-views";
import { SLA_SECONDS, HARD_EXPIRY_SECONDS } from "../calc/freshness-config";
import { opportunityScore, OPPORTUNITY_SCORE_VERSION } from "../calc/score";
import { DEFAULT_MAX_BANKROLL_FRACTION } from "../calc/kelly";
import type {
  BankrollSettings,
  BookQuote,
  EventSummary,
  LeagueKey,
  MarketType,
  MarketView,
  OpportunityRow,
  OutcomeView,
  ProviderHealthRow,
  SportsbookKey,
  TeamRef
} from "../types";

/** MVP scope (Decision Log): exactly these 4 books, matching lib/mock/catalog.ts. */
const MVP_SPORTSBOOKS: SportsbookKey[] = ["fanduel", "draftkings", "betmgm", "caesars"];

// ---------------------------------------------------------------------------
// Prisma fetch + shape into MarketView (consensus/edge/EV per outcome, no score yet)
// ---------------------------------------------------------------------------

const marketInclude = {
  event: {
    include: {
      league: true,
      participants: { include: { team: true } },
      liveState: true
    }
  },
  outcomes: {
    include: {
      currentOdds: { include: { sportsbook: true, snapshot: true } }
    }
  }
} as const;

type MarketRow = NonNullable<Awaited<ReturnType<typeof fetchOneMarketRow>>>;

async function fetchOneMarketRow(marketId: string) {
  return prisma.market.findUnique({ where: { id: marketId }, include: marketInclude });
}

function buildEventSummary(marketRow: { event: any }): EventSummary {
  const event = marketRow.event;
  const homeParticipant = event.participants.find((p: any) => p.side === "home");
  const awayParticipant = event.participants.find((p: any) => p.side === "away");
  const leagueKey = event.league.key as LeagueKey;

  const toTeamRef = (participant: any): TeamRef => ({
    key: participant.team.key,
    name: participant.team.name,
    city: participant.team.city ?? "",
    leagueKey
  });

  const home = toTeamRef(homeParticipant);
  const away = toTeamRef(awayParticipant);

  const live = toLiveGameView(event.liveState);

  return {
    id: event.id,
    leagueKey,
    home,
    away,
    startAt: event.canonicalStartAt.toISOString(),
    status: event.status === "final" ? "final" : event.status === "live" ? "live" : "scheduled",
    homeScore: event.homeScore ?? null,
    awayScore: event.awayScore ?? null,
    // Real venue name from the live-scores feed when ESPN has reported this
    // game (it does from schedule time on); otherwise null and the UI shows
    // no venue. It used to fall back to a made-up "${city} Arena", which
    // presented invented data as real (audit §7 #13). Venue rows aren't seeded.
    venue: (liveScoresEnabled() ? event.liveState?.venueName : null) ?? null,
    isOutdoor: leagueKey === "nfl" || leagueKey === "mlb",
    live
  };
}

/**
 * One market row -> MarketView. Line equivalence (M03.01) is enforced by the
 * shared lib/markets/outcome-views.ts: only quotes on this market's line are
 * compared, de-vigged or ranked, exactly as in lib/mock/store.ts.
 *
 * `activeKeys` (from activeQuoteKeys) drops quotes a book has superseded by
 * moving to another line - they stay in history (odds_snapshots), but are
 * no longer an offered price. `active` is false for a spread/total market no
 * book currently offers, or whose line is unknown (the legacy mixed-line
 * markets); those are hidden from listings and rankings but still resolve
 * by ID, so an old analyzer link shows "unavailable" rather than a 404.
 */
function buildMarketView(marketRow: any, activeKeys: Set<string>, providerAvailable = true): { view: MarketView; active: boolean } {
  const event = buildEventSummary(marketRow);
  const marketType = marketRow.marketType as MarketType;
  const line = parseLineKey(marketType, marketRow.lineKey);
  const now = new Date();

  const outcomes = marketRow.outcomes.map((o: any) => ({
    outcomeId: o.id,
    label: o.label,
    side: o.side as OutcomeView["side"],
    quotes: o.currentOdds
      .filter((row: any) => activeKeys.has(`${o.id}|${row.sportsbook.key}`))
      .map(
        (row: any): BookQuote => ({
          sportsbookKey: row.sportsbook.key as SportsbookKey,
          sportsbookName: row.sportsbook.name,
          americanOdds: row.snapshot.americanOdds,
          decimalOdds: Number(row.snapshot.decimalOdds),
          point: row.snapshot.point !== null ? Number(row.snapshot.point) : null,
          observedAt: row.snapshot.observedAt.toISOString(),
          freshness: computeFreshness({
            observedAt: row.snapshot.observedAt,
            now,
            targetSlaSeconds: SLA_SECONDS[marketType],
            hardExpirySeconds: HARD_EXPIRY_SECONDS,
            providerAvailable // an open circuit breaker makes every quote "unavailable", as the demo store already does
          }).state
        })
      )
  }));

  const result = computeOutcomeViews({ marketType, line, outcomes, books: MVP_SPORTSBOOKS });
  const hasQuotes = result.outcomes.some((o) => o.quotes.length > 0);
  const active = marketType === "moneyline" ? true : line !== undefined && hasQuotes;

  return {
    view: {
      marketId: marketRow.id,
      event,
      marketType,
      line: line ?? null,
      period: "full_game",
      rulesVersion: marketRow.rulesVersion,
      outcomes: result.outcomes
    },
    active
  };
}

/**
 * Fetches and scores EVERY market, exactly mirroring lib/mock/store.ts's
 * module-level `marketViews` + `attachOpportunityScores`. Score percentile
 * is a ranking aid computed across the FULL cohort for its market type
 * (not just whatever a caller later filters to) - so this always loads
 * everything, then listMarkets/listOpportunities filter the result, same
 * as the mock version's architecture.
 *
 * Wrapped in React's `cache()` so multiple calls within one request (e.g. a
 * page calling listOpportunities and getFreshnessHealth) share one fetch
 * instead of hitting Postgres twice.
 */
const loadMarketViews = cache(async (): Promise<{ active: MarketView[]; inactive: MarketView[] }> => {
  const [marketRows, providerDown] = await Promise.all([prisma.market.findMany({ include: marketInclude }), isOddsProviderDown()]);
  const activeKeys = activeQuoteKeys(
    marketRows.flatMap((m: any) =>
      m.outcomes.flatMap((o: any) =>
        o.currentOdds.map((row: any) => ({
          eventId: m.eventId,
          marketType: m.marketType as MarketType,
          outcomeId: o.id,
          sportsbookKey: row.sportsbook.key,
          fetchedAt: row.snapshot.fetchedAt
        }))
      )
    )
  );
  const built = marketRows.map((row: any) => buildMarketView(row, activeKeys, !providerDown));
  const views = built.filter((b) => b.active).map((b) => b.view);
  const inactive = built.filter((b) => !b.active).map((b) => b.view);

  const cohortEdges = new Map<MarketType, number[]>();
  for (const view of views) {
    for (const outcome of view.outcomes) {
      if (outcome.edgePp === null || outcome.dataQuality !== "complete") continue;
      const arr = cohortEdges.get(view.marketType) ?? [];
      arr.push(outcome.edgePp);
      cohortEdges.set(view.marketType, arr);
    }
  }
  for (const arr of cohortEdges.values()) arr.sort((a, b) => a - b);

  function percentile(marketType: MarketType, value: number): number {
    const arr = cohortEdges.get(marketType) ?? [];
    if (arr.length === 0) return 50;
    let count = 0;
    for (const v of arr) if (v <= value) count += 1;
    return (count / arr.length) * 100;
  }

  const now = Date.now();
  for (const view of views) {
    for (const outcome of view.outcomes) {
      if (outcome.edgePp === null || outcome.dataQuality !== "complete" || !outcome.consensus) continue;

      const quotesFresh = outcome.quotes.filter((q) => isEligible(q.freshness));
      const sortedByPrice = [...quotesFresh].sort((a, b) => b.decimalOdds - a.decimalOdds);
      const best = sortedByPrice[0];
      const second = sortedByPrice[1];
      const priceAdvantage = best && second ? Math.min(100, ((best.decimalOdds - second.decimalOdds) / best.decimalOdds) * 800) : 0;

      const consensusDepth = Math.min(100, (outcome.consensus.eligibleBooks / MVP_SPORTSBOOKS.length) * 100);

      const decimals = outcome.quotes.map((q) => q.decimalOdds);
      const mean = decimals.reduce((s, d) => s + d, 0) / decimals.length;
      const variance = decimals.reduce((s, d) => s + (d - mean) ** 2, 0) / decimals.length;
      const stability = Math.max(0, 100 - variance * 4000);

      const freshestAgeSeconds = quotesFresh.length ? Math.min(...quotesFresh.map((q) => (now - new Date(q.observedAt).getTime()) / 1000)) : HARD_EXPIRY_SECONDS;
      const freshnessScore = Math.max(0, 100 - (freshestAgeSeconds / HARD_EXPIRY_SECONDS) * 100);

      const result = opportunityScore({
        edgePercentile: percentile(view.marketType, outcome.edgePp),
        priceAdvantage,
        consensusDepth,
        liquidityProxy: consensusDepth,
        stability,
        freshness: freshnessScore
      });

      outcome.score = result.score;
      outcome.scoreVersion = OPPORTUNITY_SCORE_VERSION;
    }
  }

  return { active: views, inactive };
});

/**
 * Every currently offered market, scored. Line markets no book offers any
 * more (and the legacy mixed-line markets) are excluded - see buildMarketView.
 */
export const getAllMarketViewsWithScores = cache(async (): Promise<MarketView[]> => (await loadMarketViews()).active);


// ---------------------------------------------------------------------------
// Public query API - same signatures as lib/mock/store.ts, async throughout.
// ---------------------------------------------------------------------------

export async function listMarkets(filters?: { leagueKey?: LeagueKey; marketType?: MarketType }): Promise<MarketView[]> {
  const views = await getAllMarketViewsWithScores();
  return views.filter((m) => (!filters?.leagueKey || m.event.leagueKey === filters.leagueKey) && (!filters?.marketType || m.marketType === filters.marketType));
}

export async function getMarketById(marketId: string): Promise<MarketView | null> {
  const { active, inactive } = await loadMarketViews();
  return active.find((m) => m.marketId === marketId) ?? inactive.find((m) => m.marketId === marketId) ?? null;
}

/**
 * Line history for one outcome, merged across all books rather than one
 * specific book's line - a documented simplification. Gaps are flagged
 * when the time between consecutive observations exceeds an hour, which is
 * generously wider than any market's SLA/hard-expiry window, so normal
 * polling cadence never gets flagged as a gap.
 */
const HISTORY_GAP_THRESHOLD_SECONDS = 3600;

export async function getPriceHistory(outcomeId: string): Promise<{ at: string; decimalOdds: number; gapBefore: boolean }[]> {
  const snapshots = await prisma.oddsSnapshot.findMany({
    where: { outcomeId },
    orderBy: { observedAt: "asc" }
  });

  return snapshots.map((snap, i) => {
    const gapBefore = i > 0 && (snap.observedAt.getTime() - snapshots[i - 1]!.observedAt.getTime()) / 1000 > HISTORY_GAP_THRESHOLD_SECONDS;
    return { at: snap.observedAt.toISOString(), decimalOdds: Number(snap.decimalOdds), gapBefore };
  });
}

export interface OpportunityFilters {
  leagueKey?: LeagueKey;
  marketType?: MarketType;
  minEdgePp?: number;
  sportsbookKey?: SportsbookKey;
}

export async function listOpportunities(filters: OpportunityFilters = {}): Promise<OpportunityRow[]> {
  const views = await getAllMarketViewsWithScores();
  const rows: OpportunityRow[] = [];

  for (const view of views) {
    if (filters.leagueKey && view.event.leagueKey !== filters.leagueKey) continue;
    if (filters.marketType && view.marketType !== filters.marketType) continue;

    for (const outcome of view.outcomes) {
      if (outcome.dataQuality !== "complete") continue;
      if (!outcome.bestQuote || outcome.edgePp === null || outcome.score === null) continue;
      if (filters.minEdgePp !== undefined && outcome.edgePp < filters.minEdgePp) continue;
      if (filters.sportsbookKey && outcome.bestQuote.sportsbookKey !== filters.sportsbookKey) continue;

      rows.push({
        outcomeId: outcome.outcomeId,
        marketId: view.marketId,
        marketType: view.marketType,
        event: view.event,
        outcomeLabel: outcome.label,
        point: outcome.point,
        bestQuote: outcome.bestQuote,
        edgePp: outcome.edgePp,
        evPercent: outcome.evPercent ?? 0,
        score: outcome.score,
        scoreVersion: outcome.scoreVersion ?? OPPORTUNITY_SCORE_VERSION,
        consensusEligibleBooks: outcome.consensus?.eligibleBooks ?? 0,
        dataQuality: "complete",
        edgeSource: "market"
      });
    }
  }

  return rows.sort((a, b) => b.score - a.score);
}

export async function findOutcome(outcomeId: string): Promise<{ market: MarketView; outcome: OutcomeView } | null> {
  const { active, inactive } = await loadMarketViews();
  for (const view of [...active, ...inactive]) {
    const outcome = view.outcomes.find((o) => o.outcomeId === outcomeId);
    if (outcome) return { market: view, outcome };
  }
  return null;
}

export async function listMappingReviewItems(): Promise<{ key: string; label: string; detail: string }[]> {
  // Real mapping exceptions fire BEFORE an outcome/event can be created
  // (see lib/ingest/identity.ts) - there is no resolved event/outcome to
  // show, unlike the mock's flagged-outcome demo concept. That's a real
  // architectural difference, not a shape bug.
  const open = await prisma.mappingException.findMany({ where: { status: "open" }, orderBy: { createdAt: "desc" } });
  return open.map((e) => ({ key: e.id, label: `${e.entityType}: "${e.sourceKey}"`, detail: e.reason }));
}

export async function getFreshnessHealth() {
  const views = await getAllMarketViewsWithScores();
  let total = 0;
  let healthy = 0;
  for (const view of views) {
    for (const outcome of view.outcomes) {
      for (const quote of outcome.quotes) {
        total += 1;
        if (isEligible(quote.freshness)) healthy += 1;
      }
    }
  }
  return { total, healthy, pctHealthy: total === 0 ? 1 : healthy / total };
}

export async function listSportsbooks() {
  const books = await prisma.sportsbook.findMany({ where: { key: { in: MVP_SPORTSBOOKS } } });
  return books.map((b) => ({ key: b.key as SportsbookKey, name: b.name }));
}

export async function listLeagues() {
  const leagues = await prisma.league.findMany();
  return leagues.map((l) => ({ key: l.key as LeagueKey, name: l.name }));
}

export interface AuditLogRow {
  id: string;
  actorType: string;
  actorId: string | null;
  action: string;
  objectType: string;
  objectId: string;
  createdAt: string;
}

/** PRD Section 11.1's own dedicated "Audit" admin module: "Immutable admin
 * actions, exports, sign-ins, overrides, and data corrections." Real-mode
 * only - see lib/audit/log.ts's header for why mock mode has no
 * equivalent, same reasoning already established for MFA. */
export async function getRecentAuditLogs(limit = 25): Promise<AuditLogRow[]> {
  const rows = await prisma.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: limit });
  return rows.map((row) => ({
    id: row.id,
    actorType: row.actorType,
    actorId: row.actorId,
    action: row.action,
    objectType: row.objectType,
    objectId: row.objectId,
    createdAt: row.createdAt.toISOString()
  }));
}

export async function getProviderHealth(): Promise<ProviderHealthRow[]> {
  const [rows, books] = await Promise.all([
    prisma.providerHealth.findMany({ include: { provider: true } }),
    listSportsbooks()
  ]);
  const booksCovered = books.map((b) => b.name);

  return rows.map((row) => ({
    providerKey: row.provider.key,
    providerName: row.provider.name,
    booksCovered,
    status: row.circuitBreakerOpen ? "down" : row.errorRate > 0.1 ? "degraded" : "healthy",
    quotaRemaining: row.quotaRemaining,
    latencyMs: row.latencyMs,
    lastSuccessAt: row.lastSuccessAt ? row.lastSuccessAt.toISOString() : null,
    circuitBreakerOpen: row.circuitBreakerOpen,
    consecutiveFailures: row.consecutiveFailures
  }));
}

/**
 * Real counterpart to lib/mock/user-data.ts's in-memory bankroll map -
 * Section 6.4. Plain columns, no encryption-at-rest: unlike BetEntry.
 * notesEncrypted (freeform user text, a real sensitivity concern), a
 * starting amount and a stake-fraction are just numbers, not notes -
 * confirmed with the founder before wiring this up (DECISIONS.md item 6).
 */
export async function getBankroll(userId: string): Promise<BankrollSettings | null> {
  const row = await prisma.bankroll.findUnique({ where: { userId } });
  if (!row) return null;
  return {
    startingAmount: Number(row.startingAmount),
    currency: "USD",
    maxStakeFraction: Number(row.maxStakeFraction),
    kellySizingEnabled: row.kellySizingEnabled,
    updatedAt: row.updatedAt.toISOString()
  };
}

export async function setBankroll(
  userId: string,
  input: { startingAmount: number; maxStakeFraction: number; kellySizingEnabled: boolean }
): Promise<BankrollSettings> {
  // Same defense-in-depth cap lib/mock/user-data.ts applies, even though
  // lib/api/schemas.ts's bankrollSchema already enforces it before this is
  // ever called.
  const maxStakeFraction = Math.min(input.maxStakeFraction, DEFAULT_MAX_BANKROLL_FRACTION);
  const row = await prisma.bankroll.upsert({
    where: { userId },
    update: { startingAmount: input.startingAmount, maxStakeFraction, kellySizingEnabled: input.kellySizingEnabled },
    create: { userId, startingAmount: input.startingAmount, maxStakeFraction, kellySizingEnabled: input.kellySizingEnabled }
  });
  return {
    startingAmount: Number(row.startingAmount),
    currency: "USD",
    maxStakeFraction: Number(row.maxStakeFraction),
    kellySizingEnabled: row.kellySizingEnabled,
    updatedAt: row.updatedAt.toISOString()
  };
}

/** deleteMany (not delete) so clearing a bankroll that was never set is a
 * harmless no-op rather than a thrown P2025 - matches Map.delete()'s own
 * boolean-return, never-throws semantics on the mock side. */
export async function clearBankroll(userId: string): Promise<boolean> {
  const { count } = await prisma.bankroll.deleteMany({ where: { userId } });
  return count > 0;
}
