import clsx from "clsx";
import type { EventSummary, LiveGameView } from "@/lib/types";

/**
 * Live score display (DECISIONS.md item 9). Renders nothing when an event
 * has no live data - pre-game, no feed match, or SHOW_LIVE_SCORES=false.
 * A stale in-progress game is visibly marked as delayed, never shown as
 * current (Section 2.3, "stale data must never look current").
 */

function sourceLabel(live: LiveGameView): string {
  return live.source === "espn" ? "Live scores: ESPN" : "Sample live data (demo mode)";
}

function ago(iso: string, now = Date.now()): string {
  const mins = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  return `${hours} hr ago`;
}

function scoreText(event: EventSummary, live: LiveGameView): string | null {
  if (live.homeScore === null || live.awayScore === null) return null;
  return `${event.away.key} ${live.awayScore} - ${live.homeScore} ${event.home.key}`;
}

/**
 * One-line status for table rows: "LIVE  Q3 6:42  BOS 81 - 78 LAL",
 * "Final  KC 17 - 10 LAR", or pre-game "Scheduled · Madison Square Garden".
 * showVenue is for the pre-game line only (callers that already print the
 * venue nearby, like the game card, turn it off).
 */
export function LiveScoreLine({
  event,
  className,
  showScore = true,
  showVenue = true
}: {
  event: EventSummary;
  className?: string;
  showScore?: boolean;
  showVenue?: boolean;
}) {
  const live = event.live;
  if (!live) return null;
  const score = showScore ? scoreText(event, live) : null;
  const isLive = live.state === "in";

  if (live.state === "pre") {
    return (
      <div
        className={clsx("flex flex-wrap items-center gap-x-1.5 text-xs text-paper-muted dark:text-ink-muted", className)}
        title={`${sourceLabel(live)} - ${live.statusDetail ?? "scheduled"} - updated ${ago(live.observedAt)}`}
      >
        <span className="font-semibold uppercase">Scheduled</span>
        {showVenue && event.venue && <span>· {event.venue}</span>}
      </div>
    );
  }

  return (
    <div
      className={clsx("flex flex-wrap items-center gap-x-1.5 text-xs", className)}
      title={`${sourceLabel(live)} - updated ${ago(live.observedAt)}`}
    >
      {isLive ? (
        <span className={clsx("inline-flex items-center gap-1 font-semibold uppercase", live.stale ? "text-paper-muted dark:text-ink-muted" : "text-risk-text")}>
          <span aria-hidden className={clsx("h-1.5 w-1.5 rounded-full", live.stale ? "bg-paper-muted dark:bg-ink-muted" : "bg-risk animate-pulse-current")} />
          {live.stale ? "Live (delayed)" : "Live"}
        </span>
      ) : (
        <span className="font-semibold uppercase text-paper-muted dark:text-ink-muted">{live.statusDetail ?? "Final"}</span>
      )}
      {isLive && live.statusDetail && <span className="text-paper-muted dark:text-ink-muted">{live.statusDetail}</span>}
      {score && <span className="font-mono tabular font-medium">{score}</span>}
    </div>
  );
}

/** Full game card for the event detail (analyzer) page. */
export function LiveGamePanel({ event }: { event: EventSummary }) {
  const live = event.live;
  if (!live) return null;
  const isLive = live.state === "in";
  const isPre = live.state === "pre";
  const teamLeaders = (side: "home" | "away" | null) => live.leaders.filter((l) => l.side === side && l.athleteName);

  const row = (side: "away" | "home") => {
    const team = event[side];
    const score = side === "home" ? live.homeScore : live.awayScore;
    const other = side === "home" ? live.awayScore : live.homeScore;
    const leading = score !== null && other !== null && score > other;
    return (
      <div className="flex items-center justify-between gap-4">
        <span className={clsx("text-sm", leading && "font-semibold")}>
          {team.city ? `${team.city} ` : ""}
          {team.name}
          <span className="ml-1 text-xs text-paper-muted dark:text-ink-muted">{side === "home" ? "Home" : "Away"}</span>
        </span>
        {!isPre && (
          <span className={clsx("font-mono tabular text-2xl", leading ? "font-semibold" : "text-paper-muted dark:text-ink-muted")}>
            {score ?? "-"}
          </span>
        )}
      </div>
    );
  };

  const gameLeaders = teamLeaders(null);
  const sideLeaders = [...teamLeaders("away"), ...teamLeaders("home")];
  const leaders = gameLeaders.length ? gameLeaders : sideLeaders;

  return (
    <section aria-label="Game score" className="rounded-xs border border-paper-200 p-3 dark:border-ink-800">
      <div className="mb-2 flex items-center justify-between text-xs">
        <span className="flex items-center gap-1.5">
          <LiveScoreLine event={event} showScore={false} showVenue={false} />
          {isPre && live.statusDetail && <span className="text-paper-muted dark:text-ink-muted">{live.statusDetail}</span>}
        </span>
        {event.venue && <span className="text-paper-muted dark:text-ink-muted">{event.venue}</span>}
      </div>
      <div className="flex flex-col gap-1">
        {row("away")}
        {row("home")}
      </div>
      {leaders.length > 0 && isPre && (
        <p className="mt-3 border-t border-paper-200 pt-2 text-[11px] font-semibold uppercase tracking-wide text-paper-muted dark:border-ink-800 dark:text-ink-muted">
          Season leaders
        </p>
      )}
      {leaders.length > 0 && (
        <ul className={clsx("grid gap-1 text-xs sm:grid-cols-2", isPre ? "mt-1" : "mt-3 border-t border-paper-200 pt-2 dark:border-ink-800")}>
          {leaders.slice(0, 6).map((l, i) => (
            <li key={`${l.category}-${l.side}-${i}`} className="flex justify-between gap-2">
              <span className="text-paper-muted dark:text-ink-muted">
                {l.side ? `${event[l.side].key} ` : ""}
                {l.category.replace(/([A-Z])/g, " $1").toLowerCase()}
              </span>
              <span>
                {l.athleteName}
                {l.displayValue ? <span className="ml-1 font-mono tabular text-paper-muted dark:text-ink-muted">{l.displayValue}</span> : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-[11px] text-paper-muted dark:text-ink-muted">
        {sourceLabel(live)} - updated {ago(live.observedAt)}
        {isLive && live.stale ? " - this game's data is delayed; check the sportsbook before acting on it." : ""}
      </p>
    </section>
  );
}
