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

  it("one user's ledger is never visible to another", async () => {
    const a = await db.ensureUserForEmail(`ledger-a-${run}@example.com`, "UTC");
    const b = await db.ensureUserForEmail(`ledger-b-${run}@example.com`, "UTC");
    await db.createBet(input(a));
    expect(await db.listLedgerEntries(b)).toEqual([]);
  });
});
