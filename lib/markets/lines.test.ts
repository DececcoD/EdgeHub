import { describe, expect, it } from "vitest";
import {
  LEGACY_MIXED_LINE_KEY,
  expectedPoint,
  formatSignedLine,
  lineIdentityFor,
  outcomeLabel,
  parseLineKey,
  quoteMatchesLine,
  requiredSides
} from "./lines";

const key = (t: Parameters<typeof lineIdentityFor>[0], side: string, point: number | null) => {
  const r = lineIdentityFor(t, side, point);
  return r.ok ? r.lineKey : `invalid: ${r.reason}`;
};

describe("lineIdentityFor", () => {
  it("normalizes a spread to the home line, whichever side the quote is for", () => {
    expect(key("spread", "home", -3.5)).toBe("home:-3.5");
    expect(key("spread", "away", 3.5)).toBe("home:-3.5");
    expect(key("spread", "home", 6.5)).toBe("home:+6.5");
    expect(key("spread", "away", -6.5)).toBe("home:+6.5");
  });

  it("treats a pick'em spread as 0, never -0", () => {
    expect(key("spread", "home", 0)).toBe("home:0");
    expect(key("spread", "away", -0)).toBe("home:0");
    expect(key("spread", "away", 0)).toBe("home:0");
  });

  it("keeps different and alternate lines apart", () => {
    expect(key("spread", "home", -3.5)).not.toBe(key("spread", "home", -4));
    expect(key("total", "over", 220.5)).not.toBe(key("total", "over", 221.5));
  });

  it("puts over and under of one total in the same market", () => {
    expect(key("total", "over", 47.5)).toBe("total:47.5");
    expect(key("total", "under", 47.5)).toBe("total:47.5");
  });

  it("rounds to the stored precision (2 decimals) so float noise can't split a market", () => {
    expect(key("total", "over", 47.5000000001)).toBe("total:47.5");
    expect(key("spread", "home", -3.4999999999)).toBe("home:-3.5");
  });

  it("keeps moneyline on the unchanged 'current' key", () => {
    expect(key("moneyline", "home", null)).toBe("current");
    expect(key("moneyline", "away", null)).toBe("current");
  });

  it("refuses quotes it can't place, rather than guessing", () => {
    expect(lineIdentityFor("spread", "home", null).ok).toBe(false);
    expect(lineIdentityFor("total", "over", undefined).ok).toBe(false);
    expect(lineIdentityFor("total", "over", Number.NaN).ok).toBe(false);
    expect(lineIdentityFor("total", "over", 0).ok).toBe(false);
    expect(lineIdentityFor("total", "home", 47.5).ok).toBe(false);
    expect(lineIdentityFor("spread", "over", -3).ok).toBe(false);
    expect(lineIdentityFor("moneyline", "over", null).ok).toBe(false);
  });
});

describe("parseLineKey", () => {
  it("round-trips every key lineIdentityFor produces", () => {
    for (const [t, side, point] of [
      ["spread", "home", -3.5],
      ["spread", "away", -7],
      ["spread", "home", 0],
      ["total", "over", 224.5],
      ["total", "under", 6]
    ] as const) {
      const id = lineIdentityFor(t, side, point);
      if (!id.ok) throw new Error(id.reason);
      expect(parseLineKey(t, id.lineKey)).toBe(id.line);
    }
  });

  it("returns undefined (not comparable) for the legacy mixed-line key and malformed keys", () => {
    expect(parseLineKey("spread", LEGACY_MIXED_LINE_KEY)).toBeUndefined();
    expect(parseLineKey("total", "current")).toBeUndefined();
    expect(parseLineKey("spread", null)).toBeUndefined();
    expect(parseLineKey("spread", "home:abc")).toBeUndefined();
    expect(parseLineKey("total", "total:-1")).toBeUndefined();
    expect(parseLineKey("spread", "total:47.5")).toBeUndefined();
  });

  it("returns null for moneyline", () => {
    expect(parseLineKey("moneyline", "current")).toBeNull();
  });
});

describe("quoteMatchesLine / expectedPoint", () => {
  it("expects the away side of a spread to mirror the home line", () => {
    expect(expectedPoint("spread", -3.5, "home")).toBe(-3.5);
    expect(expectedPoint("spread", -3.5, "away")).toBe(3.5);
    expect(quoteMatchesLine("spread", -3.5, "away", 3.5)).toBe(true);
    expect(quoteMatchesLine("spread", -3.5, "away", -3.5)).toBe(false);
  });

  it("rejects a quote on a different line", () => {
    expect(quoteMatchesLine("spread", -3.5, "home", -4)).toBe(false);
    expect(quoteMatchesLine("total", 220.5, "over", 221.5)).toBe(false);
  });

  it("rejects everything when the market's line is unknown, or the quote has no line", () => {
    expect(quoteMatchesLine("spread", undefined, "home", -3.5)).toBe(false);
    expect(quoteMatchesLine("total", 220.5, "over", null)).toBe(false);
  });

  it("always matches moneyline quotes", () => {
    expect(quoteMatchesLine("moneyline", null, "home", null)).toBe(true);
  });
});

describe("labels and sides", () => {
  it("labels outcomes with their line", () => {
    expect(outcomeLabel("spread", "home", -3.5, "Ravens")).toBe("Ravens -3.5");
    expect(outcomeLabel("spread", "away", -3.5, "Bills")).toBe("Bills +3.5");
    expect(outcomeLabel("total", "under", 47.5, "")).toBe("Under 47.5");
    expect(outcomeLabel("moneyline", "home", null, "Ravens")).toBe("Ravens");
    expect(formatSignedLine(0)).toBe("0");
  });

  it("requires both opposing sides", () => {
    expect(requiredSides("total")).toEqual(["over", "under"]);
    expect(requiredSides("spread")).toEqual(["home", "away"]);
    expect(requiredSides("moneyline")).toEqual(["home", "away"]);
  });
});
