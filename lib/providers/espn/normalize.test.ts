import { describe, expect, it } from "vitest";
import { normalizeEvent, normalizeScoreboard } from "./normalize";
import { ESPN_FIXTURES } from "./fixtures";
import type { RawEspnEvent } from "./types";

describe("normalizeEvent (real ESPN fixtures)", () => {
  it("parses a final NFL game, converting string scores to integers by home/away side", () => {
    const game = normalizeEvent("nfl", ESPN_FIXTURES.nflFinal)!;
    expect(game).toMatchObject({
      providerEventId: ESPN_FIXTURES.nflFinal.id,
      league: "nfl",
      state: "post",
      completed: true,
      statusName: "STATUS_FINAL",
      homeTeamName: "Los Angeles Rams",
      awayTeamName: "Kansas City Chiefs",
      homeScore: 10,
      awayScore: 17,
      venueName: "SoFi Stadium",
      startTime: "2026-12-04T01:15:00.000Z" // ESPN omits seconds; normalized to full ISO
    });
  });

  it("reads NFL's competition-level leaders with side null", () => {
    const game = normalizeEvent("nfl", ESPN_FIXTURES.nflFinal)!;
    expect(game.leaders.length).toBeGreaterThan(0);
    expect(game.leaders.every((l) => l.side === null)).toBe(true);
    expect(game.leaders[0]!.category).toBe("passingYards");
    expect(game.leaders[0]!.athleteName).toBeTruthy();
  });

  it("reads NBA's per-competitor leaders - the Python prototype missed these", () => {
    const game = normalizeEvent("nba", ESPN_FIXTURES.nbaFinal)!;
    expect(game.homeScore).toBe(107);
    expect(game.awayScore).toBe(98);
    expect(game.leaders.some((l) => l.side === "home")).toBe(true);
    expect(game.leaders.some((l) => l.side === "away")).toBe(true);
  });

  it("stores null, not 0-0, for a game that hasn't started", () => {
    for (const [league, event] of [["nfl", ESPN_FIXTURES.nflScheduled], ["mlb", ESPN_FIXTURES.mlbScheduled]] as const) {
      const game = normalizeEvent(league, event)!;
      expect(game.state).toBe("pre");
      expect(game.completed).toBe(false);
      expect(game.homeScore).toBeNull();
      expect(game.awayScore).toBeNull();
    }
  });

  it("returns null for an event missing a competitor rather than throwing", () => {
    const broken: RawEspnEvent = structuredClone(ESPN_FIXTURES.nbaFinal);
    broken.competitions[0]!.competitors = broken.competitions[0]!.competitors.filter((c) => c.homeAway === "home");
    expect(normalizeEvent("nba", broken)).toBeNull();
  });

  it("treats a non-numeric live score as null instead of NaN", () => {
    const odd: RawEspnEvent = structuredClone(ESPN_FIXTURES.nbaFinal);
    odd.competitions[0]!.competitors[0]!.score = "--";
    const game = normalizeEvent("nba", odd)!;
    expect([game.homeScore, game.awayScore]).toContain(null);
  });
});

describe("normalizeScoreboard", () => {
  it("keeps good events and counts skipped malformed ones", () => {
    const broken = { ...ESPN_FIXTURES.nbaFinal, competitions: [] };
    const { games, skipped } = normalizeScoreboard("nba", [ESPN_FIXTURES.nbaFinal, broken]);
    expect(games).toHaveLength(1);
    expect(skipped).toBe(1);
  });
});
