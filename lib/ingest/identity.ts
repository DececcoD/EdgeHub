/**
 * Canonical identity resolution - Section 7.3 step 3 ("Map source sport,
 * league, participant, event, market, outcome, and book to canonical
 * IDs") and Section 11.1's Mapping Review admin module. Ambiguous or
 * unmatched provider data becomes a MappingException row, never a guess -
 * "suppress ambiguous mappings" per the Section 16.1 risk register.
 *
 * Requires the canonical catalog to already be seeded (prisma/seed.ts) -
 * team/league resolution has nothing to match against on an empty database.
 */
import type { PrismaClient } from "@prisma/client";
import type { NormalizedEvent, NormalizedQuote } from "../providers/the-odds-api/normalize";
import { lineIdentityFor, outcomeLabel } from "../markets/lines";

const TEAM_MATCH_CONFIDENCE = 1.0;
const MAPPING_REVIEW_THRESHOLD = 0.8; // matches lib/calc/freshness.ts default

export interface ResolvedEvent {
  eventId: string;
  homeTeamId: string;
  awayTeamId: string;
  /** EventParticipant.id, NOT Team.id - Outcome.participantId's foreign key
   * points at event_participants, since a team can appear in many events.
   * A real, previously-undiscovered bug here (this file passed Team.id
   * straight through as if it were the participant ID) was only caught by
   * running real fetched odds through resolveMarketAndOutcome() against an
   * actual Postgres foreign-key constraint - mock mode never exercises
   * this code at all, and every prior real-Postgres verification of this
   * pipeline ran against zero real markets (see DEPLOYMENT.md). */
  homeParticipantId: string;
  awayParticipantId: string;
  homeTeamName: string;
  awayTeamName: string;
}

async function recordMappingException(
  prisma: PrismaClient,
  providerId: string,
  entityType: string,
  sourceKey: string,
  reason: string
): Promise<void> {
  const existing = await prisma.mappingException.findFirst({
    where: { providerId, entityType, sourceKey, status: "open" }
  });
  if (existing) return; // don't spam duplicate exceptions for the same unresolved key
  await prisma.mappingException.create({ data: { providerId, entityType, sourceKey, reason, status: "open" } });
}

/**
 * Resolves one provider team name to a canonical Team ID, caching the
 * result in ProviderMapping so repeated ingestion runs don't redo the
 * name-matching work. Returns null (and records a MappingException)
 * instead of guessing when the match is ambiguous or absent.
 */
export async function resolveTeam(
  prisma: PrismaClient,
  providerId: string,
  leagueId: string,
  providerTeamName: string
): Promise<string | null> {
  const cached = await prisma.providerMapping.findFirst({
    where: { providerId, entityType: "team", sourceKey: providerTeamName },
    orderBy: { confidence: "desc" }
  });
  if (cached && cached.confidence >= MAPPING_REVIEW_THRESHOLD) return cached.canonicalId;

  const candidates = await prisma.team.findMany({ where: { leagueId } });
  const normalized = providerTeamName.trim().toLowerCase();
  // city is nullable/empty for teams with no city in their name (the Athletics) - never let it render as "null".
  const matches = candidates.filter((team) => `${team.city ?? ""} ${team.name}`.trim().toLowerCase() === normalized);

  if (matches.length !== 1) {
    await recordMappingException(
      prisma,
      providerId,
      "team",
      providerTeamName,
      matches.length === 0 ? `No canonical team matched "${providerTeamName}".` : `Ambiguous: ${matches.length} teams matched "${providerTeamName}".`
    );
    return null;
  }

  const team = matches[0]!;
  await prisma.providerMapping.create({
    data: { providerId, entityType: "team", sourceKey: providerTeamName, canonicalId: team.id, confidence: TEAM_MATCH_CONFIDENCE }
  });
  return team.id;
}

/**
 * Resolves (or creates) the canonical Event for one normalized provider
 * event, using SourceEntity as the idempotency anchor so re-running
 * ingestion against the same provider event never creates a duplicate.
 */
