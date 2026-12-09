/**
 * Real-mode read path (lib/db/queries.ts) with line equivalence (M03.01),
 * driven by a fake Prisma returning rows in the exact shape
 * `prisma.market.findMany({ include: marketInclude })` returns. Also checks
 * that the mock store obeys the same identity rules (mock vs real consistency).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { americanToDecimal } from "../calc/odds";

const state = vi.hoisted(() => ({ rows: [] as any[] }));
vi.mock("./prisma", () => ({ prisma: { market: { findMany: async () => state.rows }, providerHealth: { findFirst: async () => null } } })); // no health row: the provider counts as up

import { findOutcome, getAllMarketViewsWithScores, getMarketById, listOpportunities } from "./queries";
import { computeOutcomeViews } from "../markets/outcome-views";
import { lineIdentityFor, parseLineKey, quoteMatchesLine } from "../markets/lines";
import * as mock from "../mock/store";

const now = Date.now();
const recent = (secondsAgo: number) => new Date(now - secondsAgo * 1000);
const BOOK_NAMES: Record<string, string> = { fanduel: "FanDuel", draftkings: "DraftKings", betmgm: "BetMGM", caesars: "Caesars" };

function currentOdds(book: string, american: number, point: number | null, fetchedSecondsAgo = 5) {
  return {
    sportsbook: { key: book, name: BOOK_NAMES[book] },
    snapshot: {
      americanOdds: american,
      decimalOdds: americanToDecimal(american),
      point,
      observedAt: recent(fetchedSecondsAgo),
      fetchedAt: recent(fetchedSecondsAgo)
    }
  };
}

const event = {
  id: "evt1",
  canonicalStartAt: new Date(now + 3600_000),
  status: "scheduled",
  homeScore: null,
  awayScore: null,
  liveState: null,
  league: { key: "nba" },
  participants: [
    { side: "home", team: { key: "BOS", name: "Celtics", city: "Boston" } },
    { side: "away", team: { key: "NYK", name: "Knicks", city: "New York" } }
  ]
};

function market(id: string, marketType: string, lineKey: string, outcomes: { id: string; side: string; label: string; odds: any[] }[]) {
  return {
    id,
    eventId: event.id,
    marketType,
    lineKey,
    rulesVersion: "v1",
    event,
    outcomes: outcomes.map((o) => ({ id: o.id, side: o.side, label: o.label, currentOdds: o.odds }))
  };
}

beforeEach(() => {
  state.rows = [];
});

describe("real read path - line equivalence", () => {
  it("compares only same-line quotes, and hides a line no book offers any more", async () => {
    state.rows = [
      // -3.5: FanDuel and BetMGM's latest fetch. DraftKings was here earlier, then moved to -4.
      market("m35", "spread", "home:-3.5", [
        { id: "m35h", side: "home", label: "Celtics -3.5", odds: [currentOdds("fanduel", -110, -3.5), currentOdds("betmgm", -112, -3.5), currentOdds("draftkings", +140, -3.5, 300)] },
        { id: "m35a", side: "away", label: "Knicks +3.5", odds: [currentOdds("fanduel", -110, 3.5), currentOdds("betmgm", -108, 3.5), currentOdds("draftkings", -180, 3.5, 300)] }
      ]),
      market("m4", "spread", "home:-4", [
        { id: "m4h", side: "home", label: "Celtics -4", odds: [currentOdds("draftkings", -105, -4)] },
        { id: "m4a", side: "away", label: "Knicks +4", odds: [currentOdds("draftkings", -115, 4)] }
      ]),
      // -5: every book that offered it has moved on (only superseded quotes left)
      market("m5", "spread", "home:-5", [
        { id: "m5h", side: "home", label: "Celtics -5", odds: [currentOdds("caesars", +100, -5, 600)] },
        { id: "m5a", side: "away", label: "Knicks +5", odds: [currentOdds("caesars", -120, 5, 600)] }
      ]),
      market("m35c", "spread", "home:-3.5-unused", []), // malformed key: never listed
      // Caesars' latest spread line is -3.5 too (from a different fetch time than above, still its newest).
      market("ml", "moneyline", "current", [
        { id: "mlh", side: "home", label: "Celtics", odds: [currentOdds("fanduel", -150, null), currentOdds("betmgm", -145, null)] },
        { id: "mla", side: "away", label: "Knicks", odds: [currentOdds("fanduel", +130, null), currentOdds("betmgm", +125, null)] }
      ])
    ];
    // Caesars moved from -5 to -3.5
    state.rows[0].outcomes[0].currentOdds.push(currentOdds("caesars", -115, -3.5, 5));
    state.rows[0].outcomes[1].currentOdds.push(currentOdds("caesars", -105, 3.5, 5));

    const views = await getAllMarketViewsWithScores();
    expect(views.map((v) => v.marketId).sort()).toEqual(["m35", "m4", "ml"]);

    const m35 = views.find((v) => v.marketId === "m35")!;
    expect(m35.line).toBe(-3.5);
    const home = m35.outcomes.find((o) => o.side === "home")!;
    // DraftKings' superseded +140 is gone - it is not "best price" for -3.5.
    expect(home.quotes.map((q) => q.sportsbookKey).sort()).toEqual(["betmgm", "caesars", "fanduel"]);
    expect(home.bestQuote?.sportsbookKey).toBe("fanduel");
    expect(home.consensus?.eligibleBooks).toBe(3);
    expect(home.point).toBe(-3.5);
    expect(m35.outcomes.find((o) => o.side === "away")!.point).toBe(3.5);

    // -4 has one book: shown, but no consensus, so never ranked.
    const m4 = views.find((v) => v.marketId === "m4")!;
    expect(m4.outcomes.every((o) => o.consensus === null && o.dataQuality === "partial")).toBe(true);

    const opportunities = await listOpportunities();
    expect(opportunities.every((r) => r.marketId === "m35" || r.marketId === "ml")).toBe(true);
    for (const r of opportunities.filter((r) => r.marketId === "m35")) expect(r.point).not.toBeNull();
  });

  it("drops a misfiled quote whose point isn't the market's line", async () => {
    state.rows = [
      market("t", "total", "total:220.5", [
        { id: "to", side: "over", label: "Over 220.5", odds: [currentOdds("fanduel", -110, 220.5), currentOdds("betmgm", -105, 220.5), currentOdds("caesars", +130, 221.5)] },
        { id: "tu", side: "under", label: "Under 220.5", odds: [currentOdds("fanduel", -110, 220.5), currentOdds("betmgm", -115, 220.5), currentOdds("caesars", -150, 221.5)] }
      ])
    ];
    const [view] = await getAllMarketViewsWithScores();
    const over = view!.outcomes.find((o) => o.side === "over")!;
    expect(over.quotes.map((q) => q.point)).toEqual([220.5, 220.5]);
    expect(over.bestQuote?.sportsbookKey).toBe("betmgm");
  });

  it("hides legacy mixed-line markets from listings and rankings, but still resolves them by ID (no 404 for old links)", async () => {
    state.rows = [
      market("legacy", "spread", "legacy-mixed-lines", [
        { id: "lh", side: "home", label: "Celtics (spread)", odds: [currentOdds("fanduel", -110, -3.5), currentOdds("betmgm", +150, -4.5)] },
        { id: "la", side: "away", label: "Knicks (spread)", odds: [currentOdds("fanduel", -110, 3.5), currentOdds("betmgm", -190, 4.5)] }
      ])
    ];
    expect(await getAllMarketViewsWithScores()).toHaveLength(0);
    expect(await listOpportunities()).toHaveLength(0);
    const byId = await getMarketById("legacy");
    expect(byId?.outcomes.every((o) => o.dataQuality === "unavailable" && o.edgePp === null)).toBe(true);
    expect((await findOutcome("lh"))?.outcome.bestQuote).toBeNull();
  });

  it("moneyline behaves as before", async () => {
    state.rows = [
      market("ml", "moneyline", "current", [
        { id: "mlh", side: "home", label: "Celtics", odds: [currentOdds("fanduel", -150, null), currentOdds("betmgm", -145, null)] },
        { id: "mla", side: "away", label: "Knicks", odds: [currentOdds("fanduel", +130, null), currentOdds("betmgm", +125, null)] }
      ])
    ];
    const [view] = await getAllMarketViewsWithScores();
    expect(view!.line).toBeNull();
    expect(view!.outcomes[0]!.consensus?.eligibleBooks).toBe(2);
    expect(view!.outcomes[0]!.dataQuality).toBe("complete");
    expect(view!.outcomes[0]!.score).not.toBeNull();
  });
});

describe("real mode never invents a venue (sprint stage 5, audit §7 #13)", () => {
  it("venue is null, not a made-up \"<city> Arena\", when no source has reported one", async () => {
    state.rows = [
      market("ml", "moneyline", "current", [
        { id: "mlh", side: "home", label: "Celtics", odds: [currentOdds("fanduel", -150, null), currentOdds("betmgm", -145, null)] },
        { id: "mla", side: "away", label: "Knicks", odds: [currentOdds("fanduel", +130, null), currentOdds("betmgm", +125, null)] }
      ])
    ];
    const [view] = await getAllMarketViewsWithScores();
    expect(view!.event.venue).toBeNull();
  });
});

describe("mock store follows the same identity rules as real mode", () => {
  const views = mock.listMarkets();

  it("every mock spread/total market has a valid line, and every quote is on it", () => {
    for (const v of views) {
      if (v.marketType === "moneyline") {
        expect(v.line).toBeNull();
        continue;
      }
      expect(v.line).not.toBeNull();
      for (const o of v.outcomes) {
        for (const q of o.quotes) expect(quoteMatchesLine(v.marketType, v.line, o.side, q.point)).toBe(true);
      }
    }
  });

  it("the mock line round-trips through the same key real ingestion writes", () => {
    for (const v of views.filter((v) => v.marketType !== "moneyline")) {
      const home = v.outcomes.find((o) => o.side === "home" || o.side === "over")!;
      const id = lineIdentityFor(v.marketType, home.side, home.point);
      if (!id.ok) throw new Error(id.reason);
      expect(parseLineKey(v.marketType, id.lineKey)).toBe(v.line);
    }
  });

  it("feeding a mock market's quotes through the shared calculation reproduces the mock view exactly", () => {
    for (const v of views.slice(0, 30)) {
      const { outcomes } = computeOutcomeViews({
        marketType: v.marketType,
        line: v.line,
        books: ["fanduel", "draftkings", "betmgm", "caesars"],
        outcomes: v.outcomes.map((o) => ({ outcomeId: o.outcomeId, label: o.label, side: o.side, quotes: o.quotes }))
      });
      outcomes.forEach((o, i) => {
        const original = v.outcomes[i]!;
        expect(o.edgePp).toBe(original.edgePp);
        expect(o.ev).toBe(original.ev);
        expect(o.bestQuote).toEqual(original.bestQuote);
        expect(o.consensus).toEqual(original.consensus);
        expect(o.dataQuality).toBe(original.dataQuality);
      });
    }
  });
});
