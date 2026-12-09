/**
 * CLV capture in a REAL database. Same setup and safety rule as
 * lib/db/user-activity.integration.test.ts: skipped unless TEST_DATABASE_URL
 * points at a migrated, seeded scratch database; refuses the live "edgehub" one.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const TEST_URL = process.env.TEST_DATABASE_URL;
const dbName = TEST_URL ? new URL(TEST_URL).pathname.replace(/^\//, "") : "";
const enabled = Boolean(TEST_URL) && dbName !== "edgehub";
if (TEST_URL && !enabled) throw new Error('TEST_DATABASE_URL points at the live "edgehub" database - use a scratch copy.');

describe.skipIf(!enabled)("CLV capture (integration)", () => {
  let db: typeof import("./user-activity");
  let clv: typeof import("./clv");
  let prisma: typeof import("./prisma").prisma;
  const run = randomUUID().slice(0, 8);
  const env = { ...process.env };
  const START = new Date("2026-12-07T01:00:00.000Z");
  const NOW = new Date("2026-12-07T02:00:00.000Z");
  const before = (min: number) => new Date(START.getTime() - min * 60_000);
  let eventId = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL;
    process.env.NOTES_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    db = await import("./user-activity");
    clv = await import("./clv");
    prisma = (await import("./prisma")).prisma;

    // one game with a moneyline and a spread market, priced at FanDuel and DraftKings
    const league = await prisma.league.findUniqueOrThrow({ where: { key: "nba" } });
    const provider = await prisma.provider.findFirstOrThrow();
    const book = async (key: string) => (await prisma.sportsbook.findUniqueOrThrow({ where: { key } })).id;
    const [fanduel, draftkings] = [await book("fanduel"), await book("draftkings")];
    // with both teams, as ingestion always creates a game (lib/ingest/identity.ts); market views need them
    const [home, away] = await prisma.team.findMany({ where: { leagueId: league.id }, take: 2, orderBy: { name: "desc" } });
    const event = await prisma.event.create({
      data: { leagueId: league.id, canonicalStartAt: START, participants: { create: [{ teamId: home!.id, side: "home" }, { teamId: away!.id, side: "away" }] } }
    });
    eventId = event.id;
    const market = async (marketType: "moneyline" | "spread", lineKey: string, outcomes: [string, string][]) => {
      const m = await prisma.market.create({ data: { eventId, marketType, lineKey } });
      const rows = [];
      for (const [side, label] of outcomes) rows.push(await prisma.outcome.create({ data: { marketId: m.id, side, label, canonicalKey: `${side}-${run}` } }));
      return { market: m, outcomes: rows };
    };
    const ml = await market("moneyline", "current", [["home", "Boston Celtics"], ["away", "Denver Nuggets"]]);
    const sp = await market("spread", "home:+4.5", [["home", "Boston Celtics +4.5"], ["away", "Denver Nuggets -4.5"]]);
    let q = 0;
    const quote = (m: { market: { id: string }; outcomes: { id: string }[] }, i: number, sportsbookId: string, decimalOdds: number, at: Date, point: number | null = null) =>
      prisma.oddsSnapshot.create({
        data: { providerId: provider.id, sportsbookId, marketId: m.market.id, outcomeId: m.outcomes[i]!.id, decimalOdds, americanOdds: 100, point, observedAt: at, sourceQuoteId: `clv-${run}-${q++}` }
      });
    await quote(ml, 0, fanduel, 1.8, before(300));
    await quote(ml, 0, fanduel, 1.74, before(12)); // the FanDuel close for Boston
    await quote(ml, 0, fanduel, 1.4, new Date(START.getTime() + 20 * 60_000)); // live, ignored
    await quote(ml, 0, draftkings, 1.77, before(18 * 60)); // DraftKings stopped updating 18h out
    await quote(sp, 1, fanduel, 1.95, before(5), -4.5);
  });

  afterAll(async () => {
    process.env = { ...env };
    await prisma?.$disconnect();
  });

  const bet = (userId: string, over: Partial<Parameters<typeof db.createBet>[0]> = {}) =>
    db.createBet({ userId, eventId, eventLabel: "Denver Nuggets @ Boston Celtics", leagueKey: "nba", marketType: "moneyline", selectionLabel: "Boston Celtics", sportsbookKey: "fanduel", placedAt: before(600).toISOString(), oddsAmerican: -110, stakeAmount: 10, ...over });

  it("captures the bettor's book's last pre-start price, records why when it can't, never overwrites the user's own, and checks each bet once", async () => {
    const userId = await db.ensureUserForEmail(`clv-${run}@example.com`, "UTC");
    const captured = await bet(userId);
    const stale = await bet(userId, { sportsbookKey: "draftkings" });
    const spread = await bet(userId, { marketType: "spread", selectionLabel: "Denver Nuggets -4.5", side: "away", line: -4.5 });
    const unlinked = await bet(userId, { eventId: `csv-import-${run}` });
    const userPriced = await bet(userId);
    await db.settleTrackedBet(userId, userPriced.id, "won", { closingDecimalOdds: 1.6 });
    const early = await clv.captureClosingLines({ userId, now: new Date(START.getTime() + 5 * 60_000) });
    expect(early).toEqual({ checked: 1, captured: 0, unavailable: 1 }); // only the unlinked bet is decided before the 15-minute mark

    const result = await clv.captureClosingLines({ userId, now: NOW });
    expect(result).toEqual({ checked: 3, captured: 2, unavailable: 1 });
    const byId = new Map((await db.listBets(userId)).map((b) => [b.id, b]));
    expect(byId.get(captured.id)).toMatchObject({ closingDecimalOdds: 1.74, closingSource: "captured", closingObservedAt: before(12).toISOString(), closingUnavailableReason: null });
    expect(byId.get(spread.id)).toMatchObject({ closingDecimalOdds: 1.95, closingSource: "captured" });
    expect(byId.get(stale.id)).toMatchObject({ closingDecimalOdds: null, closingSource: null, closingUnavailableReason: "Our last DraftKings price was 18 hours before the start, too early to count as the closing line." });
    expect(byId.get(unlinked.id)!.closingUnavailableReason).toContain("Not linked to a game");
    expect(byId.get(userPriced.id)).toMatchObject({ closingDecimalOdds: 1.6, closingSource: "user" });
    const row = await prisma.betEntry.findUniqueOrThrow({ where: { id: captured.id } });
    expect(row.closingSnapshotId).toBeTruthy();

    // checked once: a second run does nothing
    expect(await clv.captureClosingLines({ userId, now: NOW })).toEqual({ checked: 0, captured: 0, unavailable: 0 });
    // a user entering a closing price afterwards replaces the captured one, and capture never takes it back
    await db.settleTrackedBet(userId, captured.id, "lost", { closingDecimalOdds: 1.7 });
    expect(await clv.captureClosingLines({ userId, now: NOW, recheck: true })).toEqual({ checked: 2, captured: 0, unavailable: 2 });
    expect((await db.listBets(userId)).find((b) => b.id === captured.id)).toMatchObject({ closingDecimalOdds: 1.7, closingSource: "user", closingObservedAt: null });
  });

  it("only touches the given user's bets", async () => {
    const a = await db.ensureUserForEmail(`clv-a-${run}@example.com`, "UTC");
    const b = await db.ensureUserForEmail(`clv-b-${run}@example.com`, "UTC");
    const theirs = await bet(b);
    await clv.captureClosingLines({ userId: a, now: NOW });
    expect((await prisma.betEntry.findUniqueOrThrow({ where: { id: theirs.id } })).closingCheckedAt).toBeNull();
  });
});
