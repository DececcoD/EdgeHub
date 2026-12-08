/**
 * The bet's side and line in a REAL database (spread/total auto-settlement).
 * Same setup and safety rule as lib/db/user-activity.integration.test.ts:
 * skipped unless TEST_DATABASE_URL points at a migrated, seeded scratch
 * database; refuses the live "edgehub" database.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const TEST_URL = process.env.TEST_DATABASE_URL;
const dbName = TEST_URL ? new URL(TEST_URL).pathname.replace(/^\//, "") : "";
const enabled = Boolean(TEST_URL) && dbName !== "edgehub";
if (TEST_URL && !enabled) throw new Error('TEST_DATABASE_URL points at the live "edgehub" database - use a scratch copy.');

describe.skipIf(!enabled)("Postgres bet side and line (integration)", () => {
  let db: typeof import("./user-activity");
  let mem: typeof import("../mock/user-data");
  let prisma: typeof import("./prisma").prisma;
  const run = randomUUID().slice(0, 8);
  const env = { ...process.env };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL;
    process.env.NOTES_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    db = await import("./user-activity");
    mem = await import("../mock/user-data");
    prisma = (await import("./prisma")).prisma;
  });

  afterAll(async () => {
    process.env = { ...env };
    await prisma?.$disconnect();
  });

  const base = { eventId: "e", eventLabel: "Ravens @ Cowboys", leagueKey: "nfl" as const, sportsbookKey: "fanduel" as const, placedAt: "2026-12-01T00:00:00.000Z", oddsAmerican: -110, stakeAmount: 10 };

  it("stores side and line exactly (negative, half and whole lines) and reads them back like the memory store", async () => {
    const userId = await db.ensureUserForEmail(`line-${run}@example.com`, "UTC");
    const cases = [
      { marketType: "spread" as const, selectionLabel: "Ravens -3.5", side: "away" as const, line: -3.5 },
      { marketType: "spread" as const, selectionLabel: "Cowboys +7", side: "home" as const, line: 7 },
      { marketType: "total" as const, selectionLabel: "Over 224.5", side: "over" as const, line: 224.5 },
      { marketType: "spread" as const, selectionLabel: "Ravens -3.25", side: "away" as const, line: -3.25 }
    ];
    for (const c of cases) {
      const stored = await db.createBet({ ...base, userId, ...c });
      const memBet = mem.createBet({ ...base, userId: `parity-${run}`, ...c });
      expect({ side: stored.side, line: stored.line }).toEqual({ side: c.side, line: c.line });
      expect({ side: memBet.side, line: memBet.line }).toEqual({ side: c.side, line: c.line });
    }
    const reread = await db.listBets(userId);
    expect(reread.map((b) => [b.side, b.line]).sort()).toEqual(cases.map((c) => [c.side, c.line]).sort());
  });

  it("a bet without a line reads back as null, not 0", async () => {
    const userId = await db.ensureUserForEmail(`noline-${run}@example.com`, "UTC");
    const bet = await db.createBet({ ...base, userId, marketType: "spread", selectionLabel: "Ravens +3.5" });
    expect((await db.listBets(userId)).find((b) => b.id === bet.id)).toMatchObject({ side: null, line: null });
    const row = await prisma.betEntry.findUniqueOrThrow({ where: { id: bet.id } });
    expect([row.selectionSide, row.line]).toEqual([null, null]);
  });
});
