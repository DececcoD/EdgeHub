/**
 * Limit rules (responsible-gambling stage C, audit M15.02): tighten now,
 * loosen after 24 hours; rolling windows; what counts as staked and lost.
 */
import { describe, expect, it } from "vitest";
import {
  LOOSEN_DELAY_MS,
  applyLimitChange,
  breachMessage,
  effectiveSetting,
  emptySetting,
  findBreaches,
  resultTotals,
  settledAtOf,
  usageFor,
  type Activity
} from "./limits";

const now = new Date("2026-12-07T12:00:00.000Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 24 * 60 * 60 * 1000).toISOString();
const hoursFromNow = (h: number) => new Date(now.getTime() + h * 60 * 60 * 1000);

describe("changing a limit", () => {
  const none = emptySetting("loss", "week");

  it("setting a first limit, or lowering one, applies at once", () => {
    const first = applyLimitChange(none, 100, now);
    expect(first).toMatchObject({ applied: "now", setting: { amount: 100, pendingEffectiveAt: null } });
    expect(applyLimitChange(first.setting, 50, now)).toMatchObject({ applied: "now", setting: { amount: 50 } });
  });

  it("raising waits 24 hours; the old limit applies until then", () => {
    const raised = applyLimitChange({ ...none, amount: 100 }, 300, now);
    expect(raised.applied).toBe("after_delay");
    expect(raised.setting).toMatchObject({ amount: 100, pendingAmount: 300, pendingEffectiveAt: new Date(now.getTime() + LOOSEN_DELAY_MS).toISOString() });
    expect(effectiveSetting(raised.setting, hoursFromNow(23.9)).amount).toBe(100);
    expect(effectiveSetting(raised.setting, hoursFromNow(24)).amount).toBe(300);
  });

  it("removing waits 24 hours too", () => {
    const removed = applyLimitChange({ ...none, amount: 100 }, null, now);
    expect(removed).toMatchObject({ applied: "after_delay", setting: { amount: 100, pendingRemove: true } });
    expect(effectiveSetting(removed.setting, hoursFromNow(25)).amount).toBeNull();
  });

  it("tightening cancels a pending loosening", () => {
    const raised = applyLimitChange({ ...none, amount: 100 }, 300, now).setting;
    expect(applyLimitChange(raised, 80, now)).toMatchObject({ applied: "now", setting: { amount: 80, pendingAmount: null, pendingEffectiveAt: null } });
    const removing = applyLimitChange({ ...none, amount: 100 }, null, now).setting;
    expect(applyLimitChange(removing, 100, now)).toMatchObject({ applied: "now", setting: { amount: 100, pendingRemove: false } });
  });

  it("saving the same value, or removing a limit that doesn't exist, changes nothing", () => {
    expect(applyLimitChange({ ...none, amount: 100 }, 100, now).applied).toBe("unchanged");
    expect(applyLimitChange(none, null, now).applied).toBe("unchanged");
  });
});

describe("usage", () => {
  const a = (over: Partial<Activity>): Activity => ({ stake: 10, placedAt: daysAgo(1), status: "open", netProfit: 0, settledAt: null, ...over });

  it("stake counts bets placed in the rolling window, excluding voided ones", () => {
    const activity = [a({ stake: 10 }), a({ stake: 20, placedAt: daysAgo(6.9) }), a({ stake: 40, placedAt: daysAgo(7.1) }), a({ stake: 80, status: "void", settledAt: daysAgo(1) })];
    expect(usageFor(activity, "week", now).staked).toBe(30);
    expect(usageFor(activity, "month", now).staked).toBe(70);
  });

  it("loss is the net result of what SETTLED in the window, never below zero", () => {
    const activity = [
      a({ status: "lost", netProfit: -50, settledAt: daysAgo(2), placedAt: daysAgo(20) }), // placed long ago, settled this week: counts
      a({ status: "won", netProfit: 20, settledAt: daysAgo(3) }),
      a({ status: "lost", netProfit: -100, settledAt: daysAgo(10) }), // outside the week
      a({ status: "open", netProfit: 0 })
    ];
    expect(usageFor(activity, "week", now)).toMatchObject({ net: -30, loss: 30 });
    expect(usageFor(activity, "month", now)).toMatchObject({ net: -130, loss: 130 });
    expect(usageFor([a({ status: "won", netProfit: 90, settledAt: daysAgo(1) })], "week", now).loss).toBe(0);
  });

  it("a limit is reached at the limit, not only above it", () => {
    const settings = [{ ...emptySetting("stake", "week"), amount: 30 }, { ...emptySetting("loss", "week"), amount: 1000 }];
    const breaches = findBreaches(settings, [a({ stake: 10 }), a({ stake: 20 })], now);
    expect(breaches).toEqual([{ kind: "stake", period: "week", limit: 30, observed: 30 }]);
    expect(findBreaches(settings, [a({ stake: 29.99 })], now)).toEqual([]);
    expect(breachMessage(breaches[0]!)).toBe("You've reached your weekly spending limit: $30.00 staked in the last 7 days (limit $30.00).");
  });

  it("a loosening that hasn't taken effect yet doesn't hide a breach", () => {
    const raised = applyLimitChange({ ...emptySetting("stake", "week"), amount: 30 }, 500, now).setting;
    expect(findBreaches([raised], [a({ stake: 40 })], now)).toHaveLength(1);
  });
});

describe("settledAtOf and result totals", () => {
  it("uses the last status change away from open", () => {
    const history = [
      { changedAt: daysAgo(3), field: "status", from: "open", to: "won" },
      { changedAt: daysAgo(1), field: "status", from: "won", to: "push" },
      { changedAt: daysAgo(0.5), field: "notes", from: "", to: "x" }
    ];
    expect(settledAtOf({ status: "push", updatedAt: daysAgo(0.5), history })).toBe(daysAgo(1));
    expect(settledAtOf({ status: "open", updatedAt: daysAgo(0.5), history: [] })).toBeNull();
    expect(settledAtOf({ status: "lost", updatedAt: daysAgo(2), history: [] })).toBe(daysAgo(2));
  });

  it("shows wagered, won and lost outright (audit M12.02)", () => {
    const activity: Activity[] = [
      { stake: 100, placedAt: daysAgo(2), status: "lost", netProfit: -100, settledAt: daysAgo(1) },
      { stake: 50, placedAt: daysAgo(2), status: "won", netProfit: 45.45, settledAt: daysAgo(1) },
      { stake: 25, placedAt: daysAgo(40), status: "lost", netProfit: -25, settledAt: daysAgo(39) },
      { stake: 10, placedAt: daysAgo(1), status: "void", netProfit: 0, settledAt: daysAgo(1) }
    ];
    expect(resultTotals(activity, 7 * 24 * 60 * 60 * 1000, now)).toEqual({ wagered: 150, won: 45.45, lost: 100, net: -54.55 });
    expect(resultTotals(activity, null, now)).toEqual({ wagered: 175, won: 45.45, lost: 125, net: -79.55 });
  });
});
