/**
 * Historical migration for M03.01 (line equivalence). Before 2026-12-05,
 * every spread/total line for an event was filed under one market (lineKey
 * "current"). This regroups those odds snapshots into one market per line,
 * using the same rules as live ingestion (lib/markets/lines.ts).
 *
 * Nothing is deleted from history:
 *  - every odds_snapshots row is kept; only its marketId/outcomeId change,
 *    and the full before/after mapping is returned for an audit file;
 *  - the old mixed-line markets are kept (opportunity_snapshots and
 *    consensus_snapshots history points at them), renamed to lineKey
 *    "legacy-mixed-lines" and set to status "suspended" so they're never
 *    matched, ranked or listed again;
 *  - current_odds pointers (derived: "latest snapshot per outcome and
 *    book") for the old outcomes are rebuilt under the new line outcomes.
 *
 * Idempotent: a second run finds every snapshot already in its line market
 * and changes nothing. Rollback: rollbackLineMarkets() below, or restore the
 * pre-migration backup (REVERT_LOG.md).
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { computeFreshness } from "../calc/freshness";
import { HARD_EXPIRY_SECONDS, SLA_SECONDS } from "../calc/freshness-config";
import type { MarketType } from "../types";
import { LEGACY_MIXED_LINE_KEY, MONEYLINE_LINE_KEY, lineIdentityFor, outcomeLabel, parseLineKey } from "./lines";

export interface SnapshotPlacement {
  snapshotId: string;
  marketId: string;
  marketType: MarketType;
  marketLineKey: string | null;
  eventId: string;
  outcomeId: string;
  side: string;
  point: number | null;
}

export interface SnapshotMove {
  snapshotId: string;
  fromMarketId: string;
  fromOutcomeId: string;
  eventId: string;
  marketType: MarketType;
  lineKey: string;
  line: number | null;
  side: string;
}

export interface LineMigrationPlan {
  moves: SnapshotMove[];
  /** Snapshots with no determinable line - left exactly where they are. */
  unplaceable: { snapshotId: string; marketId: string; reason: string }[];
  alreadyCorrect: number;
  /** Spread/total markets whose key isn't a valid line (the old shared markets) - to be marked legacy. */
  legacyMarketIds: string[];
}

/** Pure: decides where each spread/total snapshot belongs. No database access. */
export function planLineMigration(rows: SnapshotPlacement[]): LineMigrationPlan {
  const moves: SnapshotMove[] = [];
  const unplaceable: LineMigrationPlan["unplaceable"] = [];
  const legacy = new Set<string>();
  let alreadyCorrect = 0;

  for (const r of rows) {
    if (r.marketType === "moneyline") continue; // moneyline identity is unchanged
    if (parseLineKey(r.marketType, r.marketLineKey) === undefined) legacy.add(r.marketId);

    const identity = lineIdentityFor(r.marketType, r.side, r.point);
    if (!identity.ok) {
      unplaceable.push({ snapshotId: r.snapshotId, marketId: r.marketId, reason: identity.reason });
      continue;
    }
    if (identity.lineKey === r.marketLineKey) {
      alreadyCorrect += 1;
      continue;
    }
    moves.push({
      snapshotId: r.snapshotId,
      fromMarketId: r.marketId,
      fromOutcomeId: r.outcomeId,
      eventId: r.eventId,
      marketType: r.marketType,
      lineKey: identity.lineKey,
      line: identity.line,
      side: r.side
    });
  }
  return { moves, unplaceable, alreadyCorrect, legacyMarketIds: [...legacy].sort() };
}

export interface ApplySummary {
  snapshotsScanned: number;
  snapshotsMoved: number;
  alreadyCorrect: number;
  unplaceable: number;
  lineMarketsCreated: number;
  lineMarketsReused: number;
  outcomesCreated: number;
  currentOddsRebuilt: number;
  currentOddsRemoved: number;
  legacyMarketsMarked: number;
}

