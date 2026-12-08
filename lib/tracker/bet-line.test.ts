import { describe, expect, it } from "vitest";
import { checkBetLine, formatBetLine, isSettleableLine, resolveLineResult } from "./bet-line";

describe("checkBetLine", () => {
  it("accepts a bet with no line for any market (settled by hand)", () => {
    for (const m of ["moneyline", "spread", "total"] as const) expect(checkBetLine(m, null, null)).toEqual({ ok: true, value: { side: null, line: null } });
  });

  it("accepts sides that fit the market and rejects the rest", () => {
    expect(checkBetLine("spread", "away", 3.5).ok).toBe(true);
    expect(checkBetLine("total", "under", 47.5).ok).toBe(true);
    expect(checkBetLine("moneyline", "home", null).ok).toBe(true);
    expect(checkBetLine("spread", "over", 3.5).ok).toBe(false);
    expect(checkBetLine("total", "home", 47.5).ok).toBe(false);
  });

  it("needs both side and line together on spreads and totals; no line on a moneyline", () => {
    expect(checkBetLine("spread", "home", null).ok).toBe(false);
    expect(checkBetLine("spread", null, -3.5).ok).toBe(false);
    expect(checkBetLine("moneyline", "home", -3.5).ok).toBe(false);
  });

  it("rejects non-positive totals, more than two decimals and absurd values", () => {
    expect(checkBetLine("total", "over", 0).ok).toBe(false);
    expect(checkBetLine("spread", "home", 3.555).ok).toBe(false);
    expect(checkBetLine("spread", "home", 5000).ok).toBe(false);
    expect(checkBetLine("spread", "home", -3.25).ok).toBe(true); // valid to record; just not auto-settled
  });
});

describe("resolveLineResult", () => {
  const score = { homeScore: 20, awayScore: 24 };
  it("returns null rather than guessing", () => {
    expect(resolveLineResult("spread", { side: null, line: 3.5 }, score)).toBeNull();
    expect(resolveLineResult("spread", { side: "away", line: 0.25 }, score)).toBeNull();
    expect(resolveLineResult("total", { side: "over", line: 40.5 }, { homeScore: null, awayScore: 3 })).toBeNull();
    expect(resolveLineResult("total", { side: "home", line: 40.5 }, score)).toBeNull();
  });

  it("handles a pick'em spread and a zero-zero total", () => {
    expect(resolveLineResult("spread", { side: "home", line: 0 }, { homeScore: 3, awayScore: 3 })).toBe("push");
    expect(resolveLineResult("total", { side: "under", line: 0.5 }, { homeScore: 0, awayScore: 0 })).toBe("won");
  });
});

describe("helpers", () => {
  it("isSettleableLine: whole and half points only", () => {
    expect([3, 3.5, -7, 0].every(isSettleableLine)).toBe(true);
    expect([3.25, -0.75].some(isSettleableLine)).toBe(false);
  });
  it("formatBetLine", () => {
    expect(formatBetLine("spread", 3.5)).toBe("+3.5");
    expect(formatBetLine("spread", -7)).toBe("-7");
    expect(formatBetLine("total", 47.5)).toBe("47.5");
    expect(formatBetLine("moneyline", null)).toBe("");
  });
});
