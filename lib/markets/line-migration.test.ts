import { describe, expect, it } from "vitest";
import { planLineMigration, type SnapshotPlacement } from "./line-migration";

const row = (over: Partial<SnapshotPlacement>): SnapshotPlacement => ({
  snapshotId: "s",
  marketId: "legacy_spread",
  marketType: "spread",
  marketLineKey: "current",
  eventId: "e1",
  outcomeId: "o_home",
  side: "home",
  point: -3.5,
  ...over
});

describe("planLineMigration (historical data, M03.01)", () => {
  it("regroups a mixed-line legacy market into one market per line, both sides together", () => {
    const plan = planLineMigration([
      row({ snapshotId: "1", side: "home", point: -3.5 }),
      row({ snapshotId: "2", side: "away", point: 3.5, outcomeId: "o_away" }),
      row({ snapshotId: "3", side: "home", point: -4 }),
      row({ snapshotId: "4", side: "away", point: 4, outcomeId: "o_away" })
    ]);
    expect(plan.moves.map((m) => [m.snapshotId, m.lineKey, m.side])).toEqual([
      ["1", "home:-3.5", "home"],
      ["2", "home:-3.5", "away"],
      ["3", "home:-4", "home"],
      ["4", "home:-4", "away"]
    ]);
    expect(plan.legacyMarketIds).toEqual(["legacy_spread"]);
    expect(plan.moves.every((m) => m.fromMarketId === "legacy_spread")).toBe(true);
  });

  it("handles totals, keeps alternate totals separate", () => {
    const plan = planLineMigration([
      row({ snapshotId: "1", marketId: "legacy_total", marketType: "total", side: "over", point: 220.5 }),
      row({ snapshotId: "2", marketId: "legacy_total", marketType: "total", side: "under", point: 220.5 }),
      row({ snapshotId: "3", marketId: "legacy_total", marketType: "total", side: "over", point: 221.5 })
    ]);
    expect(new Set(plan.moves.map((m) => m.lineKey))).toEqual(new Set(["total:220.5", "total:221.5"]));
  });

  it("is idempotent: snapshots already in their line market are left alone, and that market isn't legacy", () => {
    const plan = planLineMigration([row({ snapshotId: "1", marketId: "m35", marketLineKey: "home:-3.5", point: -3.5 })]);
    expect(plan.moves).toHaveLength(0);
    expect(plan.alreadyCorrect).toBe(1);
    expect(plan.legacyMarketIds).toEqual([]);
  });

  it("moves a snapshot misfiled under the wrong line market", () => {
    const plan = planLineMigration([row({ snapshotId: "1", marketId: "m35", marketLineKey: "home:-3.5", point: -4 })]);
    expect(plan.moves[0]?.lineKey).toBe("home:-4");
    expect(plan.legacyMarketIds).toEqual([]);
  });

  it("never guesses: a snapshot with no line stays where it is and is reported", () => {
    const plan = planLineMigration([row({ snapshotId: "1", point: null })]);
    expect(plan.moves).toHaveLength(0);
    expect(plan.unplaceable).toEqual([{ snapshotId: "1", marketId: "legacy_spread", reason: expect.stringMatching(/no line/) }]);
    expect(plan.legacyMarketIds).toEqual(["legacy_spread"]);
  });

  it("ignores moneyline (its identity didn't change)", () => {
    const plan = planLineMigration([row({ marketType: "moneyline", point: null })]);
    expect(plan).toEqual({ moves: [], unplaceable: [], alreadyCorrect: 0, legacyMarketIds: [] });
  });
});
