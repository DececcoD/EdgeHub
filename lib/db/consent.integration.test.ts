/**
 * Postgres consent records against a REAL database (responsible-gambling
 * stage A, audit M15.01). Same setup and safety rule as
 * lib/db/user-activity.integration.test.ts: skipped unless TEST_DATABASE_URL
 * points at a migrated scratch database; refuses the live "edgehub" database.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const TEST_URL = process.env.TEST_DATABASE_URL;
const dbName = TEST_URL ? new URL(TEST_URL).pathname.replace(/^\//, "") : "";
const enabled = Boolean(TEST_URL) && dbName !== "edgehub";
if (TEST_URL && !enabled) throw new Error('TEST_DATABASE_URL points at the live "edgehub" database - use a scratch copy.');

describe.skipIf(!enabled)("Postgres consent records (integration)", () => {
  let consent: typeof import("../compliance/consent");
  let activity: typeof import("../user-activity");
  let prisma: typeof import("./prisma").prisma;
  const run = randomUUID().slice(0, 8);
  const env = { ...process.env };
  const session = (email: string) => ({
    userId: `mock-${email}`,
    email,
    plan: "free" as const,
    role: "user" as const,
    preferences: { oddsFormat: "american" as const, favoriteLeagues: [], favoriteBooks: [], timezone: "UTC", onboardedAt: null }
  });

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL;
    process.env.USE_MOCK_DATA = "false"; // real data mode + mock auth: the founder's local setup
    delete process.env.AUTH_PROVIDER;
    consent = await import("../compliance/consent");
    activity = await import("../user-activity");
    prisma = (await import("./prisma")).prisma;
  });

  afterAll(async () => {
    process.env = { ...env };
    await prisma?.$disconnect();
  });

  it("an existing user with no record is refused, then confirms once and is let in", async () => {
    const s = session(`carol-${run}@example.com`);
    expect(consent.consentStore()).toBe("postgres");
    expect(await consent.getEligibility(s)).toEqual({ ok: false, reason: "missing" });
    expect((await consent.requireEligibility(s))!.status).toBe(403);

    const result = await consent.recordConsent(s, { jurisdiction: "PA", source: "gate" });
    expect(result.ok).toBe(true);
    expect(await consent.requireEligibility(s)).toBeNull();

    // stored under the user's real users.id, three rows in one transaction, same timestamp
    const userId = await activity.activityUserId(s);
    const rows = await prisma.consentEvent.findMany({ where: { userId }, orderBy: { kind: "asc" } });
    expect(rows.map((r) => [r.kind, r.policyVersion, r.jurisdiction, r.source])).toEqual([
      ["age_jurisdiction", "1", "PA", "gate"],
      ["privacy", "1.0", null, "gate"],
      ["terms", "1.0", null, "gate"]
    ]);
    expect(new Set(rows.map((r) => r.consentedAt.toISOString())).size).toBe(1);
  });

  it("is append-only: confirming again adds rows, the newest decides, history is kept", async () => {
    const s = session(`dave-${run}@example.com`);
    await consent.recordConsent(s, { jurisdiction: "TX", source: "signup" });
    process.env.ELIGIBILITY_ALLOWED_JURISDICTIONS = "NJ";
    try {
      expect(await consent.getEligibility(s)).toEqual({ ok: false, reason: "jurisdiction_not_allowed", jurisdiction: "TX" });
      expect(await consent.recordConsent(s, { jurisdiction: "TX", source: "gate" })).toMatchObject({ ok: false, code: "JURISDICTION_NOT_ELIGIBLE" });
      await new Promise((r) => setTimeout(r, 5)); // distinct timestamp for ordering
      await consent.recordConsent(s, { jurisdiction: "NJ", source: "gate" });
      expect(await consent.getEligibility(s)).toEqual({ ok: true });
    } finally {
      delete process.env.ELIGIBILITY_ALLOWED_JURISDICTIONS;
    }
    const history = await consent.listConsents(s);
    expect(history).toHaveLength(6); // the refused attempt recorded nothing
    expect(history.filter((r) => r.kind === "age_jurisdiction").map((r) => r.jurisdiction)).toEqual(["NJ", "TX"]);
  });

  it("one user's consent never counts for another", async () => {
    const a = session(`erin-${run}@example.com`);
    const b = session(`frank-${run}@example.com`);
    await consent.recordConsent(a, { jurisdiction: "NY", source: "signup" });
    expect(await consent.getEligibility(b)).toEqual({ ok: false, reason: "missing" });
  });
});
