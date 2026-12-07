/**
 * Limits in a REAL database (responsible-gambling stage C, audit M15.02).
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

describe.skipIf(!enabled)("Postgres limits (integration)", () => {
  let service: typeof import("../rg/service");
  let activity: typeof import("../user-activity");
  let prisma: typeof import("./prisma").prisma;
  const run = randomUUID().slice(0, 8);
  const env = { ...process.env };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL;
    process.env.USE_MOCK_DATA = "false";
    process.env.NOTES_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    service = await import("../rg/service");
    activity = await import("../user-activity");
    prisma = (await import("./prisma")).prisma;
  });

  afterAll(async () => {
    process.env = { ...env };
    await prisma?.$disconnect();
  });

  const newUser = async (name: string) => (await import("./user-activity")).ensureUserForEmail(`${name}-${run}@example.com`, "UTC");
  const bet = (userId: string, stakeAmount: number) =>
    activity.createBet({ userId, eventId: "e", eventLabel: "A @ B", leagueKey: "nba", marketType: "moneyline", selectionLabel: "B", sportsbookKey: "fanduel", placedAt: new Date().toISOString(), oddsAmerican: 100, stakeAmount });

  it("stores limits with cents intact, one row per kind and period, survives a fresh read", async () => {
    const id = await newUser("store");
    await service.setLimit(id, "stake", "week", 123.45);
    await service.setLimit(id, "stake", "week", 100.1); // lower: replaces at once, same row
    const rows = await prisma.rgLimit.findMany({ where: { userId: id } });
    expect(rows).toHaveLength(1);
    expect(Number(rows[0]!.amount)).toBe(100.1);
    expect((await service.getLimitSettings(id)).find((s) => s.kind === "stake" && s.period === "week")!.amount).toBe(100.1);
  });

  it("a pending raise is stored with its effective time and takes over once due", async () => {
    const id = await newUser("pending");
    await service.setLimit(id, "loss", "month", 50);
    const change = await service.setLimit(id, "loss", "month", 500);
    expect(change.applied).toBe("after_delay");
    const row = await prisma.rgLimit.findUniqueOrThrow({ where: { userId_kind_period: { userId: id, kind: "loss", period: "month" } } });
    expect(Number(row.amount)).toBe(50);
    expect(Number(row.pendingAmount)).toBe(500);
    const later = new Date(row.pendingEffectiveAt!.getTime() + 1000);
    expect((await service.getLimitSettings(id, later)).find((s) => s.kind === "loss" && s.period === "month")!.amount).toBe(500);
  });

  it("records an event when tracked activity reaches a limit; other users unaffected", async () => {
    const id = await newUser("events");
    const other = await newUser("bystander");
    await service.setLimit(id, "stake", "week", 40);
    await bet(other, 1000);
    const b = await bet(id, 45);
    expect(await service.checkLimitsAfter(id, "bet_logged", b.id)).toHaveLength(1);
    expect(await service.checkLimitsAfter(other, "bet_logged", null)).toEqual([]);
    const events = await prisma.rgLimitEvent.findMany({ where: { userId: id } });
    expect(events.map((e) => [e.kind, e.period, Number(e.limitAmount), Number(e.observedAmount), e.trigger, e.refId])).toEqual([["stake", "week", 40, 45, "bet_logged", b.id]]);
    expect(await prisma.rgLimitEvent.count({ where: { userId: other } })).toBe(0);
  });
});