export async function resolveEvent(prisma: PrismaClient, providerId: string, normalized: NormalizedEvent): Promise<ResolvedEvent | null> {
  const league = await prisma.league.findUnique({ where: { key: normalized.league } });
  if (!league) {
    throw new Error(
      `League "${normalized.league}" is not seeded. Run "npm run db:seed" before ingesting - identity resolution has nothing to match against on an empty catalog.`
    );
  }

  const [homeTeamId, awayTeamId] = await Promise.all([
    resolveTeam(prisma, providerId, league.id, normalized.homeTeamName),
    resolveTeam(prisma, providerId, league.id, normalized.awayTeamName)
  ]);
  if (!homeTeamId || !awayTeamId) return null; // mapping exception already recorded for whichever side failed

  const existingSource = await prisma.sourceEntity.findUnique({
    where: { providerId_sourceKey_entityType: { providerId, sourceKey: normalized.providerEventId, entityType: "event" } }
  });
  if (existingSource?.canonicalEntityId) {
    const participants = await prisma.eventParticipant.findMany({ where: { eventId: existingSource.canonicalEntityId } });
    const home = participants.find((p) => p.side === "home");
    const away = participants.find((p) => p.side === "away");
    if (!home || !away) {
      throw new Error(`Event ${existingSource.canonicalEntityId} is missing a home or away EventParticipant row - data corruption, not a normal mapping gap.`);
    }
    return {
      eventId: existingSource.canonicalEntityId,
      homeTeamId,
      awayTeamId,
      homeParticipantId: home.id,
      awayParticipantId: away.id,
      homeTeamName: normalized.homeTeamName,
      awayTeamName: normalized.awayTeamName
    };
  }

  const event = await prisma.event.create({
    data: {
      leagueId: league.id,
      canonicalStartAt: new Date(normalized.commenceTime),
      status: "scheduled",
      sourceConfidence: 1.0,
      participants: {
        create: [
          { teamId: homeTeamId, side: "home" },
          { teamId: awayTeamId, side: "away" }
        ]
      }
    },
    include: { participants: true }
  });

  await prisma.sourceEntity.create({
    data: { providerId, sourceKey: normalized.providerEventId, entityType: "event", canonicalEntityId: event.id, confidence: 1.0 }
  });

  const home = event.participants.find((p) => p.side === "home");
  const away = event.participants.find((p) => p.side === "away");
  if (!home || !away) {
    throw new Error(`Just-created event ${event.id} is missing a home or away EventParticipant row - the nested create above didn't behave as expected.`);
  }

  return {
    eventId: event.id,
    homeTeamId,
    awayTeamId,
    homeParticipantId: home.id,
    awayParticipantId: away.id,
    homeTeamName: normalized.homeTeamName,
    awayTeamName: normalized.awayTeamName
  };
}

/**
 * Resolves (or creates) the Market + Outcome for one normalized quote.
 *
 * The line IS part of the market identity for spreads and totals (M03.01,
 * lib/markets/lines.ts): "home -3.5" and "home -4" are separate markets, so
 * only quotes on the same line are ever compared. Before 2026-12-05 every
 * line shared one market (lineKey "current"), which mixed lines in
 * consensus, best price, edge and EV. A spread's key is the home team's
 * line, so the away quote at +3.5 joins the home quote at -3.5. Moneyline
 * keeps the key "current", unchanged.
 *
 * lineKey is never null: Postgres treats every NULL as distinct in a unique
 * index, so the upsert below would insert a duplicate on every run.
 *
 * Returns ok:false - and writes nothing - for a quote whose line can't be
 * determined (for example a spread with no point). The caller records it
 * as a warning rather than guessing.
 */
export type ResolveMarketResult = { ok: true; marketId: string; outcomeId: string } | { ok: false; reason: string };

export async function resolveMarketAndOutcome(
  prisma: PrismaClient,
  resolved: ResolvedEvent,
  quote: NormalizedQuote
): Promise<ResolveMarketResult> {
  const identity = lineIdentityFor(quote.marketType, quote.side, quote.point);
  if (!identity.ok) return { ok: false, reason: identity.reason };

  const market = await prisma.market.upsert({
    where: {
      eventId_marketType_period_lineKey: {
        eventId: resolved.eventId,
        marketType: quote.marketType,
        period: "full_game",
        lineKey: identity.lineKey
      }
    },
    update: {},
    create: {
      eventId: resolved.eventId,
      marketType: quote.marketType,
      period: "full_game",
      lineKey: identity.lineKey,
      status: "open",
      rulesVersion: "v1"
    }
  });

  const participantId = quote.side === "home" ? resolved.homeParticipantId : quote.side === "away" ? resolved.awayParticipantId : null;
  const canonicalKey = quote.side;

  const outcome = await prisma.outcome.upsert({
    where: { marketId_canonicalKey: { marketId: market.id, canonicalKey } },
    update: {},
    create: {
      marketId: market.id,
      participantId,
      side: quote.side,
      label: outcomeLabel(quote.marketType, quote.side, identity.line, quote.side === "home" ? resolved.homeTeamName : resolved.awayTeamName),
      canonicalKey
    }
  });

  return { ok: true, marketId: market.id, outcomeId: outcome.id };
}
