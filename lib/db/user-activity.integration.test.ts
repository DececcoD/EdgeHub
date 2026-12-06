/**
 * Postgres user-activity store against a REAL database (sprint stage 6).
 * Skipped unless TEST_DATABASE_URL points at a scratch database with the
 * migrations applied and the catalog seeded (`prisma migrate deploy` then
 * `npm run db:seed`, both with DATABASE_URL set to the scratch database;
 * CI does this in its integration job), e.g.
 *
 *   TEST_DATABASE_URL=postgresql://edgehub:edgehub@localhost:5432/edgehub_activitycheck npx vitest run lib/db/user-activity.integration.test.ts
 *
 * Refuses to run against the live "edgehub" database: it writes rows.
 * Also checks parity: the same operations through the in-memory store and
 * the Postgres store give the same results (mock vs real consistency).
 */
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const TEST_URL = process.env.TEST_DATABASE_URL;
const dbName = TEST_URL ? new URL(TEST_URL).pathname.replace(/^\//, "") : "";
const enabled = Boolean(TEST_URL) && dbName !== "edgehub";
if (TEST_URL && !enabled) throw new Error('TEST_DATABASE_URL points at the live "edgehub" database - use a scratch copy.');

describe.skipIf(!enabled)("Postgres user activity (integration)", () => {
  let db: typeof import("./user-activity");
  let mem: typeof import("../mock/user-data");
  let prisma: typeof import("./prisma").prisma;
  const run = randomUUID().slice(0, 8);
  let alice: string;
  let bob: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL;
    process.env.NOTES_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    db = await import("./user-activity");
    mem = await import("../mock/user-data");
    prisma = (await import("./prisma")).prisma;
    alice = await db.ensureUserForEmail(`alice-${run}@example.com`, "America/New_York");
    bob = await db.ensureUserForEmail(`bob-${run}@example.com`, "UTC");
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  const betInput = (userId: string, over: Partial<import("../mock/user-data").CreateBetInput> = {}) => ({
    userId,
    eventId: "evt_1",
    eventLabel: "Knicks @ Celtics",
    leagueKey: "nba" as const,
    marketType: "spread" as const,
    selectionLabel: "Celtics -3.5",
    sportsbookKey: "fanduel" as const,
    placedAt: "2026-12-01T00:00:00.000Z",
    oddsAmerican: -108,
    stakeAmount: 40,
    ...over
  });

  it("users: one row per email, case-insensitive, idempotent; timezone mirrored", async () => {
    expect(await db.ensureUserForEmail(`ALICE-${run}@Example.com`, "America/New_York")).toBe(alice);
    expect(await db.getUserContact(alice)).toEqual({ email: `alice-${run}@example.com`, timezone: "America/New_York" });
    expect(await db.getUserContact(randomUUID())).toBeNull();
  });

  it("bets: saved, read back newest first, survive a fresh connection, and match the in-memory store", async () => {
    const first = await db.createBet(betInput(alice, { notes: "sized down after injury news" }));
    const second = await db.createBet(betInput(alice, { selectionLabel: "Over 220.5", marketType: "total", oddsAmerican: 145, notes: undefined }));
    const memBet = mem.createBet(betInput("parity-user", { notes: "sized down after injury news" }));

    const strip = ({ id, userId, createdAt, updatedAt, ...rest }: import("../types").TrackedBet) => rest;
    expect(strip(first)).toEqual(strip(memBet));

    // "restart": a brand-new client sees the same rows
    const { PrismaClient } = await import("@prisma/client");
    const fresh = new PrismaClient({ datasources: { db: { url: TEST_URL } } });
    try {
      const rows = await fresh.betEntry.findMany({ where: { userId: alice }, orderBy: { createdAt: "asc" } });
      expect(rows.map((r) => r.id)).toEqual([first.id, second.id]);
      // the note is encrypted at rest
      expect(rows[0]!.notesEncrypted).toMatch(/^v1:/);
      expect(rows[0]!.notesEncrypted).not.toContain("injury");
      expect(rows[1]!.notesEncrypted).toBeNull();
    } finally {
      await fresh.$disconnect();
    }

    const listed = await db.listBets(alice);
    expect(listed.map((b) => b.id)).toEqual([second.id, first.id]);
    expect(listed[1]!.notes).toBe("sized down after injury news");
    expect(await db.countBets(alice)).toBe(2);
    expect(await db.countBets(bob)).toBe(0);
  });

  it("bets: settlement keeps an audit trail, records auto-settle notes, and matches the in-memory store", async () => {
    const bet = await db.createBet(betInput(alice));
    const memBet = mem.createBet(betInput("parity-user"));
    const note = { field: "settlement_source", from: "manual", to: "auto-confirmed (confidence 0.95): final 110-101" };

    const won = (await db.settleTrackedBet(alice, bet.id, "won", { closingDecimalOdds: 1.87, historyNote: note, settledBy: "system" }))!;
    const memWon = mem.settleTrackedBet("parity-user", memBet.id, "won", { closingDecimalOdds: 1.87, historyNote: note })!;
    expect(won.status).toBe("won");
    expect(won.netProfit).toBeCloseTo(memWon.netProfit, 2);
    expect(won.returnedAmount).toBeCloseTo(memWon.returnedAmount, 2);
    expect(won.closingDecimalOdds).toBe(1.87);
    expect(won.history.map(({ changedAt, ...h }) => h)).toEqual(memWon.history.map(({ changedAt, ...h }) => h));

    // a correction is a new settlement row; the earlier one is kept
    const corrected = (await db.settleTrackedBet(alice, bet.id, "push"))!;
    expect(corrected.netProfit).toBe(0);
    expect(corrected.history.filter((h) => h.field === "status").map((h) => `${h.from}->${h.to}`)).toEqual(["open->won", "won->push"]);
    const settlements = await prisma.betSettlement.findMany({ where: { betEntryId: bet.id }, orderBy: { settledAt: "asc" } });
    expect(settlements.map((s) => [s.status, s.settledBy])).toEqual([["won", "system"], ["push", "user_confirmed"]]);

    // cash out
    const cash = await db.createBet(betInput(alice, { stakeAmount: 50 }));
    const cashed = (await db.settleTrackedBet(alice, cash.id, "full_cash_out", { cashOutAmount: 62.5 }))!;
    expect(cashed.returnedAmount).toBe(62.5);
    expect(cashed.netProfit).toBe(12.5);
  });

  it("bets: one user can't read or settle another user's bet", async () => {
    const bet = await db.createBet(betInput(alice));
    expect(await db.settleTrackedBet(bob, bet.id, "won")).toBeNull();
    expect((await db.listBets(bob)).map((b) => b.id)).not.toContain(bet.id);
    expect((await db.listBets(alice)).find((b) => b.id === bet.id)!.status).toBe("open");
  });

  it("prediction positions: saved, settled with history, matching the in-memory store", async () => {
    const input = { provider: "kalshi" as const, providerMarketId: "KX-1", marketTitle: "Will X happen?", outcomeLabel: "Yes", entryPrice: 0.537, stakeAmount: 25, placedAt: "2026-12-01T00:00:00.000Z" };
    const pos = await db.createPredictionPosition({ ...input, userId: alice });
    const memPos = mem.createPredictionPosition({ ...input, userId: "parity-user" });
    const won = (await db.settleTrackedPredictionPosition(alice, pos.id, "won", { closingPrice: 1 }))!;
    const memWon = mem.settleTrackedPredictionPosition("parity-user", memPos.id, "won", { closingPrice: 1 })!;
    expect(won.entryPrice).toBe(0.537);
    expect(won.netProfit).toBeCloseTo(memWon.netProfit, 2);
    expect(won.closingPrice).toBe(1);
    expect(won.history.map(({ changedAt, ...h }) => h)).toEqual([{ field: "status", from: "open", to: "won" }]);
    expect(await db.settleTrackedPredictionPosition(bob, pos.id, "lost")).toBeNull();
    expect((await db.listPredictionPositions(alice)).map((p) => p.id)).toContain(pos.id);
  });

  it("alerts: lifecycle, fired history that is idempotent and outlives a deleted alert", async () => {
    const alert = await db.createAlert({
      userId: alice,
      subjectLabel: "Knicks @ Celtics - Celtics -3.5",
      subjectType: "outcome",
      subjectId: "outcome_1",
      conditionType: "edge_threshold",
      threshold: 1.5,
      channel: "email",
      quietHoursStart: "23:00",
      quietHoursEnd: "07:00",
      cooldownSeconds: 1800
    });
    expect(alert).toMatchObject({ status: "active", threshold: 1.5, lastTriggeredAt: null, subjectLabel: "Knicks @ Celtics - Celtics -3.5" });
    expect((await db.listAllActiveAlerts()).map((a) => a.id)).toContain(alert.id);

    const at = new Date().toISOString();
    await db.markAlertTriggered(alice, alert.id, at);
    const fired = { alertId: alert.id, subjectLabel: alert.subjectLabel, conditionType: alert.conditionType, message: "Edge reached 2.1pp.", triggeredAt: at };
    const e1 = await db.recordAlertEvent(alice, fired);
    const e2 = await db.recordAlertEvent(alice, fired); // same alert, same instant
    expect(e2.id).toBe(e1.id);
    expect((await db.listAlerts(alice)).find((a) => a.id === alert.id)!.lastTriggeredAt).toBe(at);

    expect(await db.setAlertStatus(bob, alert.id, "paused")).toBeNull(); // not Bob's
    expect((await db.setAlertStatus(alice, alert.id, "paused"))!.status).toBe("paused");
    expect((await db.listAllActiveAlerts()).map((a) => a.id)).not.toContain(alert.id);

    expect(await db.deleteAlert(bob, alert.id)).toBe(false);
    expect(await db.deleteAlert(alice, alert.id)).toBe(true);
    expect((await db.listAlerts(alice)).map((a) => a.id)).not.toContain(alert.id);
    const history = await db.listAlertEvents(alice);
    expect(history.find((h) => h.id === e1.id)).toMatchObject({ alertId: "", message: "Edge reached 2.1pp.", subjectLabel: alert.subjectLabel });
  });

  it("watchlist: no duplicates, newest first, per user", async () => {
    await db.addToWatchlist(alice, "o1");
    await db.addToWatchlist(alice, "o2");
    await db.addToWatchlist(alice, "o1");
    expect(await db.listWatchlist(alice)).toEqual(["o2", "o1"]);
    expect(await db.listWatchlist(bob)).toEqual([]);
    await db.removeFromWatchlist(alice, "o1");
    expect(await db.listWatchlist(alice)).toEqual(["o2"]);
  });

  it("AI usage: concurrent increments are all counted", async () => {
    expect(await db.getAiUsageToday(bob)).toBe(0);
    await Promise.all(Array.from({ length: 10 }, () => db.incrementAiUsage(bob)));
    expect(await db.getAiUsageToday(bob)).toBe(10);
    expect(await db.getAiUsageToday(alice)).toBe(0);
  });
});