async function loadPlacements(db: Prisma.TransactionClient): Promise<SnapshotPlacement[]> {
  // odds_snapshots has no Prisma relation fields, so join in SQL.
  const rows = await db.$queryRaw<
    { id: string; point: Prisma.Decimal | null; outcomeId: string; marketId: string; marketType: string; lineKey: string | null; eventId: string; side: string }[]
  >`
    SELECT s.id, s.point, s."outcomeId", m.id AS "marketId", m."marketType"::text AS "marketType", m."lineKey", m."eventId", o.side
    FROM odds_snapshots s
    JOIN markets m ON m.id = s."marketId"
    JOIN outcomes o ON o.id = s."outcomeId"
    WHERE m."marketType" IN ('spread', 'total')
    ORDER BY s.id`;
  return rows.map((r) => ({
    snapshotId: r.id,
    marketId: r.marketId,
    marketType: r.marketType as MarketType,
    marketLineKey: r.lineKey,
    eventId: r.eventId,
    outcomeId: r.outcomeId,
    side: r.side,
    point: r.point === null ? null : Number(r.point)
  }));
}

/** Points current_odds for these outcomes at each book's latest snapshot (latest fetch, then latest observation). */
async function rebuildCurrentOdds(db: Prisma.TransactionClient, outcomeIds: string[]): Promise<number> {
  if (outcomeIds.length === 0) return 0;
  const latest = await db.$queryRaw<{ id: string; outcomeId: string; sportsbookId: string; observedAt: Date; fetchedAt: Date; marketType: MarketType }[]>`
    SELECT DISTINCT ON (s."outcomeId", s."sportsbookId") s.id, s."outcomeId", s."sportsbookId", s."observedAt", s."fetchedAt", m."marketType"::text AS "marketType"
    FROM odds_snapshots s JOIN markets m ON m.id = s."marketId"
    WHERE s."outcomeId" IN (${Prisma.join(outcomeIds)})
    ORDER BY s."outcomeId", s."sportsbookId", s."fetchedAt" DESC, s."observedAt" DESC, s.id DESC`;
  for (const row of latest) {
    const freshnessState = computeFreshness({
      observedAt: row.observedAt,
      now: row.fetchedAt,
      targetSlaSeconds: SLA_SECONDS[row.marketType],
      hardExpirySeconds: HARD_EXPIRY_SECONDS
    }).state;
    await db.currentOdds.upsert({
      where: { outcomeId_sportsbookId: { outcomeId: row.outcomeId, sportsbookId: row.sportsbookId } },
      update: { snapshotId: row.id, freshnessState },
      create: { outcomeId: row.outcomeId, sportsbookId: row.sportsbookId, snapshotId: row.id, freshnessState }
    });
  }
  return latest.length;
}

async function teamNamesByEvent(db: Prisma.TransactionClient, eventIds: string[]) {
  const participants = await db.eventParticipant.findMany({ where: { eventId: { in: eventIds } }, include: { team: true } });
  const byEvent = new Map<string, Map<string, { participantId: string; name: string }>>();
  for (const p of participants) {
    const m = byEvent.get(p.eventId) ?? new Map();
    m.set(p.side, { participantId: p.id, name: `${p.team.city ?? ""} ${p.team.name}`.trim() });
    byEvent.set(p.eventId, m);
  }
  return byEvent;
}

/**
 * Plans and (unless dryRun) applies the migration in one transaction. The
 * returned plan's `moves` is the audit record of every snapshot moved.
 */
