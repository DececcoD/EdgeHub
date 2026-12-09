import { getDataStatus } from "@/lib/data-source";

/**
 * Shown on every signed-in page when prices aren't live or the odds provider
 * isn't responding (audit M09.03). Renders nothing while all is well. If the
 * check itself fails it renders nothing too, rather than taking the page down:
 * per-quote freshness badges still show each price's age.
 */
export async function DataStatusBanner() {
  let status;
  try {
    status = await getDataStatus();
  } catch {
    return null;
  }
  if (status.level === "ok") return null;
  const down = status.level === "down";
  return (
    <div
      role="status"
      aria-label="Data status"
      data-level={status.level}
      className={`flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b px-4 py-2 text-sm ${
        down ? "border-risk-text/30 bg-risk-soft text-risk-text dark:bg-ink-900" : "border-caution-text/30 bg-caution-soft text-caution-text dark:bg-ink-900"
      }`}
    >
      <span className="font-medium">{status.headline}</span>
      {status.leagues.length > 0 && (
        <span>
          Last fetched:{" "}
          {status.leagues.map((l, i) => (
            <span key={l.leagueKey} data-league={l.leagueKey}>
              {i > 0 && " · "}
              {l.label} {l.age}
            </span>
          ))}
          .
        </span>
      )}
      <span>{status.detail}</span>
    </div>
  );
}
