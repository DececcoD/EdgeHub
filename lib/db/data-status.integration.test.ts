/**
 * The data-status banner's query, and the odds provider's circuit breaker in
 * market views, against a REAL database (audit M09.03). Same safety rule as
 * lib/db/user-activity.integration.test.ts: skipped unless TEST_DATABASE_URL
 * points at a migrated, seeded scratch database; refuses the live one.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const TEST_URL = process.env.TEST_DATABASE_URL;
const dbName = TEST_URL ? new URL(TEST_URL).pathname.replace(/^\//, "") : "";
const enabled = Boolean(TEST_URL) && dbName !== "edgehub";
if (TEST_URL && !enabled) throw new Error('TEST_DATABASE_URL points at the live "edgehub" database - use a scratch copy.');

describe.skipIf(!enabled)("data status (integration)", () => {
  let status: typeof import("./data-status");
  let queries: typeof import("./queries");
  let prisma: typeof import("./prisma").prisma;
  const env = { ...process.env };
  const run = randomUUID().slice(0, 8);
  // far enough ahead that no other test's games count as upcoming
  const NOW = new Date("2031-01-01T00:00:00.000Z");
  const at = (h: number) => new Date(NOW.getTime() + h * 3600_000);
  let marketId = "";
  let providerId = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL;
    status = await import("./data-status");
    queries = await import("./queries");
    prisma = (await import("./prisma")).prisma;
    const provider = await prisma.provider.findUniqueOrThrow({ where: { key: "the-odds-api" } });
    providerId = provider.id;
    // a clean slate for a rerun on the same scratch database: remove earlier runs' far-future games (this file refuses the live database)
    const ours = { canonicalStartAt: { gte: NOW } };
    await prisma.currentOdds.deleteMany({ where: { outcome: { market: { event: ours } } } });
    await prisma.oddsSnapshot.deleteMany({ where: { outcome: { market: { event: ours } } } });
    await prisma.outcome.deleteMany({ where: { market: { event: ours } } });
    await prisma.market.deleteMany({ where: { event: ours } });
    await prisma.eventParticipant.deleteMany({ where: { event: ours } });
    await prisma.event.deleteMany({ where: ours });
    const fanduel = await prisma.sportsbook.findUniqueOrThrow({ where: { key: "fanduel" } });
    const game = async (league: string, startH: number, status: "scheduled" | "postponed" = "scheduled") => {
      const l = await prisma.league.findUniqueOrThrow({ where: { key: league } });
      const [home, away] = await prisma.team.findMany({ where: { leagueId: l.id }, take: 2, orderBy: { name: "asc" } });
      return prisma.event.create({ data: { leagueId: l.id, canonicalStartAt: at(startH), status, participants: { create: [{ teamId: home!.id, side: "home" }, { teamId: away!.id, side: "away" }] } }, include: { participants: { include: { team: true } } } });
    };
    // NFL: two upcoming games, prices fetched 3 hours and 30 minutes ago (the newer one counts)
    const nfl1 = await game("nfl", 24);
    const nfl2 = await game("nfl", 48);
    // NHL: one upcoming game with no prices yet, plus a postponed game that mustn't count
    await game("nhl", 24);
    await game("nhl", 30, "postponed");
    let q = 0;
    const priced = async (event: Awaited<ReturnType<typeof game>>, fetchedAt: Date) => {
      const m = await prisma.market.create({
        data: { eventId: event.id, marketType: "moneyline", lineKey: "current", outcomes: { create: event.participants.map((p) => ({ side: p.side, label: p.team.name, canonicalKey: `${p.side}-${run}` })) } },
        include: { outcomes: true }
      });
      for (const o of m.outcomes) {
        const snap = await prisma.oddsSnapshot.create({ data: { providerId, sportsbookId: fanduel.id, marketId: m.id, outcomeId: o.id, decimalOdds: 1.91, americanOdds: -110, observedAt: fetchedAt, fetchedAt, sourceQuoteId: `ds-${run}-${q++}` } });
        await prisma.currentOdds.create({ data: { outcomeId: o.id, sportsbookId: fanduel.id, snapshotId: snap.id, freshnessState: "current" } });
      }
      return m.id;
    };
    await priced(nfl1, at(-3));
    marketId = await priced(nfl2, at(-0.5));
  });

  afterAll(async () => {
    await prisma?.providerHealth.update({ where: { providerId }, data: { circuitBreakerOpen: false } }).catch(() => undefined);
    process.env = { ...env };
    await prisma?.$disconnect();
  });

  it("reports, per league with scheduled upcoming games, how many there are and when their prices were last fetched", async () => {
    await prisma.providerHealth.upsert({ where: { providerId }, update: { circuitBreakerOpen: false }, create: { providerId } });
    const input = await status.gatherDataStatusInput(NOW);
    const byLeague = new Map(input.leagues.map((l) => [l.leagueKey, l]));
    expect(byLeague.get("nfl")).toMatchObject({ upcomingGames: 2, lastFetchedAt: at(-0.5) });
    expect(byLeague.get("nhl")).toMatchObject({ upcomingGames: 1, lastFetchedAt: null });
    expect(byLeague.has("mlb")).toBe(false);
    expect(input.providerDown).toBe(false);

    const s = await status.getDataStatus(NOW);
    expect(s).toMatchObject({ level: "stale", leagues: [{ label: "NFL", age: "30 min ago" }, { label: "NHL", age: "no prices yet" }] });
  });

  it("an open circuit breaker shows as an outage, and every quote in the market views becomes unavailable rather than current", async () => {
    const quoteStates = async () => {
      const view = await queries.getMarketById(marketId);
      return view!.outcomes.flatMap((o) => o.quotes.map((q) => q.freshness));
    };
    // with the breaker closed the quotes keep their age-based state (market views time it by the real clock, so these dated prices read as current)
    expect(await quoteStates()).not.toContain("unavailable");

    await prisma.providerHealth.update({ where: { providerId }, data: { circuitBreakerOpen: true } });
    expect((await status.getDataStatus(NOW)).level).toBe("down");
    expect(new Set(await quoteStates())).toEqual(new Set(["unavailable"]));

    await prisma.providerHealth.update({ where: { providerId }, data: { circuitBreakerOpen: false } });
    expect(await quoteStates()).not.toContain("unavailable");
  });
});
