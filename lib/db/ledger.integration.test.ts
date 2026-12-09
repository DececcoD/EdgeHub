/**
 * The bet ledger in a REAL database (backlog #11). Same setup and safety rule
 * as lib/db/user-activity.integration.test.ts: skipped unless
 * TEST_DATABASE_URL points at a migrated, seeded scratch database; refuses
 * the live "edgehub" database.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const TEST_URL = process.env.TEST_DATABASE_URL;
const dbName = TEST_URL ? new URL(TEST_URL).pathname.replace(/^\//, "") : "";
const enabled = Boolean(TEST_URL) && dbName !== "edgehub";
if (TEST_URL && !enabled) throw new Error('TEST_DATABASE_URL points at the live "edgehub" database - use a scratch copy.');

describe.skipIf(!enabled)("Postgres bet ledger (integration)", () => {
  let db: typeof import("./user-activity");
  let mem: typeof import("../mock/user-data");
  let ledger: typeof import("./ledger");
  let prisma: typeof import("./prisma").prisma;
  const run = randomUUID().slice(0, 8);
  const env = { ...process.env };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL;
    process.env.NOTES_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    db = await import("./user-activity");
    mem = await import("../mock/user-data");
    ledger = await import("./ledger");
    prisma = (await import("./prisma")).prisma;
  });

  afterAll(async () => {
    process.env = { ...env };
    await prisma?.$disconnect();
  });

  const input = (userId: string) => ({ userId, eventId: "e", eventLabel: "A @ B", leagueKey: "nba" as const, marketType: "moneyline" as const, selectionLabel: "A", sportsbookKey: "fanduel" as const, placedAt: "2026-12-01T00:00:00.000Z", oddsAmerican: -110, stakeAmount: 33.33 });

  it("writes the same entries as the memory store through log, win, correction, re-open and cash-out, and reconciles at every step", async () => {
    const userId = await db.ensureUserForEmail(`ledger-${run}@example.com`, "UTC");
    const memUser = `ledger-parity-${run}`;
    const bet = await db.createBet(input(userId));
    const memBet = mem.createBet(input(memUser));
    const steps: [Parameters<typeof db.settleTrackedBet>[2], { cashOutAmount?: number; cashOutStakePortion?: number }][] = [
      ["won", {}],
      ["lost", {}],
      ["open", {}],
      ["partial_cash_out", { cashOutAmount: 20, cashOutStakePortion: 15 }],
      ["full_cash_out", { cashOutAmount: 41.5 }]
    ];
    for (const [status, opts] of steps) {
      await db.settleTrackedBet(userId, bet.id, status, opts);
      mem.settleTrackedBet(memUser, memBet.id, status, opts);
      expect(await ledger.findLedgerMismatches(userId), status).toEqual([]);
    }
    const strip = (e: { type: string; amount: number }) => [e.type, e.amount];
    const stored = await db.listLedgerEntries(userId);
    expect(stored.map(strip)).toEqual(mem.listLedgerEntries(memUser).map(strip));
    expect(stored.map(strip)).toEqual([
      ["stake", -33.33],
      ["settlement", 63.63],
      ["correction", -63.63],
      ["settlement", 0],
      ["cash_out", 20],
      ["correction", -20],
      ["cash_out", 41.5]
    ]);
  });

  it("backfill writes entries only for bets that have none, is safe to run twice, and the result reconciles", async () => {
    const userId = await db.ensureUserForEmail(`backfill-${run}@example.com`, "UTC");
    const open = await db.createBet(input(userId));
    const won = await db.createBet(input(userId));
    await db.settleTrackedBet(userId, won.id, "won");
    // simulate bets logged before the ledger existed
    await prisma.ledgerEntry.deleteMany({ where: { betEntryId: { in: [open.id, won.id] } } });
    expect((await ledger.findLedgerMismatches(userId)).map((m) => m.betId).sort()).toEqual([open.id, won.id].sort());

    const dry = await ledger.backfillLedger({ apply: false });
    expect(dry.betsWithoutLedger).toBeGreaterThanOrEqual(2);
    expect(await prisma.ledgerEntry.count({ where: { userId } })).toBe(0); // the dry run wrote nothing

    await ledger.backfillLedger({ apply: true });
    expect(await ledger.findLedgerMismatches(userId)).toEqual([]);
    const count = await prisma.ledgerEntry.count({ where: { userId } });
    expect(count).toBe(3); // open: stake; won: stake + settlement
    expect((await ledger.backfillLedger({ apply: true })).entriesWritten).toBe(0);
    expect(await prisma.ledgerEntry.count({ where: { userId } })).toBe(count);
  });

  it("cash movements (M12.04): stored without a bet, reversed once (even when two reversals race), never in bet reconciliation, exported and deleted", async () => {
    const { cashMovementEntry, cashSummary } = await import("../ledger/entries");
    const account = await import("./account");
    const userId = await db.ensureUserForEmail(`cash-${run}@example.com`, "UTC");
    const other = await db.ensureUserForEmail(`cash-other-${run}@example.com`, "UTC");
    await db.createBet(input(userId));
    const draft = (t: "deposit" | "withdrawal" | "fee", n: number) => {
      const c = cashMovementEntry(t, n, "2026-12-07T12:00:00.000Z");
      if (!c.ok) throw new Error(c.reason);
      return c.draft;
    };
    const dep = await db.addCashMovement(userId, draft("deposit", 500), "draftkings");
    expect(dep).toMatchObject({ type: "deposit", amount: 500, betEntryId: null, sportsbookKey: "draftkings", reversesId: null });
    await db.addCashMovement(userId, draft("withdrawal", 120.25), null);
    const fee = await db.addCashMovement(userId, draft("fee", 3), "fanduel");

    const [r1, r2] = await Promise.all([db.reverseCashMovement(userId, fee.id), db.reverseCashMovement(userId, fee.id)]);
    expect([r1.ok, r2.ok].filter(Boolean)).toHaveLength(1); // the unique reversesId holds under a race
    expect(await prisma.ledgerEntry.count({ where: { reversesId: fee.id } })).toBe(1);
    expect(await db.reverseCashMovement(other, dep.id)).toEqual({ ok: false, reason: "No such entry." });

    const entries = await db.listLedgerEntries(userId);
    expect(cashSummary(entries)).toEqual({ deposited: 500, withdrawn: 120.25, fees: 0, netDeposited: 379.75 });
    expect(await ledger.findLedgerMismatches(userId)).toEqual([]);
    expect((await ledger.backfillLedger({ apply: false })).betsWithoutLedger).toBe(0); // cash rows don't confuse the backfill
    expect(await db.listLedgerEntries(other)).toEqual([]);

    const exported = await account.exportUserData(userId);
    expect(exported.ledgerEntries.map((e) => e.type)).toEqual(["stake", "deposit", "withdrawal", "fee", "fee"]); // written order; the last fee is the reversal
    const deleted = await account.deleteUserData(userId); // the reversal points at a row deleted in the same statement
    expect(deleted.LedgerEntry).toBe(5);
    expect(await prisma.ledgerEntry.count({ where: { userId } })).toBe(0);
  });

  it("prediction positions: same entries as the memory store, reconcile at every step, backfill, and a row can't belong to a bet and a position", async () => {
    const userId = await db.ensureUserForEmail(`pos-${run}@example.com`, "UTC");
    const memUser = `pos-parity-${run}`;
    const posInput = (u: string) => ({ userId: u, provider: "kalshi" as const, providerMarketId: "KX-TEST", marketTitle: "Will it?", outcomeLabel: "Yes", entryPrice: 0.3, stakeAmount: 10, placedAt: "2026-12-01T00:00:00.000Z" });
    const pos = await db.createPredictionPosition(posInput(userId));
    const memPos = mem.createPredictionPosition(posInput(memUser));
    for (const status of ["won", "lost", "open", "void"] as const) {
      await db.settleTrackedPredictionPosition(userId, pos.id, status);
      mem.settleTrackedPredictionPosition(memUser, memPos.id, status);
      expect(await ledger.findPositionLedgerMismatches(userId), status).toEqual([]);
    }
    const strip = (e: { type: string; amount: number }) => [e.type, e.amount];
    const stored = await db.listLedgerEntries(userId);
    expect(stored.map(strip)).toEqual(mem.listLedgerEntries(memUser).map(strip));
    expect(stored.map(strip)).toEqual([
      ["stake", -10],
      ["settlement", 33.33],
      ["correction", -33.33],
      ["settlement", 0],
      ["settlement", 10]
    ]);
    expect(stored.every((e) => e.predictionPositionId === pos.id && e.betEntryId === null)).toBe(true);
    expect(await ledger.findLedgerMismatches(userId)).toEqual([]); // bet reconciliation ignores position rows

    // backfill: a position logged before the ledger covered positions
    const older = await db.createPredictionPosition(posInput(userId));
    await db.settleTrackedPredictionPosition(userId, older.id, "won");
    await prisma.ledgerEntry.deleteMany({ where: { predictionPositionId: older.id } });
    expect((await ledger.findPositionLedgerMismatches(userId)).map((m) => m.positionId)).toEqual([older.id]);
    expect((await ledger.backfillLedger({ apply: false })).positionsWithoutLedger).toBeGreaterThanOrEqual(1);
    await ledger.backfillLedger({ apply: true });
    expect(await ledger.findPositionLedgerMismatches(userId)).toEqual([]);
    expect(await prisma.ledgerEntry.count({ where: { predictionPositionId: older.id } })).toBe(2);
    expect((await ledger.backfillLedger({ apply: true })).entriesWritten).toBe(0);

    // the database refuses a row owned by both a bet and a position
    const bet = await db.createBet(input(userId));
    await expect(
      prisma.ledgerEntry.create({ data: { userId, betEntryId: bet.id, predictionPositionId: pos.id, type: "stake", amount: -1, effectiveAt: new Date() } })
    ).rejects.toThrow(/ledger_entries_one_owner/);
    // and a position with ledger rows can't be deleted out from under them
    await expect(prisma.predictionPosition.delete({ where: { id: pos.id } })).rejects.toThrow();
  });

  it("two processes settling the same open bet at once settle it once, and the ledger stays right", async () => {
    const userId = await db.ensureUserForEmail(`race-${run}@example.com`, "UTC");
    for (let i = 0; i < 5; i++) {
      const bet = await db.createBet(input(userId));
      // the scheduler and a Tracker visit, both automatic, both seeing it open
      const both = await Promise.all([
        db.settleTrackedBet(userId, bet.id, "won", { settledBy: "system", onlyIfStatus: "open" }),
        db.settleTrackedBet(userId, bet.id, "won", { settledBy: "system", onlyIfStatus: "open" })
      ]);
      expect(both.filter(Boolean)).toHaveLength(1);
      expect(await prisma.betSettlement.count({ where: { betEntryId: bet.id } })).toBe(1);
      // without the condition (two manual saves at once) both apply, one after the other: still one credit
      await Promise.all([db.settleTrackedBet(userId, bet.id, "lost"), db.settleTrackedBet(userId, bet.id, "lost")]);
    }
    expect(await ledger.findLedgerMismatches(userId)).toEqual([]);
  });

  it("one user's ledger is never visible to another", async () => {
    const a = await db.ensureUserForEmail(`ledger-a-${run}@example.com`, "UTC");
    const b = await db.ensureUserForEmail(`ledger-b-${run}@example.com`, "UTC");
    await db.createBet(input(a));
    expect(await db.listLedgerEntries(b)).toEqual([]);
  });
});
