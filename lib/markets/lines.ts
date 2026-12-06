/**
 * Market line identity (M03.01) - the single definition, shared by real
 * ingestion (lib/ingest/identity.ts), the real read path (lib/db/queries.ts),
 * the mock store (lib/mock/store.ts) and the historical migration
 * (lib/markets/line-migration.ts), so both data modes follow the same rules.
 *
 * Rule: a spread or total market is ONE line. "Home -3.5 / Away +3.5" and
 * "Home -4 / Away +4" are different markets; so are "Over 220.5" and
 * "Over 221.5". Before this existed, every line for an event shared one
 * market (lineKey "current"), and consensus, best price, edge and EV mixed
 * quotes from different lines - see DECISIONS.md "Market line identity".
 *
 * Keys:
 *  - moneyline: "current" (unchanged from before, so existing moneyline
 *    markets keep their identity and need no migration).
 *  - spread: the HOME team's line, signed: "home:-3.5", "home:+3.5",
 *    "home:0". An away quote at +3.5 is the same market as a home quote at
 *    -3.5, so both sides of one line always land together.
 *  - total: "total:220.5".
 * Lines are rounded to 2 decimals (the odds_snapshots.point column is
 * Decimal(6,2)), and -0 is normalized to 0.
 */
import type { MarketType } from "../types";

export const MONEYLINE_LINE_KEY = "current";

/** lineKey given to the pre-M03.01 spread/total markets that mixed lines.
 * They're kept (opportunity/consensus snapshot history references them)
 * but never matched, ranked or listed again. */
export const LEGACY_MIXED_LINE_KEY = "legacy-mixed-lines";

export type LineSide = "home" | "away" | "over" | "under";

const EPSILON = 1e-9;

export function roundLine(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** "-3.5", "+3.5", "0". */
export function formatSignedLine(value: number): string {
  const r = roundLine(value);
  return r > 0 ? `+${r}` : `${r}`;
}

export type LineIdentity = { ok: true; lineKey: string; line: number | null } | { ok: false; reason: string };

/**
 * The market identity for one quote. `line` is the market's line: the home
 * team's spread, the total, or null for moneyline. Returns ok:false (never a
 * guess) when the quote can't be placed: a spread/total without a point, a
 * non-positive total, or a side that doesn't belong to the market type.
 */
export function lineIdentityFor(marketType: MarketType, side: string, point: number | null | undefined): LineIdentity {
  if (marketType === "moneyline") {
    if (side !== "home" && side !== "away") return { ok: false, reason: `moneyline side must be home or away, got "${side}"` };
    return { ok: true, lineKey: MONEYLINE_LINE_KEY, line: null };
  }
  if (point === null || point === undefined || !Number.isFinite(point)) {
    return { ok: false, reason: `${marketType} quote has no line (point)` };
  }
  if (marketType === "spread") {
    if (side !== "home" && side !== "away") return { ok: false, reason: `spread side must be home or away, got "${side}"` };
    const homeLine = roundLine(side === "home" ? point : -point);
    return { ok: true, lineKey: `home:${formatSignedLine(homeLine)}`, line: homeLine };
  }
  // total
  if (side !== "over" && side !== "under") return { ok: false, reason: `total side must be over or under, got "${side}"` };
  if (point <= 0) return { ok: false, reason: `total line must be positive, got ${point}` };
  const total = roundLine(point);
  return { ok: true, lineKey: `total:${total}`, line: total };
}

/**
 * The market's line from its lineKey. Returns null for moneyline and
 * undefined when the key isn't a valid line for that market type (for
 * example the legacy mixed-line markets) - callers must treat undefined as
 * "not comparable", never as a line.
 */
export function parseLineKey(marketType: MarketType, lineKey: string | null): number | null | undefined {
  if (marketType === "moneyline") return null;
  if (!lineKey) return undefined;
  const prefix = marketType === "spread" ? "home:" : "total:";
  if (!lineKey.startsWith(prefix)) return undefined;
  const value = Number(lineKey.slice(prefix.length));
  if (!Number.isFinite(value)) return undefined;
  if (marketType === "total" && value <= 0) return undefined;
  return roundLine(value);
}

/** The point a quote for `side` must carry in a market with this line:
 * the away side of a spread mirrors the home line. */
export function expectedPoint(marketType: MarketType, line: number | null, side: string): number | null {
  if (marketType === "moneyline" || line === null) return null;
  if (marketType === "spread") return roundLine(side === "away" ? -line : line);
  return line;
}

/** True when a quote's point belongs to this market's line. Moneyline quotes carry no line, so they always match. */
export function quoteMatchesLine(marketType: MarketType, line: number | null | undefined, side: string, quotePoint: number | null): boolean {
  if (marketType === "moneyline") return true;
  if (line === undefined || line === null || quotePoint === null || !Number.isFinite(quotePoint)) return false;
  const expected = expectedPoint(marketType, line, side);
  return expected !== null && Math.abs(roundLine(quotePoint) - expected) < EPSILON;
}

/** Both sides a market needs before any de-vig or comparison is valid. */
export function requiredSides(marketType: MarketType): LineSide[] {
  return marketType === "total" ? ["over", "under"] : ["home", "away"];
}

/** Display label: "Ravens", "Ravens -3.5", "Over 47.5". */
export function outcomeLabel(marketType: MarketType, side: string, line: number | null, teamName: string): string {
  if (marketType === "total") return `${side === "over" ? "Over" : "Under"}${line !== null ? ` ${line}` : ""}`;
  if (marketType === "spread") {
    const point = expectedPoint(marketType, line, side);
    return point !== null ? `${teamName} ${formatSignedLine(point)}` : teamName;
  }
  return teamName;
}
