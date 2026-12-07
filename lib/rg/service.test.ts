/**
 * Limits against tracked activity in the mock prototype (memory stores) -
 * responsible-gambling stage C, audit M15.02. Postgres: lib/db/rg-limits.integration.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkLimitsAfter, getLimitStatus, listLimitEvents, setLimit } from "./service";
import { deleteAccount, exportAccount } from "../account/account";
import { createUser } from "../auth/user-store";
import * as mem from "../mock/user-data";

const env = { ...process.env };
beforeEach(() => {
  delete process.env.USE_MOCK_DATA;
  delete process.env.AUTH_PROVIDER;
});
afterEach(() => {
  process.env = { ...env };
});

let n = 0;
const newUser = () => createUser(`limits-${++n}-${Date.now()}@example.com`);
const bet = (userId: string, stakeAmount: number) =>
  mem.createBet({ userId, eventId: "e", eventLabel: "A @ B", leagueKey: "nba", marketType: "moneyline", selectionLabel: "B", sportsbookKey: "fanduel", placedAt: new Date().toISOString(), oddsAmerican: 100, stakeAmount });

describe("limits (memory)", () => {
  it("no limits: nothing reached, nothing recorded", async () => {
    const u = newUser();
    bet(u.userId, 500);
    expect(await checkLimitsAfter(u.userId, "bet_logged", null)).toEqual([]);
    expect((await getLimitStatus(u.userId)).settings.every((s) => s.amount === null)).toBe(true);
  });

  it("warns and records when tracked activity reaches a limit - and never blocks it", async () => {
    const u = newUser();
    expect(await setLimit(u.userId, "stake", "week", 50)).toMatchObject({ applied: "now" });
    bet(u.userId, 30);
    expect(await checkLimitsAfter(u.userId, "bet_logged", "b1")).toEqual([]);
    const b = bet(u.userId, 25); // the bet is logged regardless
    const warnings = await checkLimitsAfter(u.userId, "bet_logged", b.id);
    expect(warnings).toEqual(["You've reached your weekly spending limit: $55.00 staked in the last 7 days (limit $50.00)."]);
    expect(mem.listBets(u.userId)).toHaveLength(2);
    expect(await listLimitEvents(u.userId)).toEqual([
      expect.objectContaining({ kind: "stake", period: "week", limitAmount: 50, observedAmount: 55, trigger: "bet_logged", refId: b.id })
    ]);
  });

  it("losses count once bets settle", async () => {
    const u = newUser();
    await setLimit(u.userId, "loss", "month", 40);
    const b = bet(u.userId, 60);
    expect(await checkLimitsAfter(u.userId, "bet_logged", b.id)).toEqual([]); // open: no loss yet
    mem.settleTrackedBet(u.userId, b.id, "lost");
    expect(await checkLimitsAfter(u.userId, "bet_settled", b.id)).toEqual([
      "You've reached your monthly loss limit: $60.00 lost in the last 30 days (limit $40.00)."
    ]);
    expect((await getLimitStatus(u.userId)).usage.month).toMatchObject({ staked: 60, loss: 60, net: -60 });
  });

  it("raising a limit waits 24 hours, so the warning stays", async () => {
    const u = newUser();
    await setLimit(u.userId, "stake", "week", 20);
    bet(u.userId, 30);
    expect(await setLimit(u.userId, "stake", "week", 1000)).toMatchObject({ applied: "after_delay" });
    const status = await getLimitStatus(u.userId);
    expect(status.breaches).toHaveLength(1);
    expect(status.settings.find((s) => s.kind === "stake" && s.period === "week")).toMatchObject({ amount: 20, pendingAmount: 1000 });
  });

  it("limits and their events are in the export and go with the account", async () => {
    const u = newUser();
    const s = { userId: u.userId, email: u.email, plan: u.plan, role: u.role, preferences: u.preferences };
    await setLimit(u.userId, "stake", "week", 5);
    bet(u.userId, 10);
    await checkLimitsAfter(u.userId, "bet_logged", null);
    const data: any = await exportAccount(s);
    expect(data.limits).toHaveLength(1);
    expect(data.limitEvents).toHaveLength(1);
    const result = await deleteAccount(s, u.email);
    expect(result).toMatchObject({ ok: true, deleted: { limits: 1, limitEvents: 1 } });
    expect(await listLimitEvents(u.userId)).toEqual([]);
  });
});