export async function applyLineMigration(
  prisma: PrismaClient,
  { dryRun }: { dryRun: boolean }
): Promise<{ plan: LineMigrationPlan; summary: ApplySummary; moved: (SnapshotMove & { toMarketId: string; toOutcomeId: string })[] }> {
  return prisma.$transaction(
    async (db) => {
      const placements = await loadPlacements(db);
      const plan = planLineMigration(placements);
      const summary: ApplySummary = {
        snapshotsScanned: placements.length,
        snapshotsMoved: 0,
        alreadyCorrect: plan.alreadyCorrect,
        unplaceable: plan.unplaceable.length,
        lineMarketsCreated: 0,
        lineMarketsReused: 0,
        outcomesCreated: 0,
        currentOddsRebuilt: 0,
        currentOddsRemoved: 0,
        legacyMarketsMarked: 0
      };
      const moved: (SnapshotMove & { toMarketId: string; toOutcomeId: string })[] = [];
      if (dryRun) return { plan, summary, moved };

      const teams = await teamNamesByEvent(db, [...new Set(plan.moves.map((m) => m.eventId))]);
      const marketIdByKey = new Map<string, string>();
      const outcomeIdByKey = new Map<string, string>();

      for (const move of plan.moves) {
        const mKey = `${move.eventId}|${move.marketType}|${move.lineKey}`;
        let marketId = marketIdByKey.get(mKey);
        if (!marketId) {
          const existing = await db.market.findUnique({
            where: { eventId_marketType_period_lineKey: { eventId: move.eventId, marketType: move.marketType, period: "full_game", lineKey: move.lineKey } }
          });
          if (existing) summary.lineMarketsReused += 1;
          else summary.lineMarketsCreated += 1;
          marketId = (
            existing ??
            (await db.market.create({
              data: { eventId: move.eventId, marketType: move.marketType, period: "full_game", lineKey: move.lineKey, status: "open", rulesVersion: "v1" }
            }))
          ).id;
          marketIdByKey.set(mKey, marketId);
        }

        const oKey = `${marketId}|${move.side}`;
        let outcomeId = outcomeIdByKey.get(oKey);
        if (!outcomeId) {
          const existing = await db.outcome.findUnique({ where: { marketId_canonicalKey: { marketId, canonicalKey: move.side } } });
          if (existing) outcomeId = existing.id;
          else {
            const participant = move.side === "home" || move.side === "away" ? teams.get(move.eventId)?.get(move.side) : undefined;
            outcomeId = (
              await db.outcome.create({
                data: {
                  marketId,
                  participantId: participant?.participantId ?? null,
                  side: move.side,
                  canonicalKey: move.side,
                  label: outcomeLabel(move.marketType, move.side, move.line, participant?.name ?? "")
                }
              })
            ).id;
            summary.outcomesCreated += 1;
          }
          outcomeIdByKey.set(oKey, outcomeId);
        }
        moved.push({ ...move, toMarketId: marketId, toOutcomeId: outcomeId });
      }

      // Re-point snapshots, grouped by destination.
      const byTarget = new Map<string, { marketId: string; outcomeId: string; ids: string[] }>();
      for (const m of moved) {
        const t = byTarget.get(m.toOutcomeId) ?? { marketId: m.toMarketId, outcomeId: m.toOutcomeId, ids: [] };
        t.ids.push(m.snapshotId);
        byTarget.set(m.toOutcomeId, t);
      }
      for (const t of byTarget.values()) {
        const r = await db.oddsSnapshot.updateMany({ where: { id: { in: t.ids } }, data: { marketId: t.marketId, outcomeId: t.outcomeId } });
        summary.snapshotsMoved += r.count;
      }

      // current_odds: drop pointers on the old outcomes (their snapshots moved; the rows are kept), rebuild on the new ones.
      const fromOutcomes = [...new Set(moved.map((m) => m.fromOutcomeId))];
      if (fromOutcomes.length) {
        summary.currentOddsRemoved = (await db.currentOdds.deleteMany({ where: { outcomeId: { in: fromOutcomes } } })).count;
      }
      summary.currentOddsRebuilt = await rebuildCurrentOdds(db, [...new Set(moved.map((m) => m.toOutcomeId))]);

      for (const marketId of plan.legacyMarketIds) {
        await db.market.update({ where: { id: marketId }, data: { lineKey: LEGACY_MIXED_LINE_KEY, status: "suspended" } });
        summary.legacyMarketsMarked += 1;
      }

      return { plan, summary, moved };
    },
    { timeout: 600_000, maxWait: 20_000 }
  );
}

export interface RollbackSummary {
  snapshotsReturned: number;
  lineMarketsRemoved: number;
  lineMarketsKept: number;
  derivedSnapshotsRemoved: number;
  legacyMarketsRestored: number;
}

/**
 * Undoes the migration for code that predates M03.01: every spread/total
 * snapshot in a line market goes back to the event's single market (lineKey
 * "current"), current_odds is rebuilt there, and the then-empty line
 * markets are removed. Snapshots ingested AFTER the migration are moved
 * back too, so no odds history is lost.
 *
 * opportunity_snapshots / consensus_snapshots computed for line markets
 * after the migration block removing those markets. They're derived
 * (recomputed on every ingestion run), so with deleteDerived they're
 * removed; without it, those line markets are kept, suspended.
 */
