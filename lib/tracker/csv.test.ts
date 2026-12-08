import { describe, expect, it } from "vitest";
import { betsToCsv, validateCsv } from "./csv";
import type { TrackedBet } from "../types";

const HEADER = "eventLabel,leagueKey,marketType,selectionLabel,sportsbookKey,placedAt,oddsAmerican,stakeAmount,notes";

describe("CSV import validation (TRK-06)", () => {
  it("accepts well-formed rows", () => {
    const csv = `${HEADER}\nRavens @ Bills,nfl,moneyline,Ravens,draftkings,2026-09-01T00:00:00Z,145,25,`;
    const result = validateCsv(csv);
    expect(result.valid).toHaveLength(1);
    expect(result.rejected).toHaveLength(0);
  });

  it("rejects invalid rows without dropping valid rows elsewhere in the file", () => {
    const csv = [
      HEADER,
      "Ravens @ Bills,nfl,moneyline,Ravens,draftkings,2026-09-01T00:00:00Z,145,25,",
      "Bad League,zzz,moneyline,Ravens,draftkings,2026-09-01T00:00:00Z,145,25,",
      "Bad Odds,nfl,moneyline,Ravens,draftkings,2026-09-01T00:00:00Z,0,25,",
      "Celtics @ Nuggets,nba,spread,Celtics -3.5,fanduel,2026-09-02T00:00:00Z,-108,40,"
    ].join("\n");

    const result = validateCsv(csv);
    expect(result.valid).toHaveLength(2);
    expect(result.rejected).toHaveLength(2);
    expect(result.rejected[0]!.reason).toMatch(/leagueKey/);
    expect(result.rejected[1]!.reason).toMatch(/oddsAmerican/);
    // Rejected rows carry their original line and row number for the report.
    expect(result.rejected[0]!.rowNumber).toBe(3);
  });

  it("files without side and line columns still import, with no line recorded", () => {
    const result = validateCsv(`${HEADER}\nCeltics @ Nuggets,nba,spread,Celtics -3.5,fanduel,2026-09-02T00:00:00Z,-108,40,`);
    expect(result.valid[0]).toMatchObject({ side: null, line: null });
  });

  it("reads optional side and line, and rejects rows where they don't fit the market", () => {
    const H = `${HEADER},side,line`;
    const result = validateCsv(
      [
        H,
        "Celtics @ Nuggets,nba,spread,Celtics +3.5,fanduel,2026-09-02T00:00:00Z,-108,40,,away,3.5",
        "Celtics @ Nuggets,nba,total,Over 224.5,fanduel,2026-09-02T00:00:00Z,-110,20,,OVER,224.5",
        "Celtics @ Nuggets,nba,total,Over 224.5,fanduel,2026-09-02T00:00:00Z,-110,20,,home,224.5",
        "Celtics @ Nuggets,nba,spread,Celtics +3.5,fanduel,2026-09-02T00:00:00Z,-108,40,,away,",
        "Celtics @ Nuggets,nba,spread,Celtics +3.5,fanduel,2026-09-02T00:00:00Z,-108,40,,sideways,3.5",
        "Celtics @ Nuggets,nba,spread,Celtics +3.5,fanduel,2026-09-02T00:00:00Z,-108,40,,away,abc"
      ].join("\n")
    );
    expect(result.valid.map((r) => [r.side, r.line])).toEqual([["away", 3.5], ["over", 224.5]]);
    expect(result.rejected.map((r) => r.rowNumber)).toEqual([4, 5, 6, 7]);
    expect(result.rejected[3]!.reason).toMatch(/Invalid line/);
  });

  it("export includes side and line, and the export imports back with them", () => {
    const bet = {
      eventLabel: "Celtics @ Nuggets", leagueKey: "nba", marketType: "spread", selectionLabel: "Celtics +3.5", sportsbookKey: "fanduel",
      placedAt: "2026-09-02T00:00:00.000Z", oddsAmerican: -108, stakeAmount: 40, status: "open", netProfit: 0, returnedAmount: 0,
      closingDecimalOdds: null, notes: "", side: "away", line: 3.5
    } as unknown as TrackedBet;
    const csv = betsToCsv([bet]);
    expect(csv.split("\n")[0]!.endsWith(",side,line")).toBe(true);
    expect(validateCsv(csv).valid[0]).toMatchObject({ side: "away", line: 3.5 });
  });
});
