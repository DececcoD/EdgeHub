import { describe, expect, it } from "vitest";
import { americanToDecimal, decimalToImpliedProbability } from "../calc/odds";
import { deVigProportional } from "../calc/devig";
import type { FreshnessState } from "../calc/freshness";
import type { BookQuote, SportsbookKey } from "../types";
import { activeQuoteKeys, computeOutcomeViews, type OutcomeInput } from "./outcome-views";

const BOOKS: SportsbookKey[] = ["fanduel", "draftkings", "betmgm", "caesars"];
const NOW = "2026-12-05T23:00:00.000Z";

function q(book: SportsbookKey, american: number, point: number | null, freshness: FreshnessState = "current"): BookQuote {
  return { sportsbookKey: book, sportsbookName: book, americanOdds: american, decimalOdds: americanToDecimal(american), point, observedAt: NOW, freshness };
}

function spread(line: number, home: BookQuote[], away: BookQuote[]): OutcomeInput[] {
  return [
    { outcomeId: "home", label: "Home", side: "home", quotes: home },
    { outcomeId: "away", label: "Away", side: "away", quotes: away }
  ];
}

describe("computeOutcomeViews - line equivalence (M03.01)", () => {
  it("multiple books on the identical line: all quotes count, consensus uses every book", () => {
    const { outcomes, excludedQuotes } = computeOutcomeViews({
      marketType: "spread",
      line: -3.5,
      books: BOOKS,
      outcomes: spread(-3.5, [q("fanduel", -110, -3.5), q("draftkings", -105, -3.5), q("betmgm", -112, -3.5)], [
        q("fanduel", -110, 3.5),
        q("draftkings", -115, 3.5),
        q("betmgm", -108, 3.5)
      ])
    });
    expect(excludedQuotes).toBe(0);
    const home = outcomes.find((o) => o.side === "home")!;
    expect(home.quotes).toHaveLength(3);
    expect(home.consensus?.eligibleBooks).toBe(3);
    expect(home.bestQuote?.sportsbookKey).toBe("draftkings");
    expect(home.point).toBe(-3.5);
    expect(outcomes.find((o) => o.side === "away")!.point).toBe(3.5);
    expect(home.dataQuality).toBe("complete");
  });

  it("books on different lines: off-line quotes are dropped - never best price, never in consensus", () => {
    // DraftKings is at -4.5 / +4.5 with a much better-looking price; before
    // the fix it would have been picked as "best" for the -3.5 market.
    const { outcomes, excludedQuotes } = computeOutcomeViews({
      marketType: "spread",
      line: -3.5,
      books: BOOKS,
      outcomes: spread(-3.5, [q("fanduel", -110, -3.5), q("betmgm", -112, -3.5), q("draftkings", +150, -4.5)], [
        q("fanduel", -110, 3.5),
        q("betmgm", -108, 3.5),
        q("draftkings", -190, 4.5)
      ])
    });
    expect(excludedQuotes).toBe(2);
    const home = outcomes.find((o) => o.side === "home")!;
    expect(home.quotes.map((x) => x.sportsbookKey).sort()).toEqual(["betmgm", "fanduel"]);
    expect(home.bestQuote?.sportsbookKey).toBe("fanduel");
    expect(home.consensus?.eligibleBooks).toBe(2);

    // Edge and EV are computed from same-line numbers only.
    const fair = (book: [number, number]) => deVigProportional(book.map((a) => decimalToImpliedProbability(americanToDecimal(a)))).probabilities[0]!;
    const expectedConsensus = (fair([-110, -110]) + fair([-112, -108])) / 2;
    expect(home.consensus!.probability).toBeCloseTo(expectedConsensus, 12);
    expect(home.edgePp).toBeCloseTo((expectedConsensus - decimalToImpliedProbability(americanToDecimal(-110))) * 100, 9);
  });

  it("normalizes a positive home spread: the away side must be the mirror (-x)", () => {
    const { outcomes, excludedQuotes } = computeOutcomeViews({
      marketType: "spread",
      line: 6.5,
      books: BOOKS,
      outcomes: spread(6.5, [q("fanduel", -110, 6.5), q("betmgm", -110, 6.5)], [q("fanduel", -110, -6.5), q("betmgm", -110, 6.5) /* wrong sign */])
    });
    expect(excludedQuotes).toBe(1);
    expect(outcomes.find((o) => o.side === "away")!.quotes).toHaveLength(1);
  });

  it("totals: only quotes on this total count; an alternate total is excluded", () => {
    const { outcomes, excludedQuotes } = computeOutcomeViews({
      marketType: "total",
      line: 220.5,
      books: BOOKS,
      outcomes: [
        { outcomeId: "o", label: "Over 220.5", side: "over", quotes: [q("fanduel", -110, 220.5), q("betmgm", -105, 220.5), q("caesars", +120, 221.5)] },
        { outcomeId: "u", label: "Under 220.5", side: "under", quotes: [q("fanduel", -110, 220.5), q("betmgm", -115, 220.5), q("caesars", -140, 221.5)] }
      ]
    });
    expect(excludedQuotes).toBe(2);
    expect(outcomes[0]!.bestQuote?.sportsbookKey).toBe("betmgm");
    expect(outcomes[0]!.consensus?.eligibleBooks).toBe(2);
  });

  it("missing opposing outcome: no de-vig (it would be a bogus 100%), no edge, never complete", () => {
    const { outcomes } = computeOutcomeViews({
      marketType: "spread",
      line: -3.5,
      books: BOOKS,
      outcomes: [{ outcomeId: "home", label: "Home", side: "home", quotes: [q("fanduel", -110, -3.5), q("betmgm", -112, -3.5)] }]
    });
    expect(outcomes[0]!.consensus).toBeNull();
    expect(outcomes[0]!.edgePp).toBeNull();
    expect(outcomes[0]!.ev).toBeNull();
    expect(outcomes[0]!.dataQuality).toBe("partial");
    expect(outcomes[0]!.bestQuote?.sportsbookKey).toBe("fanduel"); // the price is still displayed, just not ranked
  });

  it("a book quoting only one side of the line is left out of consensus", () => {
    const { outcomes } = computeOutcomeViews({
      marketType: "spread",
      line: -3.5,
      books: BOOKS,
      outcomes: spread(-3.5, [q("fanduel", -110, -3.5), q("betmgm", -112, -3.5), q("caesars", -110, -3.5)], [q("fanduel", -110, 3.5), q("betmgm", -108, 3.5)])
    });
    expect(outcomes[0]!.consensus?.eligibleBooks).toBe(2);
  });

  it("stale quotes are shown but excluded from best price and consensus", () => {
    const { outcomes } = computeOutcomeViews({
      marketType: "spread",
      line: -3.5,
      books: BOOKS,
      outcomes: spread(-3.5, [q("fanduel", -110, -3.5), q("betmgm", -112, -3.5), q("caesars", +200, -3.5, "stale")], [
        q("fanduel", -110, 3.5),
        q("betmgm", -108, 3.5),
        q("caesars", -300, 3.5, "stale")
      ])
    });
    const home = outcomes[0]!;
    expect(home.quotes).toHaveLength(3);
    expect(home.bestQuote?.sportsbookKey).not.toBe("caesars");
    expect(home.consensus?.eligibleBooks).toBe(2);
  });

  it("all quotes stale: dataQuality stale, nothing ranked", () => {
    const { outcomes } = computeOutcomeViews({
      marketType: "total",
      line: 8.5,
      books: BOOKS,
      outcomes: [
        { outcomeId: "o", label: "Over 8.5", side: "over", quotes: [q("fanduel", -110, 8.5, "stale")] },
        { outcomeId: "u", label: "Under 8.5", side: "under", quotes: [q("fanduel", -110, 8.5, "stale")] }
      ]
    });
    expect(outcomes.every((o) => o.dataQuality === "stale" && o.bestQuote === null && o.edgePp === null)).toBe(true);
  });

  it("invalid comparison: a market with an unknown line (legacy mixed-line market) compares nothing", () => {
    const { outcomes, excludedQuotes } = computeOutcomeViews({
      marketType: "spread",
      line: undefined,
      books: BOOKS,
      outcomes: spread(-3.5, [q("fanduel", -110, -3.5), q("betmgm", -112, -4)], [q("fanduel", -110, 3.5), q("betmgm", -108, 4)])
    });
    expect(excludedQuotes).toBe(4);
    expect(outcomes.every((o) => o.dataQuality === "unavailable" && o.consensus === null && o.edgePp === null && o.point === null)).toBe(true);
  });

  it("moneyline is unchanged: quotes without a point all count", () => {
    const { outcomes, excludedQuotes } = computeOutcomeViews({
      marketType: "moneyline",
      line: null,
      books: BOOKS,
      outcomes: [
        { outcomeId: "h", label: "Ravens", side: "home", quotes: [q("fanduel", -150, null), q("betmgm", -145, null)] },
        { outcomeId: "a", label: "Bills", side: "away", quotes: [q("fanduel", +130, null), q("betmgm", +125, null)] }
      ]
    });
    expect(excludedQuotes).toBe(0);
    expect(outcomes[0]!.consensus?.eligibleBooks).toBe(2);
    expect(outcomes[0]!.bestQuote?.sportsbookKey).toBe("betmgm");
    expect(outcomes[0]!.point).toBeNull();
    expect(outcomes[0]!.dataQuality).toBe("complete");
  });

  it("an outcome with no quotes at all is unavailable", () => {
    const { outcomes } = computeOutcomeViews({ marketType: "moneyline", line: null, books: BOOKS, outcomes: spread(0, [], []) });
    expect(outcomes.every((o) => o.dataQuality === "unavailable")).toBe(true);
  });
});

