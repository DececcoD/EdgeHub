/**
 * Export and deletion in the mock prototype (memory stores) - responsible-
 * gambling stage B, audit M15.03. The Postgres path is covered by
 * lib/db/account.integration.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { deleteAccount, exportAccount } from "./account";
import { createUser, ensureDemoUser, getUserByEmail } from "../auth/user-store";
import { recordConsent, listConsents } from "../compliance/consent";
import * as mem from "../mock/user-data";
import type { MockSession } from "../types";

const env = { ...process.env };
beforeEach(() => {
  delete process.env.USE_MOCK_DATA;
  delete process.env.AUTH_PROVIDER;
});
afterEach(() => {
  process.env = { ...env };
});

const toSession = (u: ReturnType<typeof createUser>): MockSession => ({ userId: u.userId, email: u.email, plan: u.plan, role: u.role, preferences: u.preferences });

async function populatedUser(email: string) {
  const s = toSession(createUser(email));
  await recordConsent(s, { jurisdiction: "NJ", source: "signup" });
  mem.createBet({ userId: s.userId, eventId: "e1", eventLabel: "A @ B", leagueKey: "nba", marketType: "moneyline", selectionLabel: "B", sportsbookKey: "fanduel", placedAt: "2026-12-01T00:00:00.000Z", oddsAmerican: -110, stakeAmount: 10, notes: "my note" });
  mem.createAlert({ userId: s.userId, subjectLabel: "x", subjectType: "outcome", subjectId: "o1", conditionType: "edge_threshold", threshold: 1, channel: "in_app", quietHoursStart: "23:00", quietHoursEnd: "07:00", cooldownSeconds: 60 });
  mem.addToWatchlist(s.userId, "o1");
  mem.setBankroll(s.userId, { startingAmount: 500, maxStakeFraction: 0.02, kellySizingEnabled: false });
  return s;
}

describe("export (memory)", () => {
  it("contains every kind of data the user has, with notes readable", async () => {
    const s = await populatedUser(`export-${Date.now()}@example.com`);
    const data = await exportAccount(s);
    expect(data).toMatchObject({ format: "edgehub-account-export", formatVersion: 1, user: { email: s.email }, watchlist: ["o1"], bankroll: { startingAmount: 500 } });
    expect(data.trackedBets).toHaveLength(1);
    expect(data.trackedBets[0]!.notes).toBe("my note");
    expect(data.alerts).toHaveLength(1);
    expect((data.consents as { kind: string }[]).map((c) => c.kind).sort()).toEqual(["age_jurisdiction", "privacy", "terms"]);
  });
});

describe("delete (memory)", () => {
  it("refuses the shared demo account and a wrong confirmation, deleting nothing", async () => {
    const d = toSession(ensureDemoUser());
    expect(await deleteAccount(d, d.email)).toMatchObject({ ok: false, code: "DEMO_ACCOUNT" });
    const s = await populatedUser(`keep-${Date.now()}@example.com`);
    expect(await deleteAccount(s, "someone-else@example.com")).toMatchObject({ ok: false, code: "CONFIRMATION_MISMATCH", status: 400 });
    expect(mem.listBets(s.userId)).toHaveLength(1);
    expect(getUserByEmail(s.email)).not.toBeNull();
  });

  it("removes the account and all its data; another user's data is untouched; the email can sign up fresh", async () => {
    const email = `gone-${Date.now()}@example.com`;
    const s = await populatedUser(email);
    const other = await populatedUser(`other-${Date.now()}@example.com`);

    const result = await deleteAccount(s, `  ${email.toUpperCase()} `); // case and spaces don't matter
    expect(result).toMatchObject({ ok: true, signInRemoved: true, deleted: { trackedBets: 1, alerts: 1, watchlist: 1, bankroll: 1, consents: 3 } });
    expect(getUserByEmail(email)).toBeNull();
    expect(mem.listBets(s.userId)).toEqual([]);
    expect(mem.listAlerts(s.userId)).toEqual([]);
    expect(mem.listWatchlist(s.userId)).toEqual([]);
    expect(mem.getBankroll(s.userId)).toBeNull();
    expect(await listConsents(s)).toEqual([]);

    expect(mem.listBets(other.userId)).toHaveLength(1);
    expect(await listConsents(other)).toHaveLength(3);

    const again = createUser(email);
    expect(again.userId).not.toBe(s.userId);
    expect(mem.listBets(again.userId)).toEqual([]);
  });
});
