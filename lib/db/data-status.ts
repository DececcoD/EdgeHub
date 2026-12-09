/**
 * The database side of lib/data-status/status.ts: the Odds API's circuit
 * breaker, and per league, how many scheduled games haven't started and when
 * their prices were last fetched. Three small queries; runs on every
 * signed-in page (the banner is in the app layout).
 */
import { prisma } from "./prisma";
import { describeDataStatus, type DataStatus, type DataStatusInput } from "../data-status/status";
import type { LeagueKey } from "../types";

const PROVIDER_KEY = "the-odds-api";

export async function gatherDataStatusInput(now: Date): Promise<DataStatusInput> {
  const [health, rows] = await Promise.all([
    prisma.providerHealth.findFirst({ where: { provider: { key: PROVIDER_KEY } } }),
    prisma.$queryRaw<{ key: string; name: string; games: bigint; last: Date | null }[]>`
      SELECT l.key, l.name, COUNT(DISTINCT e.id) AS games, MAX(s."fetchedAt") AS last
      FROM events e
      JOIN leagues l ON l.id = e."leagueId"
      LEFT JOIN markets m ON m."eventId" = e.id
      LEFT JOIN odds_snapshots s ON s."marketId" = m.id
      WHERE e.status = 'scheduled' AND e."canonicalStartAt" > ${now}
      GROUP BY l.key, l.name`
  ]);
  return {
    providerDown: health?.circuitBreakerOpen ?? false,
    lastSuccessAt: health?.lastSuccessAt ?? null,
    leagues: rows.map((r) => ({ leagueKey: r.key as LeagueKey, leagueName: r.name, upcomingGames: Number(r.games), lastFetchedAt: r.last }))
  };
}

export async function getDataStatus(now = new Date()): Promise<DataStatus> {
  return describeDataStatus(await gatherDataStatusInput(now), now);
}

/** True while the odds provider's circuit breaker is open: its quotes are then "unavailable", never current. */
export async function isOddsProviderDown(): Promise<boolean> {
  const health = await prisma.providerHealth.findFirst({ where: { provider: { key: PROVIDER_KEY } }, select: { circuitBreakerOpen: true } });
  return health?.circuitBreakerOpen ?? false;
}