describe("activeQuoteKeys - superseded lines", () => {
  const t = (iso: string) => new Date(iso);
  it("keeps only each book's most recent fetch for an event + market type", () => {
    const keys = activeQuoteKeys([
      // FanDuel moved from -3.5 (older fetch) to -4 (newer fetch)
      { eventId: "e1", marketType: "spread", outcomeId: "m35_home", sportsbookKey: "fanduel", fetchedAt: t("2026-12-05T20:00:00Z") },
      { eventId: "e1", marketType: "spread", outcomeId: "m4_home", sportsbookKey: "fanduel", fetchedAt: t("2026-12-05T20:10:00Z") },
      // BetMGM still on -3.5 in its latest fetch
      { eventId: "e1", marketType: "spread", outcomeId: "m35_home", sportsbookKey: "betmgm", fetchedAt: t("2026-12-05T20:10:00Z") }
    ]);
    expect(keys.has("m35_home|fanduel")).toBe(false);
    expect(keys.has("m4_home|fanduel")).toBe(true);
    expect(keys.has("m35_home|betmgm")).toBe(true);
  });

  it("keeps several lines from the same fetch (alternate lines), and treats events and market types separately", () => {
    const at = t("2026-12-05T20:10:00Z");
    const keys = activeQuoteKeys([
      { eventId: "e1", marketType: "total", outcomeId: "t220_over", sportsbookKey: "fanduel", fetchedAt: at },
      { eventId: "e1", marketType: "total", outcomeId: "t221_over", sportsbookKey: "fanduel", fetchedAt: at },
      { eventId: "e1", marketType: "spread", outcomeId: "s_home", sportsbookKey: "fanduel", fetchedAt: t("2026-12-05T19:00:00Z") },
      { eventId: "e2", marketType: "total", outcomeId: "e2_over", sportsbookKey: "fanduel", fetchedAt: t("2026-12-05T18:00:00Z") }
    ]);
    expect([...keys].sort()).toEqual(["e2_over|fanduel", "s_home|fanduel", "t220_over|fanduel", "t221_over|fanduel"]);
  });
});
