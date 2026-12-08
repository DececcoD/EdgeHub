/**
 * Auto-settlement end to end in mock mode: real final games from the mock
 * market store, bets tracked the way the Analyzer tracks them (the outcome's
 * own side and point), then runAutoSettlement - the same function the
 * tracker page calls. Expected results are computed here independently from
 * the final score, not with the code under test.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runAutoSettlement } from "./auto-settle";
import { createUser } from "../auth/user-store";
import { listMarkets } from "../mock/store";
import * as mem from "../mock/user-data";
import type { MarketView, OutcomeView } from "../types";

const env = { ...process.env };
beforeEach(() => {
  delete process.env.USE_MOCK_DATA;
});
afterEach(() => {
  process.env = { ...env };
});

function expected(market: MarketView, outcome: OutcomeView): "won" | "lost" | "push" {
  const { homeScore, awayScore } = market.event as { homeScore: number; awayScore: number };
  let margin: number;
  if (market.marketType === "spread") margin = (outcome.side === "home" ? homeScore - awayScore : awayScore - homeScore) + outcome.point!;
  else margin = outcome.side === "over" ? homeScore + awayScore - outcome.point! : outcome.point! - (homeScore + awayScore);
  return margin > 0 ? "won" : margin < 0 ? "lost" : "push";
}

const track = (userId: string, market: MarketView, outcome: OutcomeView, line: boolean) =>
  mem.createBet({
    userId,
    eventId: market.event.id,
    eventLabel: `${market.event.away.name} @ ${market.event.home.name}`,
    leagueKey: market.event.leagueKey,
    marketType: market.marketType,
    selectionLabel: outcome.label,
    sportsbookKey: "fanduel",
    placedAt: market.event.startAt,
    oddsAmerican: -110,
    stakeAmount: 10,
    ...(line ? { side: outcome.side, line: outcome.point } : {})
  });

describe("auto-settlement of spread and total bets (mock data)", () => {
  const finals = listMarkets().filter((m) => m.event.status === "final" && m.marketType !== "moneyline" && m.event.homeScore !== null);

  it("has final spread and total games to test against", () => {
    expect(finals.some((m) => m.marketType === "spread")).toBe(true);
    expect(finals.some((m) => m.marketType === "total")).toBe(true);
  });

  it("settles every side of every final spread and total that has a recorded line; leaves the ones without a line open", async () => {
    const user = createUser(`autosettle-${Date.now()}@example.com`);
    const withLine = finals.flatMap((m) => m.outcomes.map((o) => ({ m, o, bet: track(user.userId, m, o, true) })));
    const withoutLine = track(user.userId, finals[0]!, finals[0]!.outcomes[0]!, false);

    const result = await runAutoSettlement(user.userId);
    expect(result.autoConfirmed).toHaveLength(withLine.length);

    const after = new Map(mem.listBets(user.userId).map((b) => [b.id, b]));
    for (const { m, o, bet } of withLine) expect(after.get(bet.id)!.status, `${o.label} in ${m.event.away.name} @ ${m.event.home.name}`).toBe(expected(m, o));
    expect(after.get(withoutLine.id)!.status).toBe("open");
    expect(after.get(withLine[0]!.bet.id)!.history.some((h) => h.field === "settlement_source" && h.to.startsWith("auto-confirmed"))).toBe(true);
  });
});
