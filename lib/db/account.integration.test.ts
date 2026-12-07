/**
 * Account export and deletion against a REAL database (responsible-gambling
 * stage B, audit M15.03, §7 #8). Same setup and safety rule as
 * lib/db/user-activity.integration.test.ts: skipped unless TEST_DATABASE_URL
 * points at a migrated, seeded scratch database; refuses the live "edgehub".
 * Runs as real data + mock sign-in, the founder's local setup.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const TEST_URL = process.env.TEST_DATABASE_URL;
const dbName = TEST_URL ? new URL(TEST_URL).pathname.replace(/^\//, "") : "";
const enabled = Boolean(TEST_URL) && dbName !== "edgehub";
if (TEST_URL && !enabled) throw new Error('TEST_DATABASE_URL points at the live "edgehub" database - use a scratch copy.');

describe.skipIf(!enabled)("Postgres account export and deletion (integration)", () => {
  let account: typeof import("../account/account");
  let activity: typeof import("../user-activity");
  let consent: typeof import("../compliance/consent");
  let userStore: typeof import("../auth/user-store");
  let prisma: typeof import("./prisma").prisma;
  const run = randomUUID().slice(0, 8);
  const env = { ...process.env };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_URL;
    process.env.USE_MOCK_DATA = "false";
    delete process.env.AUTH_PROVIDER;
    process.env.NOTES_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    account = await import("../account/account");
    activity = await import("../user-activity");
    consent = await import("../compliance/consent");
    userStore = await import("../auth/user-store");
    prisma = (await import("./prisma")).prisma;
  });

  afterAll(async () => {
    process.env = { ...env };
    await prisma?.$disconnect();
  });

  /** A user with a row in every user-owned table. */
  async function populated(name: string) {
    const u = userStore.createUser(`${name}-${run}@example.com`);
    const s = { userId: u.userId, email: u.email, plan: u.plan, role: u.role, preferences: u.preferences };
    const id = await activity.activityUserId(s);
    await consent.recordConsent(s, { jurisdiction: "NJ", source: "signup" });
    const bet = await activity.createBet({ userId: id, eventId: "e1", eventLabel: "A @ B", leagueKey: "nba", marketType: "moneyline", selectionLabel: "B", sportsbookKey: "fanduel", placedAt: "2026-12-01T00:00:00.000Z", oddsAmerican: -110, stakeAmount: 10, notes: "secret note" });
    await activity.settleTrackedBet(id, bet.id, "won");
    await prisma.betLeg.create({ data: { betEntryId: bet.id, outcomeId: "o1", label: "leg" } });
    await prisma.ledgerEntry.create({ data: { userId: id, betEntryId: bet.id, type: "stake", amount: 10, effectiveAt: new Date() } });
    await activity.createPredictionPosition({ userId: id, provider: "kalshi", providerMarketId: "KX", marketTitle: "Q?", outcomeLabel: "Yes", entryPrice: 0.5, stakeAmount: 5, placedAt: "2026-12-01T00:00:00.000Z" });
    const alert = await activity.createAlert({ userId: id, subjectLabel: "x", subjectType: "outcome", subjectId: "o1", conditionType: "edge_threshold", threshold: 1, channel: "in_app", quietHoursStart: "23:00", quietHoursEnd: "07:00", cooldownSeconds: 60 });
    await activity.recordAlertEvent(id, { alertId: alert.id, subjectLabel: "x", conditionType: "edge_threshold", message: "m", triggeredAt: new Date().toISOString() });
    await activity.addToWatchlist(id, "o1");
    await activity.setBankroll(id, { startingAmount: 250, maxStakeFraction: 0.02, kellySizingEnabled: false });
    await activity.incrementAiUsage(id);
    await prisma.savedView.create({ data: { userId: id, name: "v", filters: {} } });
    const req = await prisma.analysisRequest.create({ data: { userId: id, outcomeId: "o1", requestType: "explain_movement", evidenceHash: "h" } });
    await prisma.analysisEvidence.create({ data: { analysisRequestId: req.id, block: "market_state", payload: {} } });
    await prisma.analysisOutput.create({ data: { analysisRequestId: req.id, summary: "s", supportingFactors: [], riskFactors: [], dataLimitations: [], metricExplanation: "m", citations: [], promptVersion: "p", model: "m", latencyMs: 1 } });
    // the sign-in path may already have made some of these rows
    await prisma.userProfile.upsert({ where: { userId: id }, create: { userId: id }, update: {} });
    await prisma.subscription.upsert({ where: { userId: id }, create: { userId: id, plan: "pro" }, update: {} });
    await prisma.entitlement.upsert({ where: { userId: id }, create: { userId: id }, update: {} });
    await prisma.auditLog.create({ data: { actorType: "admin", actorId: id, action: "test.action", objectType: "x", objectId: "y", requestId: "r" } });
    const limits = await import("../rg/service");
    await limits.setLimit(id, "stake", "week", 5); // stage C: the 10.00 bet above is over it
    await limits.checkLimitsAfter(id, "bet_logged", bet.id);
    await prisma.rgBreak.create({ data: { userId: id, kind: "cool_off", startsAt: new Date("2026-01-01"), endsAt: new Date("2026-01-02") } }); // stage D (ended)
    return { s, id };
  }

  it("export contains a row from every table, with the note decrypted", async () => {
    const { s } = await populated("exp");
    const data: any = await account.exportAccount(s);
    expect(data.user.email).toBe(s.email);
    expect(data.trackedBets[0].notes).toBe("secret note");
    expect(JSON.stringify(data)).not.toContain("v1:"); // no ciphertext leaks into the file
    for (const key of ["consents", "trackedBets", "betLegs", "betSettlements", "ledgerEntries", "predictionPositions", "alerts", "alertHistory", "watchlists", "savedViews", "aiUsageByDay", "aiAnalyses", "auditLogActions", "limits", "limitEvents", "breaks"]) {
      expect(data[key]?.length, key).toBeGreaterThan(0);
    }
    expect(data.watchlists[0].items).toHaveLength(1);
    expect(data.aiAnalyses[0].outputs).toHaveLength(1);
    for (const key of ["profile", "subscription", "entitlement", "bankroll"]) expect(data[key], key).toBeTruthy();
  });

  it("deletes every row of the user's in one go, keeps the audit trail without the person, and leaves others alone", async () => {
    const { s, id } = await populated("del");
    const other = await populated("bystander");
    const snapshotsBefore = await prisma.oddsSnapshot.count();

    const result = await account.deleteAccount(s, s.email);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.deleted).toMatchObject({ User: 1, BetEntry: 1, BetSettlement: 1, BetLeg: 1, LedgerEntry: 1, PredictionPosition: 1, Alert: 1, AlertEvent: 1, WatchlistItem: 1, Watchlist: 1, SavedView: 1, Bankroll: 1, AiUsageDay: 1, AnalysisRequest: 1, AnalysisEvidence: 1, AnalysisOutput: 1, ConsentEvent: 3, UserProfile: 1, Subscription: 1, Entitlement: 1, AuditLogDetached: 1, RgLimit: 1, RgLimitEvent: 1, RgBreak: 1 });

    expect(await prisma.user.findUnique({ where: { id } })).toBeNull();
    for (const t of ["betEntry", "predictionPosition", "alert", "alertEvent", "watchlist", "savedView", "bankroll", "aiUsageDay", "consentEvent", "analysisRequest", "ledgerEntry", "subscription", "userProfile", "entitlement"] as const) {
      expect(await (prisma[t] as any).count({ where: { userId: id } }), t).toBe(0);
    }
    expect(await prisma.auditLog.count({ where: { action: "test.action", actorId: null, objectId: "y" } })).toBeGreaterThan(0);
    expect(await prisma.auditLog.count({ where: { action: "account.deleted", objectId: id, actorId: null } })).toBe(1);
    expect(await prisma.oddsSnapshot.count()).toBe(snapshotsBefore);

    // the bystander keeps everything
    expect(await prisma.betEntry.count({ where: { userId: other.id } })).toBe(1);
    expect(await prisma.consentEvent.count({ where: { userId: other.id } })).toBe(3);
    expect(await prisma.auditLog.count({ where: { actorId: other.id } })).toBe(1);

    // signing up again with the same email starts a fresh, empty account (no stale cached ID)
    const again = userStore.createUser(s.email);
    const newId = await activity.activityUserId({ ...s, userId: again.userId });
    expect(newId).not.toBe(id);
    expect(await activity.listBets(newId)).toEqual([]);
  });

  it("refuses while a Stripe subscription is live, deleting nothing", async () => {
    const { s, id } = await populated("paying");
    await prisma.subscription.update({ where: { userId: id }, data: { stripeSubscriptionId: `sub_${run}`, status: "active" } });
    expect(await account.deleteAccount(s, s.email)).toMatchObject({ ok: false, code: "SUBSCRIPTION_ACTIVE", status: 409 });
    expect(await prisma.user.count({ where: { id } })).toBe(1);
    expect(await prisma.betEntry.count({ where: { userId: id } })).toBe(1);
    // once cancelled, it goes through
    await prisma.subscription.update({ where: { userId: id }, data: { status: "canceled" } });
    expect((await account.deleteAccount(s, s.email)).ok).toBe(true);
    expect(await prisma.user.count({ where: { id } })).toBe(0);
  });
});
