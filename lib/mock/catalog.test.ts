import { describe, expect, it } from "vitest";
import { LEAGUES, MOCK_SLATE_TEAM_KEYS, mockSlateTeams } from "./catalog";

const fullName = (t: { city: string; name: string }) => `${t.city} ${t.name}`.trim();

describe("team catalog", () => {
  it("holds full league rosters", () => {
    expect(Object.fromEntries(LEAGUES.map((l) => [l.key, l.teams.length]))).toEqual({ nfl: 32, nba: 30, mlb: 30, nhl: 32 });
  });

  it("has unique keys and unique full names (including aliases) within each league", () => {
    for (const league of LEAGUES) {
      const keys = league.teams.map((t) => t.key);
      expect(new Set(keys).size).toBe(keys.length);
      const names = league.teams.flatMap((t) => [fullName(t), ...(t.aliases ?? [])].map((n) => n.toLowerCase()));
      expect(new Set(names).size).toBe(names.length);
    }
  });

  it("uses the provider spellings verified live on 2026-12-05", () => {
    const find = (league: string, key: string) => LEAGUES.find((l) => l.key === league)!.teams.find((t) => t.key === key)!;
    expect(fullName(find("nhl", "COL"))).toBe("Colorado Avalanche");
    expect(fullName(find("nhl", "VGK"))).toBe("Vegas Golden Knights");
    expect(fullName(find("nba", "MIN"))).toBe("Minnesota Timberwolves");
    expect(fullName(find("mlb", "ATH"))).toBe("Athletics");
    expect(find("nba", "LAC").aliases).toContain("LA Clippers");
    expect(find("nhl", "STL").aliases).toContain("St Louis Blues");
    expect(find("nhl", "MTL").aliases).toContain("Montréal Canadiens");
  });

  it("keeps the mock slate on the original subset, in order", () => {
    for (const league of LEAGUES) {
      expect(mockSlateTeams(league).map((t) => t.key)).toEqual(MOCK_SLATE_TEAM_KEYS[league.key]);
    }
  });
});
