import { describe, expect, it } from "vitest";
import { chooseClosingPrice, type ClosingCandidate, type ClvBet } from "./capture";

const START = "2026-12-07T01:00:00.000Z";
const AFTER = new Date("2026-12-07T01:20:00.000Z"); // 20 min after the start: due
const at = (minBeforeStart: number) => new Date(new Date(START).getTime() - minBeforeStart * 60_000).toISOString();

const ml: ClvBet = { marketType: "moneyline", sportsbookKey: "fanduel", selectionLabel: "Boston Celtics", side: null, line: null, placedAt: at(600) };
const spread: ClvBet = { marketType: "spread", sportsbookKey: "draftkings", selectionLabel: "Memphis Grizzlies -4.5", side: "away", line: -4.5, placedAt: at(600) };
const total: ClvBet = { marketType: "total", sportsbookKey: "betmgm", selectionLabel: "Over 200.5", side: "over", line: 200.5, placedAt: at(600) };

let n = 0;
const snap = (side: string, label: string, decimalOdds: number, minBefore: number, point: number | null = null): ClosingCandidate => ({
  id: `s${++n}`,
  side,
  outcomeLabel: label,
  point,
  decimalOdds,
  observedAt: at(minBefore)
});

describe("chooseClosingPrice", () => {
  it("captures the last pre-start price for the bet's side; later and other-side quotes are ignored", () => {
    const c = [
      snap("home", "Boston Celtics", 1.8, 120),
      snap("home", "Boston Celtics", 1.75, 10),
      snap("away", "Denver Nuggets", 2.1, 5),
      snap("home", "Boston Celtics", 1.5, -30) // live, after the start
    ];
    expect(chooseClosingPrice(ml, START, c, AFTER)).toEqual({ kind: "captured", decimalOdds: 1.75, snapshotId: c[1]!.id, observedAt: at(10) });
  });

  it("a moneyline bet without a side is matched by its exact label; an unmatched or ambiguous label is unavailable", () => {
    const c = [snap("home", "Boston Celtics", 1.75, 10), snap("away", "Denver Nuggets", 2.1, 10)];
    expect(chooseClosingPrice({ ...ml, selectionLabel: "boston celtics" }, START, c, AFTER)).toMatchObject({ kind: "captured", decimalOdds: 1.75 });
    expect(chooseClosingPrice({ ...ml, selectionLabel: "Celtics" }, START, c, AFTER)).toMatchObject({ kind: "unavailable", reason: expect.stringContaining("which side") });
  });

  it("spread and total: captured only when the book closed at the bet's own line", () => {
    const same = [snap("away", "Memphis Grizzlies -4.5", 1.91, 8, -4.5), snap("home", "Portland +4.5", 1.91, 8, 4.5)];
    expect(chooseClosingPrice(spread, START, same, AFTER)).toMatchObject({ kind: "captured", decimalOdds: 1.91 });
    const moved = [snap("away", "Memphis Grizzlies -4.5", 1.91, 300, -4.5), snap("away", "Memphis Grizzlies -6", 1.95, 8, -6)];
    expect(chooseClosingPrice(spread, START, moved, AFTER)).toEqual({
      kind: "unavailable",
      reason: "The line moved: DraftKings closed at -6, the bet was at -4.5. Prices at different lines aren't comparable."
    });
    expect(chooseClosingPrice(total, START, [snap("over", "Over 200.5", 1.87, 30, 200.5), snap("under", "Under 200.5", 1.95, 30, 200.5)], AFTER)).toMatchObject({ kind: "captured", decimalOdds: 1.87 });
    expect(chooseClosingPrice(total, START, [snap("over", "Over 203", 1.9, 30, 203)], AFTER)).toMatchObject({ reason: expect.stringContaining("closed at 203, the bet was at 200.5") });
  });

  it("the last price must be within 60 minutes of the start", () => {
    expect(chooseClosingPrice(ml, START, [snap("home", "Boston Celtics", 1.75, 60)], AFTER)).toMatchObject({ kind: "captured" });
    expect(chooseClosingPrice(ml, START, [snap("home", "Boston Celtics", 1.75, 61)], AFTER)).toEqual({
      kind: "unavailable",
      reason: "Our last FanDuel price was 61 minutes before the start, too early to count as the closing line."
    });
    expect(chooseClosingPrice(ml, START, [snap("home", "Boston Celtics", 1.75, 18 * 60)], AFTER)).toMatchObject({ reason: expect.stringContaining("18 hours before the start") });
  });

  it("is not decided until 15 minutes after the start", () => {
    expect(chooseClosingPrice(ml, START, [], new Date("2026-12-07T01:14:00.000Z"))).toEqual({ kind: "not_yet" });
    expect(chooseClosingPrice(ml, START, [], new Date("2026-12-06T20:00:00.000Z"))).toEqual({ kind: "not_yet" });
  });

  it("is unavailable, with a reason, when there is nothing fair to compare", () => {
    const reason = (bet: ClvBet, start: string | null, c: ClosingCandidate[] = []) => {
      const r = chooseClosingPrice(bet, start, c, AFTER);
      return r.kind === "unavailable" ? r.reason : r.kind;
    };
    expect(reason(ml, null)).toContain("Not linked to a game");
    expect(reason({ ...ml, placedAt: at(-5) }, START)).toContain("Placed after the game started");
    expect(reason({ ...spread, side: null, line: null }, START)).toContain("No spread line was recorded");
    expect(reason(ml, START)).toBe("We have no FanDuel price for this game before the start.");
    expect(reason(ml, START, [snap("home", "Boston Celtics", 1.5, -30)])).toBe("We have no FanDuel price for this game before the start."); // only live quotes
    expect(reason(spread, START, [snap("home", "Portland +4.5", 1.9, 10, 4.5)])).toBe("We have no DraftKings price for this side before the start.");
  });
});
