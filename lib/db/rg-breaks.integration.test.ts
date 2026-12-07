/**
 * Breaks in a REAL database (responsible-gambling stage D, audit M15.04).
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

describe.skipIf(!enabled)("Postgres breaks (integration)", () => {
  let breaks: typeof import("../rg/break-service");
  let account: typeof import("../account/account");
  let userStore: typeof import("../auth/user-store");
  let activity: typeof import("../user-activity");
  let prisma: typeof import("./prisma").prisma;
  const run = randomUUID().slice(0, 8);
  const env = { ...process.env };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL;
    process.env.USE_MOCK_DATA = "false";
    delete process.env.AUTH_PROVIDER;
    process.env.NOTES_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    process.env.EXCLUSION_HASH_KEY = randomBytes(32).toString("base64");
    breaks = await import("../rg/break-service");
    account = await import("../account/account");
    userStore = await import("../auth/user-store");
    activity = await import("../user-activity");
    prisma = (await import("./prisma")).prisma;
  });

  afterAll(async () => {
    process.env = { ...env };
    await prisma?.$disconnect();
  });

  const session = (email: string) => {
    const u = userStore.getUserByEmail(email) ?? userStore.createUser(email);
    return { userId: u.userId, email: u.email, plan: u.plan, role: u.role, preferences: u.preferences };
  };

  it("stores a break, enforces never-shorter, and reads it back", async () => {
    const s = session(`cool-${run}@example.com`);
    expect(await breaks.startBreak(s, "cool_off", "7d")).toMatchObject({ ok: true, state: { status: "cool_off" } });
    expect(await breaks.startBreak(s, "cool_off", "24h")).toMatchObject({ ok: false });
    const rows = await prisma.rgBreak.findMany({ where: { userId: await activity.activityUserId(s) } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.endsAt!.getTime() - rows[0]!.startsAt.getTime()).toBe(7 * 864e5);
  });

  it("deleting a self-excluded account keeps only a keyed email hash, which excludes a new account with that email", async () => {
    const email = `excluded-${run}@example.com`;
    const s = session(email);
    await breaks.startBreak(s, "self_exclusion", "permanent");
    const res = await account.deleteAccount(s, email);
    expect(res).toMatchObject({ ok: true, deleted: { RgBreak: 1, User: 1 } });
    expect(await prisma.user.count({ where: { email } })).toBe(0);
    const kept = await prisma.rgExcludedEmail.findMany({ where: { emailHash: breaks.emailHash(email)! } });
    expect(kept).toEqual([expect.objectContaining({ endsAt: null })]);
    expect(JSON.stringify(await prisma.rgExcludedEmail.findMany())).not.toContain("example.com");

    const fresh = session(email);
    expect(await breaks.getBreakState(fresh)).toEqual({ status: "self_exclusion", endsAt: null });
  });

  it("without EXCLUSION_HASH_KEY, a self-excluded account is not deleted at all", async () => {
    const email = `nokey-${run}@example.com`;
    const s = session(email);
    await breaks.startBreak(s, "self_exclusion", "6m");
    const key = process.env.EXCLUSION_HASH_KEY;
    delete process.env.EXCLUSION_HASH_KEY;
    try {
      expect(await account.deleteAccount(s, email)).toMatchObject({ ok: false, code: "EXCLUSION_NOT_KEPT", status: 503 });
    } finally {
      process.env.EXCLUSION_HASH_KEY = key;
    }
    expect(await prisma.user.count({ where: { email } })).toBe(1);
    expect(await prisma.rgBreak.count({ where: { userId: await activity.activityUserId(s) } })).toBe(1);
  });
});
