import { describe, expect, it } from "vitest";
import { dailyCreditCap, daysUntilReset, planTick, type PlanInput, type ScheduledEvent } from "./schedule";

const NOW = new Date("2026-12-08T23:00:00.000Z");
const min = (m: number) => new Date(NOW.getTime() + m * 60_000).toISOString();
const cfg = { monthlyCredits: 500, reserve: 25, resetDay: null };
// every league refreshed recently, so only what a test sets up is due
const fresh = { nfl: min(-60), nba: min(-60), mlb: min(-60), nhl: min(-60) };
const base = (over: Partial<PlanInput> = {}): PlanInput => ({ now: NOW, events: [], lastOdds: fresh, lastScores: {}, lastOddsCost: {}, spentToday: 0, remaining: 400, cfg, ...over });
const game = (id: string, league: ScheduledEvent["league"], startInMin: number, tracked: boolean, final = false): ScheduledEvent => ({ id, league, startAt: min(startInMin), final, tracked });

describe("budget", () => {
  it("spreads what's left above the reserve evenly until the reset; 30 days when the reset day is unknown", () => {
    expect(dailyCreditCap(256, NOW, cfg)).toBe(7); // (256 - 25) / 30
    expect(daysUntilReset(NOW, 15)).toBe(7); // Dec 8 23:00 -> Dec 15
    expect(dailyCreditCap(256, NOW, { ...cfg, resetDay: 15 })).toBe(33);
    expect(daysUntilReset(NOW, 8)).toBe(31); // already past today's reset time: next month
    expect(daysUntilReset(new Date("2027-02-10T00:00:00.000Z"), 31)).toBe(18); // clamps to Feb 28
    expect(dailyCreditCap(20, NOW, cfg)).toBe(0); // nothing above the reserve
    expect(dailyCreditCap(null, NOW, cfg)).toBe(15); // unknown remaining: the plan's monthly credits
  });
});

describe("planTick", () => {
  it("does nothing when nothing is due", () => {
    expect(planTick(base({ events: [game("a", "nba", 300, true)] })).actions).toEqual([]);
  });

  it("fetches results for a league with a tracked game that should be over, and not again for 2 hours", () => {
    const events = [game("a", "nba", -200, true), game("b", "nhl", -200, false), game("c", "nba", -60, true)];
    expect(planTick(base({ events })).actions).toEqual([{ kind: "scores", league: "nba", cost: 2, priority: 1, reason: "1 tracked game awaiting a result" }]);
    expect(planTick(base({ events, lastScores: { nba: min(-90) } })).actions).toEqual([]);
    expect(planTick(base({ events: [game("old", "nba", -5 * 24 * 60, true)] })).actions).toEqual([]); // past the 3-day scores window
    expect(planTick(base({ events: [game("done", "nba", -200, true, true)] })).actions).toEqual([]); // already final
  });

  it("pulls odds 10-50 minutes before a tracked game, unless a pull already lands within its closing window", () => {
    const soon = [game("a", "nfl", 30, true)];
    expect(planTick(base({ events: soon })).actions).toEqual([{ kind: "odds", league: "nfl", cost: 3, priority: 2, reason: "closing price for 1 tracked game starting soon" }]);
    expect(planTick(base({ events: soon, lastOdds: { ...fresh, nfl: min(-10) } })).actions).toEqual([]); // 40 min before start: already close enough
    expect(planTick(base({ events: [game("a", "nfl", 55, true)] })).actions).toEqual([]); // too early
    expect(planTick(base({ events: [game("a", "nfl", 8, true)] })).actions).toEqual([]); // too late to matter
  });

  it("refreshes each league daily; an off-season league whose last pull cost 0 costs nothing", () => {
    const plan = planTick(base({ lastOdds: { nba: min(-60) }, lastOddsCost: { mlb: 0 } }));
    expect(plan.actions.map((a) => [a.league, a.cost, a.priority])).toEqual([["nfl", 3, 3], ["mlb", 0, 3], ["nhl", 3, 3]]);
  });

  it("puts tracked bets first when the day's budget is short, and says why the rest waits", () => {
    const events = [game("a", "nba", -200, true), game("b", "nhl", 30, true)];
    const plan = planTick(base({ events, lastOdds: { nba: min(-60), nhl: min(-120) }, remaining: 256 })); // cap 7
    expect(plan.cap).toBe(7);
    expect(plan.actions.map((a) => `${a.kind}:${a.league}`)).toEqual(["scores:nba", "odds:nhl"]); // 5 credits
    expect(plan.skipped.map((s) => `${s.league} ${s.why}`)).toEqual(["nfl today's budget is used up (5 of 7 credits)", "mlb today's budget is used up (5 of 7 credits)"]);
  });

  it("untracked games only use the first three quarters of the day's budget", () => {
    const events = [game("x", "nba", 30, false)];
    expect(planTick(base({ events, spentToday: 0, remaining: 475 })).actions.map((a) => a.priority)).toEqual([4]); // cap 15, 3 <= 11
    const late = planTick(base({ events, spentToday: 10, remaining: 475 }));
    expect(late.actions).toEqual([]);
    expect(late.skipped[0]!.why).toBe("the rest of today's budget is kept for tracked bets");
  });

  it("never dips into the reserve: the cap is computed above it, even with the reset an hour away", () => {
    const plan = planTick(base({ events: [game("a", "nba", -200, true)], remaining: 26, cfg: { ...cfg, resetDay: 9 } })); // 1 credit above the reserve
    expect(plan.cap).toBe(1);
    expect(plan.actions).toEqual([]);
    expect(plan.skipped[0]!.why).toBe("today's budget is used up (0 of 1 credits)");
  });
});
