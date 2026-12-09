import { describe, expect, it } from "vitest";
import { describeDataStatus, formatAge, STALE_AFTER_MS, type LeagueFeed } from "./status";

const NOW = new Date("2026-12-09T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const feed = (leagueKey: LeagueFeed["leagueKey"], upcomingGames: number, lastFetchedAt: Date | null): LeagueFeed => ({ leagueKey, leagueName: leagueKey, upcomingGames, lastFetchedAt });

describe("describeDataStatus", () => {
  it("says nothing while every league with upcoming games has prices fetched within the stale limit", () => {
    expect(describeDataStatus({ providerDown: false, lastSuccessAt: ago(60_000), leagues: [feed("nfl", 12, ago(STALE_AFTER_MS))] }, NOW)).toEqual({ level: "ok" });
    // nothing upcoming: nothing to warn about
    expect(describeDataStatus({ providerDown: false, lastSuccessAt: null, leagues: [feed("mlb", 0, null)] }, NOW)).toEqual({ level: "ok" });
  });

  it("warns when any league's prices are older than the limit, listing each league that has games, oldest data included", () => {
    const s = describeDataStatus(
      { providerDown: false, lastSuccessAt: ago(60_000), leagues: [feed("nhl", 4, ago(3 * 86_400_000)), feed("nfl", 31, ago(60_000)), feed("mlb", 0, ago(9e9)), feed("nba", 2, null)] },
      NOW
    );
    expect(s.level).toBe("stale");
    if (s.level === "ok") throw new Error("unreachable");
    expect(s.headline).toBe("Prices aren't live.");
    expect(s.leagues).toEqual([
      { leagueKey: "nba", label: "NBA", age: "no prices yet", stale: true },
      { leagueKey: "nfl", label: "NFL", age: "1 min ago", stale: false },
      { leagueKey: "nhl", label: "NHL", age: "3 days ago", stale: true }
    ]);
    expect(s.detail).toContain("Check the price at the sportsbook");
  });

  it("an open circuit breaker wins over everything, even with fresh prices, and says when the last update was", () => {
    const s = describeDataStatus({ providerDown: true, lastSuccessAt: ago(2 * 3600_000), leagues: [feed("nfl", 3, ago(1000))] }, NOW);
    expect(s).toMatchObject({ level: "down", headline: "Our odds provider isn't responding." });
    if (s.level === "ok") throw new Error("unreachable");
    expect(s.detail).toContain("results for finished games may be late");
    expect(s.detail).toContain("Last successful update 2 h ago.");
    expect(describeDataStatus({ providerDown: true, lastSuccessAt: null, leagues: [] }, NOW).level).toBe("down");
  });

  it("a fetch time in the future (clock skew) reads as just now, not negative", () => {
    const s = describeDataStatus({ providerDown: false, lastSuccessAt: null, leagues: [feed("nfl", 1, new Date(NOW.getTime() + 5000)), feed("nba", 1, null)] }, NOW);
    if (s.level === "ok") throw new Error("expected a warning");
    expect(s.leagues.find((l) => l.leagueKey === "nfl")).toMatchObject({ age: "just now", stale: false });
  });
});

describe("formatAge", () => {
  it.each([
    [30_000, "just now"],
    [60_000, "1 min ago"],
    [59 * 60_000, "59 min ago"],
    [60 * 60_000, "1 h ago"],
    [47 * 3600_000, "47 h ago"],
    [48 * 3600_000, "2 days ago"]
  ])("%i ms -> %s", (ms, text) => expect(formatAge(ms)).toBe(text));
});
