/**
 * Consensus, best price, edge and EV for one market's outcomes (PRD Section
 * 6.2) - the one implementation both lib/mock/store.ts and lib/db/queries.ts
 * call, so the two data modes can't drift apart. It was previously
 * duplicated in each file.
 *
 * Line equivalence (M03.01), enforced here:
 *  - A quote whose point isn't this market's line is dropped entirely: it
 *    is not shown, not de-vigged, not a candidate for best price.
 *  - A book contributes to consensus only when it quotes EVERY required
 *    side of the market (home+away, or over+under) on this line, all fresh.
 *    A market with a missing opposing side therefore has no consensus, so
 *    no edge or EV, and is never "complete" - which keeps it out of
 *    opportunity rankings (they only take dataQuality "complete").
 *  - A spread/total market whose line can't be determined (line ===
 *    undefined, e.g. the legacy mixed-line markets) compares nothing.
 */
import { deVigProportional } from "../calc/devig";
import { edgePercentagePoints, evPerDollar, evPercent as toEvPercent } from "../calc/ev";
import type { FreshnessState } from "../calc/freshness";
import { decimalToImpliedProbability } from "../calc/odds";
import type { BookQuote, MarketType, OutcomeView, SportsbookKey } from "../types";
import { expectedPoint, quoteMatchesLine, requiredSides } from "./lines";

export function isEligible(state: FreshnessState): boolean {
  return state === "current" || state === "aging";
}

export interface OutcomeInput {
  outcomeId: string;
  label: string;
  side: OutcomeView["side"];
  quotes: BookQuote[];
}

export interface ComputeOutcomeViewsParams {
  marketType: MarketType;
  /** The market's line (lib/markets/lines.ts parseLineKey): null for moneyline, undefined when unknown. */
  line: number | null | undefined;
  outcomes: OutcomeInput[];
  /** Books eligible for consensus. */
  books: readonly SportsbookKey[];
}

export interface ComputeOutcomeViewsResult {
  outcomes: OutcomeView[];
  /** Quotes dropped because their point isn't this market's line. */
  excludedQuotes: number;
}

export function computeOutcomeViews({ marketType, line, outcomes, books }: ComputeOutcomeViewsParams): ComputeOutcomeViewsResult {
  let excludedQuotes = 0;
  const filtered = outcomes.map((o) => {
    const quotes = o.quotes.filter((q) => {
      const keep = quoteMatchesLine(marketType, line, o.side, q.point);
      if (!keep) excludedQuotes += 1;
      return keep;
    });
    return { ...o, quotes };
  });

  // Step 1: per book, de-vig this market's sides - only when the book quotes
  // every required side on this line and all of those quotes are fresh.
  const sides = requiredSides(marketType);
  const outcomeBySide = new Map(filtered.map((o) => [o.side, o]));
  const marketComplete = sides.every((s) => outcomeBySide.has(s)) && filtered.length === sides.length;
  const bookFairByOutcome = new Map<string, number[]>();

  if (marketComplete) {
    const ordered = sides.map((s) => outcomeBySide.get(s)!);
    for (const book of books) {
      const quotes = ordered.map((o) => o.quotes.find((q) => q.sportsbookKey === book));
      if (quotes.some((q) => !q || !isEligible(q.freshness))) continue;
      const deVig = deVigProportional(quotes.map((q) => decimalToImpliedProbability(q!.decimalOdds)));
      ordered.forEach((o, i) => {
        const arr = bookFairByOutcome.get(o.outcomeId) ?? [];
        arr.push(deVig.probabilities[i]!);
        bookFairByOutcome.set(o.outcomeId, arr);
      });
    }
  }

  const views = filtered.map((o): OutcomeView => {
    const quotes = [...o.quotes].sort((a, b) => new Date(b.observedAt).getTime() - new Date(a.observedAt).getTime());
    const eligibleQuotes = quotes.filter((q) => isEligible(q.freshness));
    const bestQuote = eligibleQuotes.length > 0 ? eligibleQuotes.reduce((best, q) => (q.decimalOdds > best.decimalOdds ? q : best)) : null;

    const fairSamples = bookFairByOutcome.get(o.outcomeId) ?? [];
    const eligibleBooks = fairSamples.length;
    const hasConsensus = eligibleBooks >= 2;
    const consensusProbability = hasConsensus ? fairSamples.reduce((s, p) => s + p, 0) / fairSamples.length : null;

    const anyMappingReview = quotes.some((q) => q.freshness === "mapping_review");
    const allUnavailable = quotes.length > 0 && quotes.every((q) => q.freshness === "unavailable");
    const anyStale = quotes.length > 0 && eligibleQuotes.length === 0 && !allUnavailable;

    let dataQuality: OutcomeView["dataQuality"];
    if (quotes.length === 0) dataQuality = "unavailable";
    else if (anyMappingReview) dataQuality = "mapping_review";
    else if (allUnavailable) dataQuality = "unavailable";
    else if (anyStale) dataQuality = "stale";
    else if (!hasConsensus) dataQuality = "partial";
    else dataQuality = "complete";

    let edgePp: number | null = null;
    let ev: number | null = null;
    let evPct: number | null = null;
    if (bestQuote && consensusProbability !== null) {
      const pImplied = decimalToImpliedProbability(bestQuote.decimalOdds);
      edgePp = edgePercentagePoints(consensusProbability, pImplied);
      ev = evPerDollar(consensusProbability, bestQuote.decimalOdds);
      evPct = toEvPercent(ev);
    }

    return {
      outcomeId: o.outcomeId,
      label: o.label,
      side: o.side,
      point: line === undefined ? null : expectedPoint(marketType, line, o.side),
      quotes,
      bestQuote,
      consensus:
        hasConsensus && consensusProbability !== null
          ? { methodVersion: "proportional-v1", probability: consensusProbability, eligibleBooks, overround: 0 }
          : null,
      estimate: consensusProbability !== null ? { source: "consensus", pEstimate: consensusProbability } : null,
      edgePp,
      ev,
      evPercent: evPct,
      score: null,
      scoreVersion: null,
      dataQuality
    };
  });

  return { outcomes: views, excludedQuotes };
}

export interface CurrentQuoteRef {
  eventId: string;
  marketType: MarketType;
  outcomeId: string;
  sportsbookKey: string;
  fetchedAt: Date;
}

/**
 * When a book moves its line (say -3.5 to -4), its last -3.5 quote stays in
 * current_odds under the old line's market. That quote is superseded: the
 * book no longer offers it. A book's current lines for one event + market
 * type are the ones in its most recent fetch; every other current quote of
 * that book for that event + type is superseded. Lines from the same fetch
 * (alternate lines) are all kept.
 *
 * Returns the keys `${outcomeId}|${sportsbookKey}` of quotes still offered.
 */
export function activeQuoteKeys(refs: CurrentQuoteRef[]): Set<string> {
  const latest = new Map<string, number>();
  const groupKey = (r: CurrentQuoteRef) => `${r.eventId}|${r.marketType}|${r.sportsbookKey}`;
  for (const r of refs) {
    const k = groupKey(r);
    const t = r.fetchedAt.getTime();
    if ((latest.get(k) ?? -Infinity) < t) latest.set(k, t);
  }
  const active = new Set<string>();
  for (const r of refs) {
    if (r.fetchedAt.getTime() === latest.get(groupKey(r))) active.add(`${r.outcomeId}|${r.sportsbookKey}`);
  }
  return active;
}
