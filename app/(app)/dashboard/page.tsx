import Link from "next/link";
import { getSessionOrDemo } from "@/lib/auth/session";
import { redirectIfOnBreak } from "@/lib/rg/break-guards";
import { findOutcome, getFreshnessHealth, listMarkets, listOpportunities } from "@/lib/data-source";
import { activityUserId, listBets, listWatchlist } from "@/lib/user-activity";
import { roi } from "@/lib/calc/performance";
import { formatPercentagePoints, formatSignedCurrency, formatSignedPercent } from "@/lib/calc/format";
import { FreshnessBadge } from "@/components/ui/freshness-badge";
import { OddsCell } from "@/components/ui/odds-cell";
import { EmptyState, LinkButton, Metric, Panel, PanelHeader } from "@/components/ui/primitives";
import { LiveScoreLine } from "@/components/ui/live-game";
import { LiveScoreRefresh } from "@/components/realtime/live-score-refresh";
import { anyGameInProgress } from "@/lib/live/live-scores";
import { getLimitStatus } from "@/lib/rg/service";
import { LimitBanner } from "@/components/rg/limit-banner";

export default async function DashboardPage() {
  const session = await getSessionOrDemo();
  await redirectIfOnBreak(session); // RG stage D: closed during a break
  const userId = await activityUserId(session);
  const limitStatus = await getLimitStatus(userId); // responsible-gambling stage C
  const opportunities = (
    await listOpportunities({
      leagueKey: session.preferences.favoriteLeagues[0]
    })
  ).slice(0, 8);
  const fallbackOpportunities = opportunities.length ? opportunities : (await listOpportunities()).slice(0, 8);

  const bets = await listBets(userId);
  const settled = bets.filter((b) => b.status !== "open");
  const totalStaked = settled.reduce((s, b) => s + b.stakeAmount, 0);
  const totalNet = settled.reduce((s, b) => s + b.netProfit, 0);
  const openStake = bets.filter((b) => b.status === "open").reduce((s, b) => s + b.stakeAmount, 0);

  const watchlist = (
    await Promise.all((await listWatchlist(userId)).map((id) => findOutcome(id)))
  ).filter((x): x is NonNullable<typeof x> => x !== null);

  // Built from every market, not just ranked opportunities: when odds go
  // stale nothing clears the opportunity gates, and this panel used to go
  // blank with it - even though the games themselves are still coming up.
  // In-progress games first (real mode can't rely on Event.status for that,
  // since the odds pipeline only marks games final; the live-scores feed
  // knows), then soonest start. Finals and long-past games are dropped.
  const GAME_WINDOW_MS = 4 * 3600_000;
  const nowMs = Date.now();
  const seenEventIds = new Set<string>();
  const upcoming = (await listMarkets())
    .filter((m) => {
      if (seenEventIds.has(m.event.id) || !m.outcomes[0]) return false;
      const finished = m.event.status === "final" || m.event.live?.state === "post";
      const tooOld = new Date(m.event.startAt).getTime() < nowMs - GAME_WINDOW_MS && m.event.live?.state !== "in";
      if (finished || tooOld) return false;
      seenEventIds.add(m.event.id);
      return true;
    })
    .map((m) => ({ outcomeId: m.outcomes[0]!.outcomeId, event: m.event }))
    .sort((a, b) => {
      const liveA = a.event.live?.state === "in" ? 0 : 1;
      const liveB = b.event.live?.state === "in" ? 0 : 1;
      return liveA - liveB || new Date(a.event.startAt).getTime() - new Date(b.event.startAt).getTime();
    })
    .slice(0, 5);

  const health = await getFreshnessHealth();
  const slaBreached = health.pctHealthy < 0.9;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <LimitBanner messages={limitStatus.breaches.map((b) => b.message)} />
      <LiveScoreRefresh
        active={anyGameInProgress([
          ...fallbackOpportunities.map((r) => r.event),
          ...upcoming.map((r) => r.event),
          ...watchlist.map((w) => w.market.event)
        ])}
      />
      {slaBreached && (
        <div className="rounded-xs border border-caution bg-caution-soft px-4 py-3 text-sm text-ink-950">
          <span className="font-medium">Data health notice:</span> {(health.pctHealthy * 100).toFixed(1)}% of quotes are
          within their freshness SLA right now. Rankings below only ever use current/aging, gate-eligible quotes -
          nothing stale is shown as current.
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Panel className="p-4">
          <Metric label="Net P/L (settled)" value={formatSignedCurrency(totalNet)} tone={totalNet >= 0 ? "signal" : "risk"} />
        </Panel>
        <Panel className="p-4">
          <Metric label="ROI" value={formatSignedPercent(roi(totalNet, totalStaked) * 100)} />
        </Panel>
        <Panel className="p-4">
          <Metric label="Open exposure" value={formatSignedCurrency(openStake).replace("+", "")} />
        </Panel>
        <Panel className="p-4">
          <Metric label="Active watchlist" value={String(watchlist.length)} />
        </Panel>
      </div>

      <Panel>
        <PanelHeader
          title="Top opportunities"
          subtitle="Ranked by Opportunity Score - a ranking aid, not a win probability"
          action={<LinkButton href="/opportunities" variant="ghost">View all</LinkButton>}
        />
        {fallbackOpportunities.length === 0 ? (
          <EmptyState title="Nothing eligible right now" description="Rows appear here once a market clears the freshness and completeness gates." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="text-xs uppercase tracking-wide text-paper-muted dark:text-ink-muted">
                  <th className="px-4 py-2">Matchup</th>
                  <th className="px-4 py-2">Selection</th>
                  <th className="px-4 py-2">Best price</th>
                  <th className="px-4 py-2">Edge</th>
                  <th className="px-4 py-2">EV</th>
                  <th className="px-4 py-2">Score</th>
                  <th className="px-4 py-2">Freshness</th>
                </tr>
              </thead>
              <tbody>
                {fallbackOpportunities.map((row) => (
                  <tr key={row.outcomeId} className="border-t border-paper-200 hover:bg-paper-50 dark:border-ink-800 dark:hover:bg-ink-800">
                    <td className="px-4 py-2">
                      <Link href={`/analyzer/${row.outcomeId}`} className="hover:underline">
                        {row.event.away.name} @ {row.event.home.name}
                      </Link>
                      <LiveScoreLine event={row.event} className="mt-0.5" />
                    </td>
                    <td className="px-4 py-2">{row.outcomeLabel}</td>
                    <td className="px-4 py-2">
                      <OddsCell american={row.bestQuote.americanOdds} decimal={row.bestQuote.decimalOdds} />{" "}
                      <span className="text-xs text-paper-muted dark:text-ink-muted">{row.bestQuote.sportsbookName}</span>
                    </td>
                    <td className="px-4 py-2 font-mono tabular">{formatPercentagePoints(row.edgePp)}</td>
                    <td className="px-4 py-2 font-mono tabular">{formatSignedPercent(row.evPercent)}</td>
                    <td className="px-4 py-2 font-mono tabular">{row.score.toFixed(1)}</td>
                    <td className="px-4 py-2">
                      <FreshnessBadge state={row.bestQuote.freshness} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel>
          <PanelHeader title="Upcoming starts" subtitle="Next events across your slate" />
          {upcoming.length === 0 ? (
            <EmptyState title="No upcoming games" description="Games appear here once odds have been ingested for them." />
          ) : (
          <ul className="divide-y divide-paper-200 dark:divide-ink-800">
            {upcoming.map((row) => (
              <li key={row.outcomeId} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                <span>
                  <Link href={`/analyzer/${row.outcomeId}`} className="hover:underline">
                    {row.event.away.name} @ {row.event.home.name}
                  </Link>
                  <LiveScoreLine event={row.event} className="mt-0.5" />
                </span>
                <time className="font-mono tabular text-xs text-paper-muted dark:text-ink-muted">
                  {new Date(row.event.startAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                </time>
              </li>
            ))}
          </ul>
          )}
        </Panel>

        <Panel>
          <PanelHeader title="Saved markets" subtitle="Your watchlist" action={<LinkButton href="/opportunities" variant="ghost">Add more</LinkButton>} />
          {watchlist.length === 0 ? (
            <EmptyState title="Nothing saved yet" description="Save a market from Opportunities or the Analyzer to follow it here." />
          ) : (
            <ul className="divide-y divide-paper-200 dark:divide-ink-800">
              {watchlist.map(({ market, outcome }) => (
                <li key={outcome.outcomeId} className="flex items-center justify-between px-4 py-2 text-sm">
                  <span>
                    <Link href={`/analyzer/${outcome.outcomeId}`} className="hover:underline">
                      {market.event.away.name} @ {market.event.home.name} - {outcome.label}
                    </Link>
                    <LiveScoreLine event={market.event} className="mt-0.5" />
                  </span>
                  <FreshnessBadge state={outcome.dataQuality === "complete" ? "current" : "partial"} />
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
