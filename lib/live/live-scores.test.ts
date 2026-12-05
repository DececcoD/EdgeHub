import { afterEach, describe, expect, it } from "vitest";
import { LIVE_STALE_AFTER_MS, toLiveGameView, type LiveGameStateRow } from "./live-scores";

const NOW = new Date("2026-12-06T01:00:00Z");
const row = (over: Partial<LiveGameStateRow> = {}): LiveGameStateRow => ({
  state: "in",
  statusDetail: "2nd Period 10:14",
  period: 2,
  clock: "10:14",
  homeScore: 2,
  awayScore: 1,
  leaders: [{ category: "goals", displayValue: "1", athleteName: "Cale Makar", side: "away" }],
  observedAt: new Date(NOW.getTime() - 30_000),
  ...over
});

const originalFlag = process.env.SHOW_LIVE_SCORES;
afterEach(() => {
  if (originalFlag === undefined) delete process.env.SHOW_LIVE_SCORES;
  else process.env.SHOW_LIVE_SCORES = originalFlag;
});

describe("toLiveGameView", () => {
  it("maps an in-progress game, labelled as ESPN-sourced", () => {
    expect(toLiveGameView(row(), NOW)).toMatchObject({
      state: "in",
      statusDetail: "2nd Period 10:14",
      homeScore: 2,
      awayScore: 1,
      stale: false,
      source: "espn",
      leaders: [{ category: "goals", athleteName: "Cale Makar", side: "away" }]
    });
  });

  it("returns null for a game that hasn't started, or no row at all", () => {
    expect(toLiveGameView(row({ state: "pre", homeScore: null, awayScore: null }), NOW)).toBeNull();
    expect(toLiveGameView(null, NOW)).toBeNull();
  });

  it("marks an in-progress game stale once its data stops refreshing - never shown as current", () => {
    const old = new Date(NOW.getTime() - LIVE_STALE_AFTER_MS - 1000);
    expect(toLiveGameView(row({ observedAt: old }), NOW)!.stale).toBe(true);
  });

  it("never marks a final as stale - a final score doesn't age", () => {
    const old = new Date(NOW.getTime() - 24 * 3600_000);
    expect(toLiveGameView(row({ state: "post", statusDetail: "Final", observedAt: old }), NOW)!.stale).toBe(false);
  });

  it("SHOW_LIVE_SCORES=false hides everything (kill switch)", () => {
    process.env.SHOW_LIVE_SCORES = "false";
    expect(toLiveGameView(row(), NOW)).toBeNull();
  });

  it("tolerates malformed stored leaders JSON instead of crashing the page", () => {
    expect(toLiveGameView(row({ leaders: "garbage" }), NOW)!.leaders).toEqual([]);
    expect(toLiveGameView(row({ leaders: [null, 5, { nope: 1 }] }), NOW)!.leaders).toEqual([]);
  });
});
