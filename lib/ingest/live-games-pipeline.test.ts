/**
 * Only the network boundary (fetchScoreboard) is mocked - normalize and
 * identity logic run for real against a real ESPN fixture. Fake Prisma
 * follows lib/ingest/prediction-pipeline.test.ts's convention: it proves
 * the matching/write logic, not the real SQL (that's verified separately
 * against a real Postgres - see DECISIONS.md's 2026-12-05 note).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../providers/espn/client", () => ({ fetchScoreboard: vi.fn() }));

import { fetchScoreboard } from "../providers/espn/client";
import { ESPN_FIXTURES } from "../providers/espn/fixtures";
import { easternDateKey, ingestLiveGamesForLeague } from "./live-games-pipeline";

let seq = 0;
const id = (p: string) => `${p}_${++seq}`;

// ESPN fixture: Kansas City Chiefs @ Los Angeles Rams, 2026-12-04T01:15Z, final 17-10.
const KICKOFF = new Date("2026-12-04T01:15:00Z");

function makeFakePrisma(opts: { events?: { id: string; start: Date; home: string; away: string; status?: string; homeScore?: number | null; awayScore?: number | null }[] } = {}) {
  const teams = [
    { id: "team_lar", leagueId: "league_nfl", key: "LAR", name: "Rams", city: "Los Angeles" },
    { id: "team_kc", leagueId: "league_nfl", key: "KC", name: "Chiefs", city: "Kansas City" }
  ];
  const events = (opts.events ?? []).map((e) => ({
    id: e.id,
    leagueId: "league_nfl",
    canonicalStartAt: e.start,
    status: e.status ?? "scheduled",
    homeScore: e.homeScore ?? null,
    awayScore: e.awayScore ?? null,
    participants: [
      { teamId: e.home, side: "home" },
      { teamId: e.away, side: "away" }
    ]
  }));
  const state = {
    runs: [] as any[],
    health: null as any,
    sourceEntities: [] as any[],
    providerMappings: [] as any[],
    mappingExceptions: [] as any[],
    liveGameStates: new Map<string, any>(),
    events
  };
  const pick = ({ id, status, homeScore, awayScore, canonicalStartAt }: any) => ({ id, status, homeScore, awayScore, canonicalStartAt });

  const prisma = {
    provider: { findUnique: async () => ({ id: "prov_espn", key: "espn" }) },
    league: { findUnique: async ({ where }: any) => (where.key === "nfl" ? { id: "league_nfl", key: "nfl" } : null) },
    team: { findMany: async ({ where }: any) => teams.filter((t) => t.leagueId === where.leagueId) },
    providerHealth: {
      findUnique: async () => state.health,
      upsert: async ({ update, create }: any) => {
        state.health = { updatedAt: new Date(), ...(state.health ?? create), ...(state.health ? update : {}) };
        return state.health;
      }
    },
    ingestionRun: {
      create: async ({ data }: any) => {
        const row = { id: id("run"), ...data };
        state.runs.push(row);
        return row;
      },
      update: async ({ where, data }: any) => Object.assign(state.runs.find((r) => r.id === where.id), data)
    },
    sourceEntity: {
      findUnique: async ({ where }: any) => {
        const k = where.providerId_sourceKey_entityType;
        return state.sourceEntities.find((s) => s.providerId === k.providerId && s.sourceKey === k.sourceKey && s.entityType === k.entityType) ?? null;
      },
      create: async ({ data }: any) => {
        state.sourceEntities.push(data);
        return data;
      }
    },
    providerMapping: {
      findFirst: async ({ where }: any) => state.providerMappings.find((m) => m.providerId === where.providerId && m.sourceKey === where.sourceKey) ?? null,
      create: async ({ data }: any) => {
        state.providerMappings.push(data);
        return data;
      }
    },
    mappingException: {
      findFirst: async ({ where }: any) =>
        state.mappingExceptions.find((e) => e.providerId === where.providerId && e.entityType === where.entityType && e.sourceKey === where.sourceKey) ?? null,
      create: async ({ data }: any) => {
        state.mappingExceptions.push(data);
        return data;
      }
    },
    event: {
      findUnique: async ({ where }: any) => {
        const e = state.events.find((x) => x.id === where.id);
        return e ? pick(e) : null;
      },
      findMany: async ({ where }: any) => {
        const [homeCond, awayCond] = where.AND.map((c: any) => c.participants.some);
        return state.events
          .filter(
            (e) =>
              e.leagueId === where.leagueId &&
              e.canonicalStartAt >= where.canonicalStartAt.gte &&
              e.canonicalStartAt <= where.canonicalStartAt.lte &&
              e.participants.some((p) => p.teamId === homeCond.teamId && p.side === homeCond.side) &&
              e.participants.some((p) => p.teamId === awayCond.teamId && p.side === awayCond.side)
          )
          .map(pick);
      }
    },
    liveGameState: {
      upsert: async ({ where, update, create }: any) => {
        const row = state.liveGameStates.has(where.eventId) ? { ...state.liveGameStates.get(where.eventId), ...update } : create;
        state.liveGameStates.set(where.eventId, row);
        return row;
      }
    }
  };
  return { prisma: prisma as any, state };
}

afterEach(() => vi.mocked(fetchScoreboard).mockReset());

describe("easternDateKey", () => {
  it("uses the US Eastern calendar date, not UTC", () => {
    expect(easternDateKey(new Date("2026-12-05T06:00:00Z"))).toBe("20261205"); // 01:00 ET
    expect(easternDateKey(new Date("2026-12-05T03:00:00Z"))).toBe("20261204"); // 22:00 ET the night before
  });
});

describe("ingestLiveGamesForLeague", () => {
  it("fetches ESPN's default view plus today's dated view, and dedupes games present in both", async () => {
    vi.mocked(fetchScoreboard).mockResolvedValue({ events: [ESPN_FIXTURES.nflFinal] }); // same game returned by both calls
    const { prisma } = makeFakePrisma({ events: [{ id: "evt_1", start: KICKOFF, home: "team_lar", away: "team_kc" }] });

    const summary = await ingestLiveGamesForLeague(prisma, "nfl");

    expect(vi.mocked(fetchScoreboard).mock.calls).toEqual([["nfl"], ["nfl", { date: easternDateKey() }]]);
    expect(summary.gamesFetched).toBe(1);
  });

  it("attaches an ESPN game to the existing canonical Event and records its live state", async () => {
    vi.mocked(fetchScoreboard).mockResolvedValue({ events: [ESPN_FIXTURES.nflFinal] });
    const { prisma, state } = makeFakePrisma({ events: [{ id: "evt_1", start: new Date(KICKOFF.getTime() + 15 * 60_000), home: "team_lar", away: "team_kc" }] });

    const summary = await ingestLiveGamesForLeague(prisma, "nfl");

    expect(summary).toMatchObject({ gamesFetched: 1, gamesMatched: 1, gamesUnmatched: 0, resultDiscrepancies: 0, circuitBreakerOpen: false });
    const live = state.liveGameStates.get("evt_1");
    expect(live).toMatchObject({ eventId: "evt_1", state: "post", completed: true, homeScore: 10, awayScore: 17, venueName: "SoFi Stadium" });
    expect(state.sourceEntities).toHaveLength(1);
    expect(state.runs.at(-1).status).toBe("success");
  });

  it("is idempotent: a second run reuses the cached SourceEntity instead of re-matching", async () => {
    vi.mocked(fetchScoreboard).mockResolvedValue({ events: [ESPN_FIXTURES.nflFinal] });
    const { prisma, state } = makeFakePrisma({ events: [{ id: "evt_1", start: KICKOFF, home: "team_lar", away: "team_kc" }] });

    await ingestLiveGamesForLeague(prisma, "nfl");
    await ingestLiveGamesForLeague(prisma, "nfl");

    expect(state.sourceEntities).toHaveLength(1);
    expect(state.liveGameStates.size).toBe(1);
  });

  it("never creates an Event - a game the odds pipeline didn't ingest is just counted as unmatched", async () => {
    vi.mocked(fetchScoreboard).mockResolvedValue({ events: [ESPN_FIXTURES.nflFinal] });
    const { prisma, state } = makeFakePrisma();

    const summary = await ingestLiveGamesForLeague(prisma, "nfl");

    expect(summary.gamesUnmatched).toBe(1);
    expect(state.liveGameStates.size).toBe(0);
    expect(state.mappingExceptions).toHaveLength(0);
  });

  it("records a team MappingException for a team missing from the catalog, without guessing", async () => {
    vi.mocked(fetchScoreboard).mockResolvedValue({ events: [ESPN_FIXTURES.nflScheduled] }); // Lions @ Falcons - not in this fake catalog
    const { prisma, state } = makeFakePrisma();

    const summary = await ingestLiveGamesForLeague(prisma, "nfl");

    expect(summary.gamesUnmatched).toBe(1);
    expect(state.mappingExceptions.map((e) => e.entityType)).toEqual(["team", "team"]);
  });

  it("flags (but never overwrites) a final score that disagrees with the Odds API's result", async () => {
    vi.mocked(fetchScoreboard).mockResolvedValue({ events: [ESPN_FIXTURES.nflFinal] });
    const { prisma, state } = makeFakePrisma({
      events: [{ id: "evt_1", start: KICKOFF, home: "team_lar", away: "team_kc", status: "final", homeScore: 13, awayScore: 17 }]
    });

    const summary = await ingestLiveGamesForLeague(prisma, "nfl");

    expect(summary.resultDiscrepancies).toBe(1);
    expect(state.liveGameStates.get("evt_1").resultDiscrepancy).toBe(true);
    expect(state.events[0]).toMatchObject({ homeScore: 13, awayScore: 17 }); // untouched
  });

  it("does not flag a discrepancy when the scores agree", async () => {
    vi.mocked(fetchScoreboard).mockResolvedValue({ events: [ESPN_FIXTURES.nflFinal] });
    const { prisma, state } = makeFakePrisma({
      events: [{ id: "evt_1", start: KICKOFF, home: "team_lar", away: "team_kc", status: "final", homeScore: 10, awayScore: 17 }]
    });
    await ingestLiveGamesForLeague(prisma, "nfl");
    expect(state.liveGameStates.get("evt_1").resultDiscrepancy).toBe(false);
  });

  it("picks the clearly-closest event for a same-teams doubleheader, and refuses to guess otherwise", async () => {
    vi.mocked(fetchScoreboard).mockResolvedValue({ events: [ESPN_FIXTURES.nflFinal] });
    const closeAndFar = makeFakePrisma({
      events: [
        { id: "evt_close", start: KICKOFF, home: "team_lar", away: "team_kc" },
        { id: "evt_far", start: new Date(KICKOFF.getTime() + 5 * 3600_000), home: "team_lar", away: "team_kc" }
      ]
    });
    await ingestLiveGamesForLeague(closeAndFar.prisma, "nfl");
    expect([...closeAndFar.state.liveGameStates.keys()]).toEqual(["evt_close"]);

    const bothFar = makeFakePrisma({
      events: [
        { id: "evt_a", start: new Date(KICKOFF.getTime() - 4 * 3600_000), home: "team_lar", away: "team_kc" },
        { id: "evt_b", start: new Date(KICKOFF.getTime() + 4 * 3600_000), home: "team_lar", away: "team_kc" }
      ]
    });
    const summary = await ingestLiveGamesForLeague(bothFar.prisma, "nfl");
    expect(summary.gamesUnmatched).toBe(1);
    expect(bothFar.state.mappingExceptions.map((e) => e.entityType)).toEqual(["event"]);
  });

  it("marks the run failed and counts a circuit-breaker failure when ESPN errors", async () => {
    vi.mocked(fetchScoreboard).mockRejectedValue(new Error("boom"));
    const { prisma, state } = makeFakePrisma();

    await expect(ingestLiveGamesForLeague(prisma, "nfl")).rejects.toThrow("boom");
    expect(state.runs.at(-1).status).toBe("failed");
    expect(state.health.consecutiveFailures).toBe(1);
  });
});
