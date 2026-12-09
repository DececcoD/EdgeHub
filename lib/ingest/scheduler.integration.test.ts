/**
 * Scheduled ingestion against a REAL database, with the Odds API replaced by
 * a local stub server (ODDS_PROVIDER_BASE_URL), so no credits are spent.
 * Same safety rule as lib/db/user-activity.integration.test.ts: skipped
 * unless TEST_DATABASE_URL points at a migrated, seeded scratch database.
 */
import { createServer, type Server } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const TEST_URL = process.env.TEST_DATABASE_URL;
const dbName = TEST_URL ? new URL(TEST_URL).pathname.replace(/^\//, "") : "";
const enabled = Boolean(TEST_URL) && dbName !== "edgehub";
if (TEST_URL && !enabled) throw new Error('TEST_DATABASE_URL points at the live "edgehub" database - use a scratch copy.');

describe.skipIf(!enabled)("scheduled ingestion (integration, stubbed provider)", () => {
  let scheduler: typeof import("./scheduler");
  let db: typeof import("../db/user-activity");
  let prisma: typeof import("../db/prisma").prisma;
  let server: Server;
  const requests: string[] = [];
  let remaining = 2000; // cap (2000 - 25) / 30 = 65 a day: room for everything due (the budget itself is unit-tested)
  const env = { ...process.env };
  const run = randomUUID().slice(0, 8);
  const cfg = { monthlyCredits: 500, reserve: 25, resetDay: null };

  beforeAll(async () => {
    // the stub answers like the real API: an empty list, with the quota headers (no games = no charge for odds)
    server = createServer((req, res) => {
      requests.push(req.url!.split("?")[0]!);
      const cost = req.url!.includes("/scores/") ? 2 : 0;
      remaining -= cost;
      res.writeHead(200, { "content-type": "application/json", "x-requests-remaining": String(remaining), "x-requests-used": String(2000 - remaining), "x-requests-last": String(cost) });
      res.end("[]");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;
    process.env.DATABASE_URL = TEST_URL;
    process.env.ODDS_PROVIDER_BASE_URL = `http://127.0.0.1:${port}`;
    process.env.ODDS_PROVIDER_API_KEY = "stub-key";
    process.env.NOTES_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    scheduler = await import("./scheduler");
    db = await import("../db/user-activity");
    prisma = (await import("../db/prisma")).prisma;
  });

  afterAll(async () => {
    process.env = { ...env };
    await new Promise((r) => server?.close(r));
    await prisma?.$disconnect();
  });

  it("plans from the database, runs within budget, records kind, league and the provider's own cost, and doesn't repeat itself", async () => {
    const now = new Date();
    const provider = await prisma.provider.findUniqueOrThrow({ where: { key: "the-odds-api" } });
    // start from a clean slate, so a rerun on the same scratch database plans the same way (this file refuses the live database)
    await prisma.ingestionRun.deleteMany({ where: { providerId: provider.id, kind: { not: null } } });
    await prisma.providerHealth.upsert({ where: { providerId: provider.id }, update: { quotaRemaining: remaining, circuitBreakerOpen: false, consecutiveFailures: 0 }, create: { providerId: provider.id, quotaRemaining: remaining } });
    // a tracked NBA game that finished 3 hours ago, and nothing pulled recently except NBA odds
    const league = await prisma.league.findUniqueOrThrow({ where: { key: "nba" } });
    const event = await prisma.event.create({ data: { leagueId: league.id, canonicalStartAt: new Date(now.getTime() - 3 * 3600_000) } });
    const userId = await db.ensureUserForEmail(`sched-${run}@example.com`, "UTC");
    await db.createBet({ userId, eventId: event.id, eventLabel: "A @ B", leagueKey: "nba", marketType: "moneyline", selectionLabel: "B", sportsbookKey: "fanduel", placedAt: new Date(now.getTime() - 5 * 3600_000).toISOString(), oddsAmerican: 100, stakeAmount: 5 });
    await prisma.ingestionRun.create({ data: { providerId: provider.id, kind: "odds", league: "nba", status: "success", creditsUsed: 3, startedAt: new Date(now.getTime() - 3600_000) } });

    // dry run: plans, calls nothing, writes nothing
    const runsBefore = await prisma.ingestionRun.count();
    const dry = await scheduler.runTick(prisma, { now, dryRun: true, cfg });
    expect(dry.plan.actions.map((a) => `${a.priority}:${a.kind}:${a.league}`)).toEqual(["1:scores:nba", "3:odds:nfl", "3:odds:mlb", "3:odds:nhl"]);
    expect(requests).toEqual([]);
    expect(await prisma.ingestionRun.count()).toBe(runsBefore);

    // a real tick against the stub
    const tick = await scheduler.runTick(prisma, { now, cfg });
    expect(tick.ran.every((r) => r.ok)).toBe(true);
    expect(requests).toEqual(["/sports/basketball_nba/scores/", "/sports/americanfootball_nfl/odds/", "/sports/baseball_mlb/odds/", "/sports/icehockey_nhl/odds/"]);
    const recorded = await prisma.ingestionRun.findMany({ where: { providerId: provider.id, startedAt: { gte: new Date(now.getTime() - 60_000) }, kind: { not: null } }, orderBy: { startedAt: "asc" } });
    expect(recorded.map((r) => `${r.kind}:${r.league}:${r.creditsUsed}`)).toEqual(["scores:nba:2", "odds:nfl:0", "odds:mlb:0", "odds:nhl:0"]);
    expect((await prisma.providerHealth.findUniqueOrThrow({ where: { providerId: provider.id } })).quotaRemaining).toBe(1998);

    // the next tick has nothing due: results were just fetched, every league was just refreshed
    const next = await scheduler.runTick(prisma, { now: new Date(now.getTime() + 5 * 60_000), dryRun: true, cfg });
    expect(next.plan.actions).toEqual([]);
    const input = await scheduler.gatherPlanInput(prisma, new Date(now.getTime() + 5 * 60_000), cfg);
    expect(input.spentToday).toBeGreaterThanOrEqual(2); // spend is counted from the recorded runs (plus anything else today in this scratch DB)
    expect(input.lastOddsCost.mlb).toBe(0); // an empty league costs nothing next time either
  });

  it("budget settings come from the environment, with safe defaults", () => {
    expect(scheduler.budgetFromEnv({})).toEqual({ monthlyCredits: 500, reserve: 25, resetDay: null });
    expect(scheduler.budgetFromEnv({ ODDS_API_MONTHLY_CREDITS: "20000", ODDS_API_CREDIT_RESERVE: "100", ODDS_API_QUOTA_RESET_DAY: "15" })).toEqual({ monthlyCredits: 20000, reserve: 100, resetDay: 15 });
    expect(scheduler.budgetFromEnv({ ODDS_API_QUOTA_RESET_DAY: "40", ODDS_API_MONTHLY_CREDITS: "lots" })).toEqual({ monthlyCredits: 500, reserve: 25, resetDay: null });
  });
});