export async function rollbackLineMarkets(prisma: PrismaClient, { deleteDerived }: { deleteDerived: boolean }): Promise<RollbackSummary> {
  return prisma.$transaction(
    async (db) => {
      const summary: RollbackSummary = { snapshotsReturned: 0, lineMarketsRemoved: 0, lineMarketsKept: 0, derivedSnapshotsRemoved: 0, legacyMarketsRestored: 0 };
      const markets = await db.market.findMany({ where: { marketType: { in: ["spread", "total"] } }, include: { outcomes: true } });
      const lineMarkets = markets.filter((m) => parseLineKey(m.marketType as MarketType, m.lineKey) !== undefined);
      const touchedLegacyOutcomes = new Set<string>();

      for (const lm of lineMarkets) {
        let legacy = markets.find((m) => m.eventId === lm.eventId && m.marketType === lm.marketType && (m.lineKey === LEGACY_MIXED_LINE_KEY || m.lineKey === MONEYLINE_LINE_KEY));
        if (!legacy) {
          legacy = {
            ...(await db.market.create({
              data: { eventId: lm.eventId, marketType: lm.marketType, period: "full_game", lineKey: LEGACY_MIXED_LINE_KEY, status: "suspended", rulesVersion: "v1" }
            })),
            outcomes: []
          };
          markets.push(legacy);
        }
        for (const o of lm.outcomes) {
          let target = legacy.outcomes.find((x) => x.canonicalKey === o.canonicalKey);
          if (!target) {
            target = await db.outcome.create({
              data: { marketId: legacy.id, participantId: o.participantId, side: o.side, canonicalKey: o.canonicalKey, label: o.side === "over" ? "Over" : o.side === "under" ? "Under" : `${o.label.replace(/ [+-]?[\d.]+$/, "")} (spread)` }
            });
            legacy.outcomes.push(target);
          }
          const r = await db.oddsSnapshot.updateMany({ where: { outcomeId: o.id }, data: { marketId: legacy.id, outcomeId: target.id } });
          summary.snapshotsReturned += r.count;
          touchedLegacyOutcomes.add(target.id);
          await db.currentOdds.deleteMany({ where: { outcomeId: o.id } });
        }
      }

      await rebuildCurrentOdds(db, [...touchedLegacyOutcomes]);

      for (const lm of lineMarkets) {
        const outcomeIds = lm.outcomes.map((o) => o.id);
        if (deleteDerived) {
          summary.derivedSnapshotsRemoved += (await db.opportunitySnapshot.deleteMany({ where: { outcomeId: { in: outcomeIds } } })).count;
          summary.derivedSnapshotsRemoved += (await db.consensusSnapshot.deleteMany({ where: { marketId: lm.id } })).count;
        }
        const blocking =
          (await db.opportunitySnapshot.count({ where: { outcomeId: { in: outcomeIds } } })) +
          (await db.consensusSnapshot.count({ where: { marketId: lm.id } })) +
          (await db.modelPrediction.count({ where: { outcomeId: { in: outcomeIds } } })) +
          (await db.marketRule.count({ where: { marketId: lm.id } }));
        if (blocking > 0) {
          await db.market.update({ where: { id: lm.id }, data: { status: "suspended" } });
          summary.lineMarketsKept += 1;
          continue;
        }
        await db.outcome.deleteMany({ where: { marketId: lm.id } });
        await db.market.delete({ where: { id: lm.id } });
        summary.lineMarketsRemoved += 1;
      }

      const legacyMarkets = await db.market.findMany({ where: { lineKey: LEGACY_MIXED_LINE_KEY } });
      for (const m of legacyMarkets) {
        await db.market.update({ where: { id: m.id }, data: { lineKey: MONEYLINE_LINE_KEY, status: "open" } });
        summary.legacyMarketsRestored += 1;
      }
      return summary;
    },
    { timeout: 600_000, maxWait: 20_000 }
  );
}
